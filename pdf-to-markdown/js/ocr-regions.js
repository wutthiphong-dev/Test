/**
 * ocr-regions.js — Tier 3: OCR เฉพาะบริเวณที่สงสัย (ทำงานใน Web Worker)
 *
 * แทนที่จะ OCR ทั้งหน้า จะเรนเดอร์เฉพาะหน้าที่มีจุดสงสัยแล้ว crop เฉพาะกรอบเล็ก ๆ
 * ที่ Tier 2 ชี้ไว้ (บวก padding ให้เห็นทั้งคำ) ส่งให้ tesseract.js อ่าน
 * แล้วคืน confidence กลับไปให้ผู้เรียกตัดสินใจว่าจะรับผลหรือไม่
 */

const VENDOR = new URL('../vendor/tesseract/', import.meta.url);

let tesseractPromise = null;

async function loadTesseract() {
  if (self.Tesseract) return self.Tesseract;
  if (!tesseractPromise) {
    tesseractPromise = import(new URL('tesseract.min.js', VENDOR).href).then(() => {
      if (!self.Tesseract) throw new Error('โหลด tesseract.js ไม่สำเร็จ');
      return self.Tesseract;
    });
  }
  return tesseractPromise;
}

/** สร้าง worker ของ tesseract ไว้ใช้ซ้ำหลายงาน */
async function createRecognizer(lang, onLog) {
  const Tesseract = await loadTesseract();
  return Tesseract.createWorker(lang, 1, {
    workerPath: new URL('worker.min.js', VENDOR).href,
    corePath: new URL('core/', VENDOR).href,
    langPath: new URL('lang/', VENDOR).href,
    gzip: true,
    logger: () => {},
    errorHandler: (err) => onLog && onLog('warn', 'OCR: ' + (err && err.message ? err.message : String(err))),
  });
}

function withTimeout(promise, ms, label) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(label + ' ใช้เวลานานเกิน ' + ms + ' ms')), ms);
    }),
  ]);
}

/**
 * อ่านข้อความจากบริเวณที่ระบุ
 *
 * @param {Array} candidates  รายการจาก findMissingGlyphRegions()
 * @param {object} ctx  { pdfDoc, scale, concurrency, onProgress, onLog, signal, lang, timeoutMs }
 * @returns {Promise<Array<{index:number, text:string, confidence:number}>>}
 */
export async function runRegionOcr(candidates, ctx = {}) {
  const {
    pdfDoc,
    scale = 3.5,
    concurrency = 2,
    onProgress,
    onLog = () => {},
    signal,
    lang = 'tha+eng',
    timeoutMs = 25000,
    maxCanvasSide = 4200,
  } = ctx;
  if (!pdfDoc || !candidates.length) return [];

  // จัดกลุ่มตามหน้า เพื่อเรนเดอร์หน้าเดียวครั้งเดียวแล้ว crop หลายจุด
  const byPage = new Map();
  candidates.forEach((candidate, index) => {
    const list = byPage.get(candidate.page) || [];
    list.push({ ...candidate, index });
    byPage.set(candidate.page, list);
  });

  const pageNumbers = [...byPage.keys()].sort((a, b) => a - b);
  const workerCount = Math.max(1, Math.min(concurrency, 4, pageNumbers.length));
  onLog('info', `Tier 3: เตรียมเอนจิน OCR ${workerCount} ตัว สำหรับ ${candidates.length} จุดใน ${pageNumbers.length} หน้า`);

  const recognizers = [];
  try {
    for (let i = 0; i < workerCount; i++) recognizers.push(await createRecognizer(lang, onLog));
  } catch (err) {
    for (const r of recognizers) {
      try {
        await r.terminate();
      } catch { /* ไม่เป็นไร */ }
    }
    throw err;
  }

  const results = [];
  let done = 0;
  let cursor = 0;

  const runSlot = async (recognizer) => {
    for (;;) {
      if (signal && signal.aborted) return;
      const myIndex = cursor++;
      if (myIndex >= pageNumbers.length) return;
      const pageNumber = pageNumbers[myIndex];
      const group = byPage.get(pageNumber);
      let page = null;
      let pageCanvas = null;
      try {
        page = await pdfDoc.getPage(pageNumber);
        const base = page.getViewport({ scale: 1 });
        const safeScale = Math.min(scale, maxCanvasSide / Math.max(base.width, base.height));
        const viewport = page.getViewport({ scale: safeScale });
        pageCanvas = new OffscreenCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const pageCtx = pageCanvas.getContext('2d', { alpha: false });
        pageCtx.fillStyle = '#ffffff';
        pageCtx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        await withTimeout(
          page.render({ canvasContext: pageCtx, viewport, intent: 'print' }).promise,
          timeoutMs,
          'เรนเดอร์หน้า ' + pageNumber
        );

        for (const candidate of group) {
          if (signal && signal.aborted) return;
          const rect = candidate.rect;
          const sx = Math.max(0, Math.floor(rect.x * safeScale));
          const sy = Math.max(0, Math.floor(rect.y * safeScale));
          const sw = Math.min(pageCanvas.width - sx, Math.ceil(rect.width * safeScale));
          const sh = Math.min(pageCanvas.height - sy, Math.ceil(rect.height * safeScale));
          done += 1;
          if (sw < 8 || sh < 8) {
            onProgress && onProgress(done);
            continue;
          }
          // เว้นขอบขาวรอบ crop ให้ tesseract อ่านง่ายขึ้น
          const pad = 8;
          const crop = new OffscreenCanvas(sw + pad * 2, sh + pad * 2);
          const cropCtx = crop.getContext('2d', { alpha: false });
          cropCtx.fillStyle = '#ffffff';
          cropCtx.fillRect(0, 0, crop.width, crop.height);
          cropCtx.drawImage(pageCanvas, sx, sy, sw, sh, pad, pad, sw, sh);
          try {
            const { data } = await withTimeout(
              recognizer.recognize(crop),
              timeoutMs,
              'OCR หน้า ' + pageNumber
            );
            results.push({
              index: candidate.index,
              text: (data && data.text) || '',
              confidence: (data && data.confidence) || 0,
            });
          } catch (err) {
            onLog('warn', `Tier 3: อ่านจุดในหน้า ${pageNumber} ไม่สำเร็จ (${err.message})`);
          } finally {
            crop.width = crop.height = 0;
          }
          onProgress && onProgress(done);
        }
      } catch (err) {
        done += group.length;
        onProgress && onProgress(done);
        onLog('warn', `Tier 3: หน้า ${pageNumber} ข้ามไป (${err.message})`);
      } finally {
        if (pageCanvas) pageCanvas.width = pageCanvas.height = 0;
        try {
          if (page) page.cleanup();
        } catch { /* ไม่เป็นไร */ }
      }
    }
  };

  try {
    await Promise.all(recognizers.map((r) => runSlot(r)));
  } finally {
    for (const r of recognizers) {
      try {
        await r.terminate();
      } catch { /* ไม่เป็นไร */ }
    }
  }

  return results;
}
