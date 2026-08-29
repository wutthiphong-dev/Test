/**
 * pdfjs.js — ตั้งค่า pdf.js ให้ใช้ไฟล์ที่ bundle ไว้ในโปรเจกต์ (ไม่พึ่ง CDN)
 */
import * as pdfjsLib from '../vendor/pdfjs/pdf.min.mjs';

const VENDOR = new URL('../vendor/pdfjs/', import.meta.url);

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', VENDOR).href;

export { pdfjsLib };

/**
 * เปิดไฟล์ PDF จาก ArrayBuffer
 * หมายเหตุ: pdf.js จะ transfer buffer ไปให้ worker เพื่อลดการใช้หน่วยความจำฝั่ง main thread
 */
export function openPdf(data, options = {}) {
  return pdfjsLib.getDocument({
    data,
    cMapUrl: new URL('cmaps/', VENDOR).href,
    cMapPacked: true,
    standardFontDataUrl: new URL('standard_fonts/', VENDOR).href,
    isEvalSupported: false,
    ...options,
  });
}
