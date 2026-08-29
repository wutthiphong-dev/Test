/**
 * ui-test-advanced.mjs — ทดสอบฟีเจอร์หนัก ๆ ในเบราว์เซอร์: OCR, แตกรูปภาพ, ยกเลิกกลางคัน
 *
 *   node server.js 8123 &
 *   CHROME=/path/to/chrome node test/ui-test-advanced.mjs http://127.0.0.1:8123/
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.argv[2] || 'http://127.0.0.1:8080/';

let chromium;
try {
  ({ chromium } = await import('playwright-core'));
} catch {
  console.error('ต้องติดตั้ง playwright-core ก่อน: npm install playwright-core');
  process.exit(2);
}

const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox'] });
const page = await (await browser.newContext()).newPage();
const problems = [];
page.on('pageerror', (e) => problems.push('pageerror: ' + e.message));
page.on('response', (r) => {
  if (r.status() >= 400) problems.push('http ' + r.status() + ': ' + r.url());
});

const check = (name, ok, extra = '') => {
  console.log((ok ? '  ✔ ' : '  ✖ ') + name + (extra ? ' — ' + extra : ''));
  if (!ok) process.exitCode = 1;
};

await page.goto(BASE, { waitUntil: 'networkidle' });

/* ---------- แตกรูปภาพผ่าน Web Worker (ไม่เปิด OCR) ---------- */
console.log('ทดสอบการแตกรูปภาพใน Web Worker (OffscreenCanvas)');
await page.evaluate(() => { document.getElementById('settings-panel').open = true; });
await page.check('#set-extractImages');
await page.setInputFiles('#file-input', [path.join(here, 'fixtures', 'sample-scanned.pdf')]);
await page.click('#start-btn');
await page.waitForFunction(
  () => document.getElementById('overall-label').textContent.includes('เสร็จสิ้น'),
  null,
  { timeout: 120000 }
);
check('แตกรูปภาพได้แม้จะประมวลผลใน worker', (await page.textContent('.file-item')).includes('รูปภาพ 1 ไฟล์'),
  (await page.textContent('.file-item')).replace(/\s+/g, ' ').slice(0, 90));
await page.locator('.file-item').first().getByText('ดู / แก้ไข').click();
await page.waitForSelector('#preview-overlay:not(.hidden)');
check('มีลิงก์รูปภาพในผลลัพธ์', /!\[[^\]]*\]\(images\/[^)]+\.png\)/.test(await page.inputValue('#preview-editor')));
await page.click('#preview-close');
await page.click('#clear-btn');

/* ---------- OCR + แตกรูปภาพ กับไฟล์สแกน ---------- */
console.log('ทดสอบ OCR + แตกรูปภาพ (ใช้เวลาสักครู่)');
await page.check('#set-ocr');
await page.selectOption('#set-ocrMode', 'auto');
await page.selectOption('#set-ocrLang', 'tha+eng');
await page.setInputFiles('#file-input', [path.join(here, 'fixtures', 'sample-scanned.pdf')]);
await page.click('#start-btn');
await page.waitForFunction(
  () => document.getElementById('overall-label').textContent.includes('เสร็จสิ้น'),
  null,
  { timeout: 240000 }
);
check('แปลงไฟล์สแกนสำเร็จ', (await page.textContent('#overall-label')).includes('สำเร็จ 1'));
await page.locator('.file-item').first().getByText('ดู / แก้ไข').click();
await page.waitForSelector('#preview-overlay:not(.hidden)');
const md = await page.inputValue('#preview-editor');
console.log('    ตัวอย่างข้อความจาก OCR: ' + md.replace(/\s+/g, ' ').slice(0, 90) + '…');
check('OCR อ่านข้อความออกมาได้', md.replace(/\s/g, '').length > 80, md.length + ' ตัวอักษร');
check('OCR อ่านคำภาษาอังกฤษได้', /Quarterly|Inventory|Report/i.test(md));
check('OCR อ่านภาษาไทยได้บ้าง', /[฀-๿]{4,}/.test(md));
check('แทรกลิงก์รูปภาพที่แตกออกมา', /!\[[^\]]*\]\(images\/[^)]+\.png\)/.test(md));
await page.click('#preview-close');
check('แสดงจำนวนรูปภาพที่แตกได้', (await page.locator('.file-item').first().textContent()).includes('รูปภาพ 1 ไฟล์'));

/* ---------- ยกเลิกกลางคัน ---------- */
const large = path.join(here, 'fixtures', 'sample-large.pdf');
if (fs.existsSync(large)) {
  console.log('ทดสอบการยกเลิกกลางคัน (ไฟล์ 200 หน้า)');
  await page.click('#clear-btn');
  await page.uncheck('#set-ocr');
  await page.uncheck('#set-extractImages');
  await page.setInputFiles('#file-input', [large, large.replace('sample-large', 'sample-en')]);
  await page.click('#start-btn');
  await page.waitForTimeout(150);
  await page.click('#cancel-btn');
  await page.waitForFunction(
    () => !document.getElementById('start-btn').disabled || document.getElementById('overall-label').textContent.includes('เสร็จสิ้น'),
    null,
    { timeout: 60000 }
  );
  const text = await page.textContent('#file-list');
  check('มีไฟล์ที่ถูกยกเลิก', text.includes('ยกเลิกแล้ว'), (await page.textContent('#overall-label')));
  check('แอปยังใช้งานต่อได้หลังยกเลิก', !(await page.isDisabled('#clear-btn')));
} else {
  console.log('(ข้ามการทดสอบยกเลิก — ไม่มี sample-large.pdf)');
}

check('ไม่มี error ใน console', problems.length === 0, problems.slice(0, 3).join(' | '));
await browser.close();
console.log(process.exitCode ? '\nมีบางข้อไม่ผ่าน' : '\nผ่านทั้งหมด');
