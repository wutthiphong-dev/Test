/**
 * ตัวรันทดสอบฝั่ง Node — ใช้เอนจินตัวเดียวกับเว็บแอป (js/core/*) แปลงไฟล์ PDF เป็น Markdown
 *
 *   node test/convert-file.mjs test/fixtures/sample-en.pdf [--json] [--set key=value ...]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { convertPdf, DEFAULT_SETTINGS } from '../js/core/convert.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const vendor = path.join(here, '..', 'vendor', 'pdfjs');

export async function loadPdfjs() {
  const pdfjs = await import(path.join(vendor, 'pdf.min.mjs'));
  pdfjs.GlobalWorkerOptions.workerSrc = path.join(vendor, 'pdf.worker.min.mjs');
  return pdfjs;
}

export async function convertFile(file, settings = {}) {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(fs.readFileSync(file));
  const task = pdfjs.getDocument({
    data,
    standardFontDataUrl: path.join(vendor, 'standard_fonts') + path.sep,
    cMapUrl: path.join(vendor, 'cmaps') + path.sep,
    cMapPacked: true,
    isEvalSupported: false,
  });
  const pdfDoc = await task.promise;
  const logs = [];
  try {
    const result = await convertPdf({
      pdfDoc,
      settings,
      onLog: (level, msg) => logs.push(`[${level}] ${msg}`),
    });
    return { ...result, logs };
  } finally {
    await pdfDoc.destroy();
  }
}

if (process.argv[1] && process.argv[1].endsWith('convert-file.mjs')) {
  const file = process.argv[2];
  if (!file) {
    console.error('ใช้: node test/convert-file.mjs <ไฟล์.pdf> [--json]');
    process.exit(1);
  }
  const settings = {};
  for (let i = 3; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a === '--set') {
      const [k, v] = process.argv[++i].split('=');
      settings[k] = v === 'true' ? true : v === 'false' ? false : isNaN(+v) ? v : +v;
    }
  }
  const res = await convertFile(file, settings);
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ stats: res.stats, warnings: res.warnings, logs: res.logs }, null, 2));
  } else {
    console.log(res.markdown);
    console.error('--- stats ---');
    console.error(JSON.stringify(res.stats));
    for (const w of res.warnings) console.error('WARN', w.message);
  }
}
