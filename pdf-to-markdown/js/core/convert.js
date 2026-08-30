/**
 * convert.js — ตัวคุมลำดับการแปลง PDF หนึ่งไฟล์ให้เป็น Markdown
 *
 * ทำงานทีละหน้า (page-by-page) และเรียก page.cleanup() ทุกหน้าเพื่อคายหน่วยความจำ
 * ส่วนที่ต้องใช้ DOM (canvas / OCR) ถูกแยกออกไปเป็น "hooks" ที่ฝั่งเบราว์เซอร์ส่งเข้ามา
 */

import { pageToLines, documentStats } from './extract.js';
import { analyzeRepeatedLines } from './headerfooter.js';
import { buildMarkdown } from './markdown.js';
import { cleanupThaiText, stripSpacesBetweenThai } from './thai.js';
import { findMissingGlyphRegions, validateOcrResult } from './anomaly.js';

export const DEFAULT_SETTINGS = {
  headingSensitivity: 'medium',
  detectTables: true,
  mergeParagraphs: true,
  mergeAcrossPages: true,
  removeHeaderFooter: true,
  removePageNumbers: true,
  detectBold: true,
  repairThai: true,
  fontDetectPages: 12,
  extractImages: false,
  pageMarkers: false,
  ocr: false,
  ocrMode: 'auto', // 'auto' = เฉพาะหน้าที่สกัดข้อความไม่ได้, 'all' = ทุกหน้า
  scanCharThreshold: 40,
  // ---- ลำดับขั้นการซ่อมข้อความ ----
  // Tier 1: ทำความสะอาดด้วยกฎภาษาไทย (ยุบตัวอักษรที่ถูกเว้นวรรค ฯลฯ)
  cleanThaiSpacing: true,
  // Tier 2: ตรวจจับตัวอักษรที่วาดอยู่บนหน้าแต่สกัดออกมาไม่ได้ (จากความกว้างที่ผิดปกติ)
  detectMissingGlyphs: true,
  widthTolerance: 0.18,
  // Tier 3: OCR เฉพาะจุดที่ Tier 2 พบ หรือจุดที่มี □
  ocrRegions: true,
  ocrConfidence: 70,
  ocrRegionConcurrency: 2,
  maxOcrRegions: 80,
  ocrRegionScale: 3.5,
  // กันหน้าที่ค้าง: ถ้าหน้าไหนใช้เวลาเกินนี้ให้ข้ามไปพร้อมบันทึก warning
  pageTimeoutMs: 10000,
  // เขียน log ทุกหน้า (ปกติจะเขียนเฉพาะหน้าที่ช้ากว่า slowPageMs)
  verboseLog: false,
  slowPageMs: 1500,
  progressEvery: 250,
  pageLineWarnThreshold: 5000,
};

/** นาฬิกาที่ละเอียดที่สุดเท่าที่มี (ใช้ได้ทั้งใน worker และ Node) */
const now = typeof performance !== 'undefined' && performance.now
  ? () => performance.now()
  : () => Date.now();

class PageTimeoutError extends Error {
  constructor(label, ms) {
    super(`${label} ใช้เวลานานเกิน ${ms} ms`);
    this.name = 'PageTimeoutError';
  }
}

/**
 * จำกัดเวลาให้งานหนึ่งชิ้น — กันกรณีที่ pdf.js ค้างรอ worker ตอบแล้วไม่ตอบสักที
 * (งานที่ค้างแบบ synchronous ล้วน ๆ ต้องอาศัยการ terminate worker จากฝั่ง UI แทน)
 */
export function withTimeout(promise, ms, label) {
  if (!ms || ms <= 0) return promise;
  let timer = null;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new PageTimeoutError(label, ms)), ms);
    }),
  ]);
}

class Cancelled extends Error {
  constructor() {
    super('ยกเลิกโดยผู้ใช้');
    this.name = 'CancelledError';
    this.cancelled = true;
  }
}

export function isCancelled(err) {
  return !!err && (err.cancelled === true || err.name === 'CancelledError');
}

