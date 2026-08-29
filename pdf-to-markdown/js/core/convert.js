/**
 * convert.js — ตัวคุมลำดับการแปลง PDF หนึ่งไฟล์ให้เป็น Markdown
 *
 * ทำงานทีละหน้า (page-by-page) และเรียก page.cleanup() ทุกหน้าเพื่อคายหน่วยความจำ
 * ส่วนที่ต้องใช้ DOM (canvas / OCR) ถูกแยกออกไปเป็น "hooks" ที่ฝั่งเบราว์เซอร์ส่งเข้ามา
 */

import { pageToLines, documentStats } from './extract.js';
import { analyzeRepeatedLines } from './headerfooter.js';
import { buildMarkdown } from './markdown.js';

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
};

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
  const fontCache = new Map();
  let fontBudget = cfg.detectBold ? cfg.fontDetectPages : 0;
  let ocrPages = 0;
  let lowTextPages = 0;
  let totalChars = 0;

  for (let n = 1; n <= total; n++) {
    checkSignal(signal);
    onProgress && onProgress({ page: n, total, phase: 'extract' });

    let page;
    try {
      page = await pdfDoc.getPage(n);
    } catch (err) {
      warnings.push({ page: n, type: 'page-error', message: `เปิดหน้า ${n} ไม่สำเร็จ: ${err.message}` });
      log('warn', `หน้า ${n}: เปิดไม่สำเร็จ (${err.message})`);
      continue;
    }

    try {
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      checkSignal(signal);

      // หาข้อมูลฟอนต์ (ตัวหนา/เอียง) เท่าที่จำเป็น — ใช้ operator list ซึ่งจะ resolve ฟอนต์ให้
      const styleNames = Object.keys(textContent.styles || {});
      const unknown = styleNames.filter((s) => !fontCache.has(s));
      if (unknown.length && (fontBudget > 0 || cfg.extractImages)) {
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

          if (cfg.extractImages && hooks.getImages) {
            const found = await hooks.getImages(page, n, opList);
            for (const img of found || []) {
              images.push(img);
            }
            if (found && found.length) log('info', `หน้า ${n}: พบรูปภาพ ${found.length} รูป`);
          }
        } catch (err) {
          log('warn', `หน้า ${n}: อ่านรายละเอียดฟอนต์/รูปภาพไม่สำเร็จ (${err.message})`);
          for (const name of unknown) fontCache.set(name, { bold: false, italic: false });
        }
      } else if (cfg.extractImages && hooks.getImages) {
        try {
          const opList = await page.getOperatorList();
          const found = await hooks.getImages(page, n, opList);
          for (const img of found || []) images.push(img);
        } catch (err) {
          log('warn', `หน้า ${n}: ดึงรูปภาพไม่สำเร็จ (${err.message})`);
        }
      }

      const { lines, width, height } = pageToLines(textContent, viewport, {
        fontInfo: (name) => fontCache.get(name) || null,
        repairThai: cfg.repairThai,
      });

      const chars = lines.reduce((s, l) => s + l.chars, 0);
      totalChars += chars;
      const pageImages = images.filter((im) => im.page === n);
      const model = { pageNumber: n, lines, width, height, chars, images: pageImages };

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
    } catch (err) {
      // หน้าเดียวพังไม่ควรทำให้ทั้งไฟล์ล้มเหลว
      if (isCancelled(err) || (signal && signal.aborted)) throw err;
      warnings.push({ page: n, type: 'page-error', message: `หน้า ${n} อ่านไม่สำเร็จ จึงข้ามไป: ${err.message}` });
      log('warn', `หน้า ${n}: อ่านไม่สำเร็จ (${err.message}) — ข้ามหน้านี้`);
    } finally {
      // คายหน่วยความจำของหน้าเสมอ แม้จะเกิดข้อผิดพลาด
      try {
        page.cleanup();
      } catch {
        /* ไม่เป็นไร */
      }
    }
  }

  checkSignal(signal);
  onProgress && onProgress({ page: total, total, phase: 'analyze' });

  const textPages = pages.filter((p) => !p.ocrText);
  const stats = documentStats(textPages.length ? textPages : pages);

  let removedCount = 0;
  let hfPatterns = [];
  if (cfg.removeHeaderFooter || cfg.removePageNumbers) {
    const analysis = analyzeRepeatedLines(textPages, cfg, stats);
    for (const page of textPages) {
      const before = page.lines.length;
      page.lines = page.lines.filter((line) => !analysis.shouldRemove(line, page, page.pageNumber - 1));
      removedCount += before - page.lines.length;
    }
    hfPatterns = analysis.patterns;
    if (removedCount) {
      log('info', `ตัด header/footer และเลขหน้าออก ${removedCount} บรรทัด`);
    }
  }

  const { markdown, headings } = buildMarkdown(pages, cfg, stats);

  if (total > 0 && lowTextPages / total > 0.5 && !cfg.ocr) {
    warnings.push({
      page: 0,
      type: 'scanned-doc',
      message: `เอกสารนี้สกัดข้อความได้น้อยมาก (${lowTextPages}/${total} หน้า) น่าจะเป็นไฟล์สแกน — ลองเปิดโหมด OCR`,
    });
  }

  return {
    markdown,
    headings,
    warnings,
    images,
    stats: {
      pages: total,
      chars: totalChars,
      ocrPages,
      lowTextPages,
      removedLines: removedCount,
      headerFooterPatterns: hfPatterns,
      bodyFontSize: stats.bodySize,
      headingCount: headings.length,
    },
  };
}
