/**
 * ocr.js — OCR สำรองด้วย tesseract.js (โหลดจากไฟล์ในโปรเจกต์ ไม่พึ่ง CDN)
 *
 * เปิดใช้เฉพาะเมื่อผู้ใช้เลือกเอง เพราะช้ากว่าการสกัดข้อความปกติมาก
 * ใช้ worker ตัวเดียวร่วมกันทุกไฟล์ และเข้าคิวทีละงาน เพื่อไม่ให้กินหน่วยความจำเกิน
 */

const VENDOR = new URL('../vendor/tesseract/', import.meta.url);

let tesseractPromise = null;

function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!tesseractPromise) {
    tesseractPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = new URL('tesseract.min.js', VENDOR).href;
      script.onload = () => resolve(window.Tesseract);
      script.onerror = () => reject(new Error('โหลดไฟล์ tesseract.js ไม่สำเร็จ'));
      document.head.appendChild(script);
    });
  }
  return tesseractPromise;
}

export class OcrEngine {
  /**
   * @param {{lang?:string, maxSide?:number, onLog?:(level:string,msg:string)=>void}} options
   */
  constructor(options = {}) {
    this.lang = options.lang || 'tha+eng';
    this.maxSide = options.maxSide || 2000;
    this.onLog = options.onLog || (() => {});
    this.worker = null;
    this.queue = Promise.resolve();
    this.starting = null;
  }

  async ensureWorker() {
    if (this.worker) return this.worker;
    if (!this.starting) {
      this.starting = (async () => {
        const Tesseract = await loadTesseract();
        this.onLog('info', 'OCR: กำลังเตรียมเอนจิน (ภาษา ' + this.lang + ') ครั้งแรกอาจใช้เวลาสักครู่');
        const worker = await Tesseract.createWorker(this.lang, 1, {
          workerPath: new URL('worker.min.js', VENDOR).href,
          corePath: new URL('core/', VENDOR).href,
          langPath: new URL('lang/', VENDOR).href,
          gzip: true,
          logger: () => {},
          errorHandler: (err) => this.onLog('error', 'OCR: ' + (err && err.message ? err.message : String(err))),
        });
        this.worker = worker;
        this.onLog('ok', 'OCR: เอนจินพร้อมใช้งาน');
        return worker;
      })();
    }
    return this.starting;
  }

  /** วาดหน้า PDF ลง canvas ตามความละเอียดที่เหมาะกับ OCR */
  async renderPage(page) {
    const base = page.getViewport({ scale: 1 });
    const longest = Math.max(base.width, base.height);
    const scale = Math.max(1, Math.min(3, this.maxSide / longest));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport, intent: 'print' }).promise;
    return canvas;
  }

  /**
   * อ่านข้อความจากหน้า PDF หนึ่งหน้า — งานจะถูกจัดคิวให้ทำทีละหน้า
   * @returns {Promise<string>}
   */
  recognizePage(page) {
    const task = this.queue.then(async () => {
      const worker = await this.ensureWorker();
      const canvas = await this.renderPage(page);
      try {
        const { data } = await worker.recognize(canvas);
        return (data && data.text) || '';
      } finally {
        canvas.width = canvas.height = 0;
      }
    });
    // กันไม่ให้ error ของงานหนึ่งทำให้คิวทั้งหมดพัง
    this.queue = task.catch(() => {});
    return task;
  }

  async terminate() {
    const worker = this.worker;
    this.worker = null;
    this.starting = null;
    if (worker) {
      try {
        await worker.terminate();
        this.onLog('info', 'OCR: ปิดเอนจินแล้ว');
      } catch {
        /* ไม่เป็นไร */
      }
    }
  }
}
