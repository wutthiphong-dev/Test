/**
 * ui-test.mjs — ทดสอบเว็บแอปจริงในเบราว์เซอร์ (ต้องมี playwright-core และ Chromium)
 *
 *   npm install playwright-core         (ติดตั้งชั่วคราว ไม่ใช่ dependency ของแอป)
 *   node server.js 8123 &
 *   CHROME=/path/to/chrome node test/ui-test.mjs http://127.0.0.1:8123/
 *
 * ทดสอบตั้งแต่เพิ่มไฟล์ -> แปลง -> พรีวิว -> ส่งออก zip
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const FIXTURES = ['sample-en.pdf', 'sample-th.pdf', 'sample-scanned.pdf', 'sample-broken.pdf'].map((f) =>
  path.join(here, 'fixtures', f)
);

let chromium;
try {
  ({ chromium } = await import('playwright-core'));
} catch {
  console.error('ต้องติดตั้ง playwright-core ก่อน: npm install playwright-core');
  process.exit(2);
}

const executablePath = process.env.CHROME || undefined;
const browser = await chromium.launch({ executablePath, args: ['--no-sandbox'] });
const context = await browser.newContext({ acceptDownloads: true });
const page = await context.newPage();

const problems = [];
page.on('console', (msg) => {
  if (msg.type() === 'error') problems.push('console: ' + msg.text());
});
page.on('pageerror', (err) => problems.push('pageerror: ' + err.message));
page.on('response', (res) => {
  if (res.status() >= 400) problems.push('http ' + res.status() + ': ' + res.url());
});

const check = (name, ok, extra = '') => {
  console.log((ok ? '  ✔ ' : '  ✖ ') + name + (extra ? ' — ' + extra : ''));
  if (!ok) process.exitCode = 1;
  return ok;
};

console.log('เปิดหน้าเว็บ ' + BASE);
await page.goto(BASE, { waitUntil: 'networkidle' });
check('โหลดหน้าเว็บได้', (await page.title()).includes('Markdown'));

await page.setInputFiles('#file-input', FIXTURES);
await page.waitForSelector('.file-item');
check('เพิ่มไฟล์เข้าคิวได้ 4 ไฟล์', (await page.locator('.file-item').count()) === 4);

await page.click('#start-btn');
await page.waitForFunction(
  () => document.getElementById('overall-label').textContent.includes('เสร็จสิ้น'),
  null,
  { timeout: 120000 }
);
const overall = await page.textContent('#overall-label');
check('ไฟล์ดี 3 ไฟล์แปลงสำเร็จ แม้จะมีไฟล์เสียปนมา', overall.includes('สำเร็จ 3'), overall);
const brokenText = await page.locator('.file-item', { hasText: 'sample-broken.pdf' }).textContent();
check('ไฟล์เสียขึ้นสถานะล้มเหลวพร้อมเหตุผล', brokenText.includes('ล้มเหลว') && brokenText.includes('ไฟล์เสีย'), brokenText.replace(/\s+/g, ' ').slice(0, 90));

// เปิดพรีวิวไฟล์ภาษาอังกฤษ
await page.locator('.file-item', { hasText: 'sample-en.pdf' }).getByText('ดู / แก้ไข').click();
await page.waitForSelector('#preview-overlay:not(.hidden)');
const md = await page.inputValue('#preview-editor');
check('พรีวิวมีหัวข้อ H1', md.includes('# Chapter 1: Getting Started'));
check('ไม่มี header ซ้ำปนมา', !md.includes('Acme Handbook'));
check('ไม่มีเลขหน้าปนมา', !/Page \d of 4/.test(md));
check('มีตาราง markdown', md.includes('| Environment | Replicas | Retention |'));
check('มี bullet list', md.includes('- Verify the SHA-256 checksum before extracting anything.'));
check('รวมย่อหน้าที่ถูกตัดบรรทัด', md.includes('written for engineers who have already completed'));

// แท็บแสดงผล
await page.click('.tab[data-tab="render"]');
await page.waitForSelector('#preview-render table');
check('เรนเดอร์ตารางในหน้าพรีวิวได้', (await page.locator('#preview-render table').count()) > 0);

// แก้ไขแล้วบันทึก
await page.click('.tab[data-tab="edit"]');
await page.fill('#preview-editor', md + '\n\nแก้ไขโดยผู้ใช้\n');
await page.click('#preview-save');
await page.click('#preview-close');
check('สถานะเปลี่ยนเป็นแก้ไขแล้ว',
  (await page.locator('.file-item', { hasText: 'sample-en.pdf' }).textContent()).includes('แก้ไขแล้ว'));

// ตรวจไฟล์ภาษาไทย
await page.locator('.file-item', { hasText: 'sample-th.pdf' }).getByText('ดู / แก้ไข').click();
await page.waitForSelector('#preview-overlay:not(.hidden)');
const th = await page.inputValue('#preview-editor');
check('ภาษาไทย: หัวข้อถูกต้อง', th.includes('# บทที่ 1 ภาพรวมระบบ'));
check('ภาษาไทย: ซ่อมสระอำแล้ว', th.includes('จำนวน') && !th.includes('จํานวน'));
check('ภาษาไทย: ตัด header/footer ออกแล้ว', !th.includes('ฉบับร่างภายใน') && !th.includes('หน้า 1 / 3'));
check('ภาษาไทย: มีตาราง', th.includes('| ประเภทสินค้า | รอบการนับ | ผู้รับผิดชอบ |'));
await page.click('#preview-close');

// ไฟล์สแกน ต้องมีคำเตือน
const scannedText = await page.locator('.file-item', { hasText: 'sample-scanned.pdf' }).textContent();
check('ไฟล์สแกน: มีคำเตือนว่าสกัดข้อความได้น้อย', scannedText.includes('สแกน'));

// ดาวน์โหลด zip
const [download] = await Promise.all([
  page.waitForEvent('download', { timeout: 60000 }),
  page.click('#export-zip'),
]);
const zipPath = path.join(process.env.TMPDIR || '/tmp', 'pdf2md-ui-test.zip');
await download.saveAs(zipPath);
const size = fs.statSync(zipPath).size;
check('ดาวน์โหลด .zip ได้', size > 500, size + ' bytes');

check('ปุ่มบันทึกลงโฟลเดอร์ใช้งานได้ (เบราว์เซอร์รองรับ File System Access API)',
  !(await page.isDisabled('#save-folder')));

// สรุปผลท้ายสุด
const summary = await page.textContent('#summary-body');
check('มีสรุปผลไฟล์ที่สำเร็จ/ล้มเหลว', summary.includes('sample-en.pdf') && summary.includes('sample-broken.pdf'));

// สลับธีม
await page.click('#theme-toggle');
check('สลับเป็นโหมดมืดได้', (await page.getAttribute('html', 'data-theme')) === 'dark');

check('ไม่มี error ใน console', problems.length === 0, problems.join(' | '));

await browser.close();
console.log(process.exitCode ? '\nมีบางข้อไม่ผ่าน' : '\nผ่านทั้งหมด');
