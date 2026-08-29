/**
 * convert-worker.js — งานหนักทั้งหมดของแอปรันในไฟล์นี้ (Web Worker)
 *
 * ทั้งการอ่าน/แตกข้อความจาก PDF ด้วย pdf.js, การตรวจจับ header/footer ที่ซ้ำ,
 * การทำความสะอาดข้อความไทยด้วยกฎ และการสแกนหาจุดที่ต้องให้ AI แก้
 * ทำใน worker ทั้งหมด เพื่อให้หน้าเว็บไม่ค้างไม่ว่าจะเกิดอะไรขึ้นข้างในก็ตาม
 *
 * ฝั่งหน้าเว็บสั่งหยุดได้ทันทีด้วย worker.terminate() (ดู js/worker-client.js)
 */
import * as pdfjsLib from '../vendor/pdfjs/pdf.min.mjs';
import { convertPdf } from './core/convert.js';
import { scanIssues, summarizeIssues } from './core/issues.js';
import { cleanupThaiText } from './core/thai.js';
import { createImageExtractor } from './images.js';

const VENDOR = new URL('../vendor/pdfjs/', import.meta.url);
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', VENDOR).href;

const post = (message) => self.postMessage(message);

/** ส่ง progress ไม่ถี่เกินไป ไม่งั้น postMessage เองจะกลายเป็นคอขวดตอนไฟล์หลายพันหน้า */
function makeThrottledProgress(id, minIntervalMs = 100) {
  let last = 0;
  return (info) => {
    const nowMs = Date.now();
    const important = info.phase !== 'extract' || info.page === info.total || info.page === 1;
    if (!important && nowMs - last < minIntervalMs) return;
    last = nowMs;
    post({ type: 'progress', id, ...info });
  };
}

async function handleConvert(msg) {
  const { id, file, settings } = msg;
  const log = (level, message) => post({ type: 'log', id, level, message, at: Date.now() });
  let loadingTask = null;
  let pdfDoc = null;

  try {
    const buffer = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
    log('info', 'อ่านไฟล์เข้าหน่วยความจำแล้ว (' + (buffer.byteLength / 1024 / 1024).toFixed(1) + ' MB)');

    loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(buffer),
      cMapUrl: new URL('cmaps/', VENDOR).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('standard_fonts/', VENDOR).href,
      // ต้องระบุเอง: ค่า default ของ pdf.js จะไปอ่าน document.baseURI ซึ่งไม่มีใน Web Worker
      useWorkerFetch: true,
      isEvalSupported: false,
    });
    pdfDoc = await loadingTask.promise;
    post({ type: 'opened', id, numPages: pdfDoc.numPages });

    const hooks = {};
    if (settings.extractImages) {
      hooks.getImages = createImageExtractor({ baseName: settings.baseName || 'image' });
    }

    const result = await convertPdf({
      pdfDoc,
      settings,
      hooks,
      onLog: log,
      onProgress: makeThrottledProgress(id),
    });

    // สแกนหาจุดที่ต้องให้ AI แก้ ใน worker เช่นกัน
    post({ type: 'progress', id, page: result.stats.pages, total: result.stats.pages, phase: 'scan' });
    const scanStart = Date.now();
    const issues = scanIssues(result.markdown);
    const summary = summarizeIssues(issues);
    log('info', 'สแกนหาจุดที่ข้อความน่าสงสัยเสร็จใน ' + (Date.now() - scanStart) + ' ms (พบ ' + summary.total + ' จุด)');

    post({
      type: 'done',
      id,
      markdown: result.markdown,
      stats: result.stats,
      warnings: result.warnings,
      images: result.images,
      issueCount: summary.total,
    });
  } catch (err) {
    post({ type: 'error', id, name: err && err.name, message: (err && err.message) || String(err), stack: err && err.stack });
  } finally {
    try {
      if (pdfDoc) await pdfDoc.destroy();
      else if (loadingTask) await loadingTask.destroy();
    } catch {
      /* ไม่เป็นไร */
    }
  }
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  try {
    switch (msg.type) {
      case 'convert':
        await handleConvert(msg);
        break;
      case 'scan': {
        const started = Date.now();
        const issues = scanIssues(msg.text || '', msg.options || {});
        post({ type: 'scan-result', id: msg.id, issues, elapsedMs: Date.now() - started });
        break;
      }
      case 'clean': {
        const started = Date.now();
        const result = cleanupThaiText(msg.text || '');
        post({ type: 'clean-result', id: msg.id, ...result, elapsedMs: Date.now() - started });
        break;
      }
      case 'ping':
        post({ type: 'pong', id: msg.id });
        break;
      default:
        post({ type: 'error', id: msg.id, message: 'ไม่รู้จักคำสั่ง ' + msg.type });
    }
  } catch (err) {
    post({ type: 'error', id: msg.id, name: err && err.name, message: (err && err.message) || String(err) });
  }
};