function checkSignal(signal) {
  if (signal && signal.aborted) throw new Cancelled();
}

function fontFlagsFromName(name) {
  const n = String(name || '');
  return {
    bold: /bold|black|heavy|semib|demib|[-_,]bd\b/i.test(n),
    italic: /italic|oblique|[-_,]it\b/i.test(n),
    name: n,
  };
}

/**
 * แปลง PDF หนึ่งไฟล์
 *
 * @param {object} args
 * @param {object} args.pdfDoc          PDFDocumentProxy จาก pdf.js
 * @param {object} [args.settings]
 * @param {AbortSignal} [args.signal]
 * @param {(info:{page:number,total:number,phase:string})=>void} [args.onProgress]
 * @param {(level:string,message:string)=>void} [args.onLog]
 * @param {object} [args.hooks]         { getImages(page, pageNumber), ocrPage(page, pageNumber) }
 */
export async function convertPdf({ pdfDoc, settings = {}, signal, onProgress, onLog, hooks = {} }) {
  const cfg = { ...DEFAULT_SETTINGS, ...settings };
  const log = (level, msg) => onLog && onLog(level, msg);
  const total = pdfDoc.numPages;
  const pages = [];
  const warnings = [];
  const images = [];
  const imagesByPage = new Map();
  const fontCache = new Map();
  const timings = { extractMs: 0, analyzeMs: 0, markdownMs: 0, cleanupMs: 0, slowestPage: { page: 0, ms: 0 } };
  let fontBudget = cfg.detectBold ? cfg.fontDetectPages : 0;
  let ocrPages = 0;
  let lowTextPages = 0;
  const ocrCandidates = [];
  const tierStats = { pua: 0, rule: 0, ocrCandidates: 0, ocrApplied: 0, ocrRejected: 0, ocrOverflow: 0 };
  let totalChars = 0;
  let skippedPages = 0;

  const startedAt = now();
  log('info', `เริ่มประมวลผล ${total} หน้า (timeout ต่อหน้า ${Math.round(cfg.pageTimeoutMs / 1000)} วินาที)`);

  /* ---------------- ประมวลผลทีละหน้า ---------------- */
  async function processPage(page, n) {
    const viewport = page.getViewport({ scale: 1 });
    const textContent = await page.getTextContent();
    checkSignal(signal);

    // หาข้อมูลฟอนต์ (ตัวหนา/เอียง) เท่าที่จำเป็น — ใช้ operator list ซึ่งจะ resolve ฟอนต์ให้
    const styleNames = Object.keys(textContent.styles || {});
    const unknown = styleNames.filter((s) => !fontCache.has(s));
    const wantOpList = cfg.extractImages && hooks.getImages;
    if (unknown.length && (fontBudget > 0 || wantOpList)) {
      try {
        const opList = await page.getOperatorList();
        for (const name of unknown) {
          let flags = { bold: false, italic: false };
          try {
            const font = page.commonObjs.get(name);
            flags = fontFlagsFromName(font && (font.name || font.fallbackName));
          } catch {
            /* ฟอนต์ยัง resolve ไม่ได้ ใช้ค่าเริ่มต้น */
          }
          fontCache.set(name, flags);
        }
        if (fontBudget > 0) fontBudget -= 1;
        if (wantOpList) await collectImages(page, n, opList);
      } catch (err) {
        log('warn', `หน้า ${n}: อ่านรายละเอียดฟอนต์/รูปภาพไม่สำเร็จ (${err.message})`);
        for (const name of unknown) fontCache.set(name, { bold: false, italic: false });
      }
    } else if (wantOpList) {
      try {
        const opList = await page.getOperatorList();
        await collectImages(page, n, opList);
      } catch (err) {
        log('warn', `หน้า ${n}: ดึงรูปภาพไม่สำเร็จ (${err.message})`);
      }
    }

    const { lines, width, height, puaFixed } = pageToLines(textContent, viewport, {
      fontInfo: (name) => fontCache.get(name) || null,
      repairThai: cfg.repairThai,
    });

    if (puaFixed) tierStats.pua += puaFixed;
    if (lines.length > cfg.pageLineWarnThreshold) {
      log('warn', `หน้า ${n}: มีบรรทัดมากผิดปกติ (${lines.length} บรรทัด) หน้านี้อาจทำให้ช้า`);
    }

    const chars = lines.reduce((s, l) => s + l.chars, 0);
    totalChars += chars;
    const model = { pageNumber: n, lines, width, height, chars, images: imagesByPage.get(n) || [] };

    // Tier 2 — หาจุดที่น่าจะมีตัวอักษรตกหล่นแบบเงียบ (ทำก่อนสร้าง Markdown เพราะต้องใช้พิกัดบนหน้า)
    if (cfg.detectMissingGlyphs) {
      const regions = findMissingGlyphRegions(model, { widthTolerance: cfg.widthTolerance });
      for (const region of regions) {
        // หมายเหตุ: ไม่ข้ามจุดที่กฎภาษาไทยแตะได้ เพราะกฎแค่ "เชื่อมช่องว่าง" ไม่ได้คืนตัวอักษรที่หายไป
        // (ช่องว่างที่กฎจัดการได้เองมักแคบเกินกว่าจะถูก Tier 2 ตั้งข้อสงสัยอยู่แล้ว)
        if (ocrCandidates.length >= cfg.maxOcrRegions) {
          tierStats.ocrOverflow += 1;
          continue;
        }
        ocrCandidates.push(region);
      }
    }

    const looksScanned = chars < cfg.scanCharThreshold;
    if (looksScanned) {
      lowTextPages += 1;
      warnings.push({
        page: n,
        type: 'low-text',
        message: `หน้า ${n} สกัดข้อความได้เพียง ${chars} ตัวอักษร อาจเป็นหน้าที่สแกนมาเป็นภาพ`,
      });
    }

    const wantOcr = cfg.ocr && hooks.ocrPage && (cfg.ocrMode === 'all' || looksScanned);
    if (wantOcr) {
      onProgress && onProgress({ page: n, total, phase: 'ocr' });
      log('info', `หน้า ${n}: เริ่ม OCR`);
      try {
        const text = await hooks.ocrPage(page, n);
        checkSignal(signal);
        if (text && text.trim().length > chars) {
          model.ocrText = text.trim();
          model.lines = [];
          ocrPages += 1;
          totalChars += text.trim().length;
          log('ok', `หน้า ${n}: OCR ได้ ${text.trim().length} ตัวอักษร`);
        } else {
          log('warn', `หน้า ${n}: OCR ไม่ได้ข้อความเพิ่ม`);
        }
      } catch (err) {
        if (isCancelled(err)) throw err;
        warnings.push({ page: n, type: 'ocr-error', message: `OCR หน้า ${n} ล้มเหลว: ${err.message}` });
        log('error', `หน้า ${n}: OCR ล้มเหลว (${err.message})`);
      }
    }

    pages.push(model);
  }

  async function collectImages(page, n, opList) {
    const found = (await hooks.getImages(page, n, opList)) || [];
    if (!found.length) return;
    for (const img of found) images.push(img);
    imagesByPage.set(n, (imagesByPage.get(n) || []).concat(found));
    log('info', `หน้า ${n}: พบรูปภาพ ${found.length} รูป`);
  }

  for (let n = 1; n <= total; n++) {
    checkSignal(signal);
    onProgress && onProgress({ page: n, total, phase: 'extract' });

    const pageStart = now();
    let page = null;
    try {
      page = await withTimeout(pdfDoc.getPage(n), cfg.pageTimeoutMs, `เปิดหน้า ${n}`);
    } catch (err) {
      if (isCancelled(err) || (signal && signal.aborted)) throw err;
      skippedPages += 1;
      warnings.push({ page: n, type: 'page-error', message: `เปิดหน้า ${n} ไม่สำเร็จ จึงข้ามไป: ${err.message}` });
      log('warn', `หน้า ${n}: เปิดไม่สำเร็จ (${err.message}) — ข้ามหน้านี้`);
      continue;
    }

    try {
      await withTimeout(processPage(page, n), cfg.pageTimeoutMs, `ประมวลผลหน้า ${n}`);
    } catch (err) {
      // หน้าเดียวพังหรือค้างไม่ควรทำให้ทั้งไฟล์ล้มเหลว
      if (isCancelled(err) || (signal && signal.aborted)) throw err;
      skippedPages += 1;
      const timedOut = err && err.name === 'PageTimeoutError';
      warnings.push({
        page: n,
        type: timedOut ? 'page-timeout' : 'page-error',
        message: timedOut
          ? `หน้า ${n} ใช้เวลานานเกิน ${Math.round(cfg.pageTimeoutMs / 1000)} วินาที จึงข้ามไป`
          : `หน้า ${n} อ่านไม่สำเร็จ จึงข้ามไป: ${err.message}`,
      });
      log(timedOut ? 'error' : 'warn', `หน้า ${n}: ${timedOut ? 'ค้างเกินเวลาที่กำหนด' : 'อ่านไม่สำเร็จ (' + err.message + ')'} — ข้ามหน้านี้`);
    } finally {
      // คายหน่วยความจำของหน้าเสมอ แม้จะเกิดข้อผิดพลาด
      try {
        page.cleanup();
      } catch {
        /* ไม่เป็นไร */
      }
    }

    const pageMs = now() - pageStart;
    timings.extractMs += pageMs;
    if (pageMs > timings.slowestPage.ms) timings.slowestPage = { page: n, ms: Math.round(pageMs) };
    if (cfg.verboseLog) {
      log('info', `หน้า ${n}/${total}: ใช้เวลา ${Math.round(pageMs)} ms`);
    } else if (pageMs > cfg.slowPageMs) {
      log('warn', `หน้า ${n}/${total}: ใช้เวลานาน ${Math.round(pageMs)} ms`);
    }
    if (cfg.progressEvery > 0 && n % cfg.progressEvery === 0) {
      const elapsed = (now() - startedAt) / 1000;
      log('info', `ผ่านไป ${n}/${total} หน้า (${elapsed.toFixed(1)} วินาที, เฉลี่ย ${(elapsed / n * 1000).toFixed(0)} ms/หน้า)`);
    }
  }

  checkSignal(signal);
  tierStats.ocrCandidates = ocrCandidates.length;
  if (tierStats.pua) {
    log('ok', `แปลงรหัสฟอนต์ไทย (Private Use Area) กลับเป็นอักขระมาตรฐาน ${tierStats.pua.toLocaleString('th-TH')} ตัว`);
  }
  log('info', `สกัดข้อความครบ ${pages.length}/${total} หน้า ใน ${((now() - startedAt) / 1000).toFixed(1)} วินาที` +
    (skippedPages ? ` (ข้าม ${skippedPages} หน้า)` : ''));

  /* ---------------- Tier 3: OCR เฉพาะจุดที่สงสัย ---------------- */
  const ocrFixes = [];
  const ocrRejects = [];
  if (cfg.detectMissingGlyphs && ocrCandidates.length) {
    log(
      'info',
      `Tier 2: พบจุดที่น่าจะมีตัวอักษรตกหล่น ${ocrCandidates.length} จุด` +
        (tierStats.ocrOverflow ? ` — เกินเพดาน ${cfg.maxOcrRegions} จุด จึงข้ามอีก ${tierStats.ocrOverflow} จุด` : '')
    );
  }

  if (cfg.ocrRegions && hooks.ocrRegions && ocrCandidates.length) {
    onProgress && onProgress({ page: 0, total: ocrCandidates.length, phase: 'tier3' });
    const ocrStart = now();
    let results = [];
    try {
      results = (await hooks.ocrRegions(ocrCandidates, {
        pdfDoc,
        scale: cfg.ocrRegionScale,
        concurrency: cfg.ocrRegionConcurrency,
        onProgress: (done) => onProgress && onProgress({ page: done, total: ocrCandidates.length, phase: 'tier3' }),
        onLog: log,
        signal,
      })) || [];
    } catch (err) {
      if (isCancelled(err) || (signal && signal.aborted)) throw err;
      log('error', `Tier 3: OCR เฉพาะจุดล้มเหลว (${err.message})`);
    }
    checkSignal(signal);

    const pageMap = new Map(pages.map((p) => [p.pageNumber, p]));
    // แทนที่จากท้ายไปหน้าในแต่ละช่วง เพื่อไม่ให้ตำแหน่งตัวอักษรเลื่อน
    const applicable = results
      .map((r) => ({ ...r, candidate: ocrCandidates[r.index] }))
      .filter((r) => r.candidate)
      .sort((a, b) => b.candidate.charStart - a.candidate.charStart);

    for (const result of applicable) {
      const candidate = result.candidate;
      // ผล OCR ภาษาไทยมักเว้นวรรคทุกตัวอักษร จึงต้องผ่านกฎ Tier 1 ก่อนเสมอ
      let ocrText = cfg.cleanThaiSpacing ? cleanupThaiText(result.text).text : result.text;
      // ถ้า OCR ใส่ช่องว่างมามากกว่าข้อความเดิม แปลว่าเป็นของแถมจากการอ่าน (ตัดเฉพาะที่คั่นอักษรไทย)
      const countSpaces = (t) => (t.match(/\s/g) || []).length;
      if (countSpaces(ocrText) > countSpaces(candidate.text)) {
        ocrText = stripSpacesBetweenThai(ocrText).trim();
      }
      const check = validateOcrResult(candidate.text, ocrText, result.confidence, {
        minConfidence: cfg.ocrConfidence,
      });
      if (!check.ok) {
        tierStats.ocrRejected += 1;
        if (cfg.verboseLog) {
          log('info', `Tier 3: ไม่ใช้ผล OCR ของ “${candidate.text.slice(0, 24)}…” (${check.reason})`);
        }
        ocrRejects.push({ page: candidate.page, from: candidate.text, ocr: ocrText, confidence: Math.round(result.confidence || 0), reason: check.reason });
        continue;
      }
      const page = pageMap.get(candidate.page);
      const line = page && page.lines[candidate.lineIndex];
      const seg = line && line.segments[candidate.segIndex];
      if (!seg || seg.text.slice(candidate.charStart, candidate.charEnd) !== candidate.text) {
        tierStats.ocrRejected += 1;
        continue;
      }
      // รักษาช่องว่างหัว/ท้ายของช่วงเดิมไว้ ไม่ให้คำติดกับคำข้าง ๆ
      const leading = (candidate.text.match(/^\s*/) || [''])[0];
      const trailing = (candidate.text.match(/\s*$/) || [''])[0];
      seg.text =
        seg.text.slice(0, candidate.charStart) + leading + check.text + trailing + seg.text.slice(candidate.charEnd);
      line.text = line.segments.map((sg) => sg.text).join(' ').replace(/\s+/g, ' ').trim();
      tierStats.ocrApplied += 1;
      ocrFixes.push({
        page: candidate.page,
        from: candidate.text,
        to: check.text,
        confidence: Math.round(result.confidence || 0),
        reasons: candidate.reasons,
      });
    }
    log(
      tierStats.ocrApplied ? 'ok' : 'info',
      `Tier 3: OCR เฉพาะจุด ${ocrCandidates.length} จุด ใน ${((now() - ocrStart) / 1000).toFixed(1)} วินาที — ` +
        `แก้ให้ ${tierStats.ocrApplied} จุด, ความมั่นใจไม่ถึงเกณฑ์/ไม่ต้องแก้ ${tierStats.ocrRejected} จุด`
    );
  }

  /* ---------------- วิเคราะห์ทั้งเอกสาร ---------------- */
  onProgress && onProgress({ page: total, total, phase: 'analyze' });
  const analyzeStart = now();

  const textPages = pages.filter((p) => !p.ocrText);
  const stats = documentStats(textPages.length ? textPages : pages);

  let removedCount = 0;
  let hfPatterns = [];
  if (cfg.removeHeaderFooter || cfg.removePageNumbers) {
    // นับความถี่ด้วย Map ในรอบเดียว (O(n)) ไม่ได้เทียบทุกหน้ากับทุกหน้า
    const analysis = analyzeRepeatedLines(textPages, cfg, stats);
    for (const page of textPages) {
      const before = page.lines.length;
      page.lines = page.lines.filter((line) => !analysis.shouldRemove(line, page, page.pageNumber - 1));
      removedCount += before - page.lines.length;
    }
    hfPatterns = analysis.patterns;
    if (removedCount) log('info', `ตัด header/footer และเลขหน้าออก ${removedCount} บรรทัด`);
  }
  timings.analyzeMs = now() - analyzeStart;
  log('info', `วิเคราะห์ header/footer เสร็จใน ${Math.round(timings.analyzeMs)} ms`);

  /* ---------------- สร้าง Markdown ---------------- */
  onProgress && onProgress({ page: total, total, phase: 'markdown' });
  const markdownStart = now();
  const built = buildMarkdown(pages, cfg, stats);
  let markdown = built.markdown;
  timings.markdownMs = now() - markdownStart;
  log('info', `สร้าง Markdown เสร็จใน ${Math.round(timings.markdownMs)} ms (${markdown.length.toLocaleString('th-TH')} ตัวอักษร)`);

  /* ---------------- ทำความสะอาดข้อความไทยด้วยกฎ ---------------- */
  let cleanupStats = null;
  if (cfg.cleanThaiSpacing) {
    onProgress && onProgress({ page: total, total, phase: 'cleanup' });
    const cleanupStart = now();
    const cleaned = cleanupThaiText(markdown);
    markdown = cleaned.text;
    cleanupStats = cleaned.stats;
    tierStats.rule = cleaned.stats.total;
    timings.cleanupMs = now() - cleanupStart;
    log(
      cleaned.changed ? 'ok' : 'info',
      `ทำความสะอาดข้อความไทยเสร็จใน ${Math.round(timings.cleanupMs)} ms` +
        (cleaned.changed
          ? ` — ยุบตัวอักษรที่ถูกเว้นวรรค ${cleanupStats.collapsedRuns} ช่วง, ` +
            `ลบช่องว่างกลางคำ ${cleanupStats.markSpace + cleanupStats.trailingVowel + cleanupStats.leadingVowel} จุด, ` +
            `รวมสระอำ ${cleanupStats.saraAm} จุด`
          : ' (ไม่พบจุดที่ต้องแก้)')
    );
  }

  if (total > 0 && lowTextPages / total > 0.5 && !cfg.ocr) {
    warnings.push({
      page: 0,
      type: 'scanned-doc',
      message: `เอกสารนี้สกัดข้อความได้น้อยมาก (${lowTextPages}/${total} หน้า) น่าจะเป็นไฟล์สแกน — ลองเปิดโหมด OCR`,
    });
  }

  const totalMs = now() - startedAt;
  log('ok', `รวมเวลาทั้งหมด ${(totalMs / 1000).toFixed(1)} วินาที (หน้าที่ช้าที่สุดคือหน้า ${timings.slowestPage.page} ใช้ ${timings.slowestPage.ms} ms)`);

  return {
    markdown,
    headings: built.headings,
    warnings,
    images,
    stats: {
      pages: total,
      processedPages: pages.length,
      skippedPages,
      chars: totalChars,
      ocrPages,
      lowTextPages,
      removedLines: removedCount,
      headerFooterPatterns: hfPatterns,
      bodyFontSize: stats.bodySize,
      headingCount: built.headings.length,
      cleanup: cleanupStats,
      tiers: tierStats,
      ocrFixes,
      ocrRejects: ocrRejects.slice(0, 50),
      ruleFixes: cleanupStats ? cleanupStats.samples || [] : [],
      timings: {
        totalMs: Math.round(totalMs),
        extractMs: Math.round(timings.extractMs),
        analyzeMs: Math.round(timings.analyzeMs),
        markdownMs: Math.round(timings.markdownMs),
        cleanupMs: Math.round(timings.cleanupMs),
        slowestPage: timings.slowestPage,
      },
    },
  };
}
