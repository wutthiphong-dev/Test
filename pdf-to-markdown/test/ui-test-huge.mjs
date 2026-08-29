/**
 * ui-test-huge.mjs — ทดสอบว่าไฟล์ขนาดใหญ่มาก (~4,000 หน้า) ไม่ทำให้หน้าเว็บค้าง
 *
 *   node test/make-fixtures.js --huge
 *   node server.js 8140 &
 *   CHROME=/path/to/chrome node test/ui-test-huge.mjs http://127.0.0.1:8140/
 *
 * วัดสองอย่าง: main thread ยังตอบสนองระหว่างแปลงหรือไม่ และปุ่มยกเลิกหยุดได้ทันทีหรือไม่
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const HUGE = path.join(here, 'fixtures', 'sample-huge.pdf');

if (!fs.existsSync(HUGE)) {
  console.error('ไม่พบ sample-huge.pdf — สร้างก่อนด้วย: node test/make-fixtures.js --huge');
  process.exit(2);
}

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
page.on('console', (m) => {
  if (m.type() === 'error') problems.push('console: ' + m.text());
});

const check = (name, ok, extra = '') => {
  console.log((ok ? '  ✔ ' : '  ✖ ') + name + (extra ? ' — ' + extra : ''));
  if (!ok) process.exitCode = 1;
};

/** วัดว่าหน้าเว็บยังตอบสนองไหม: ให้ main thread วาดเฟรมถัดไปแล้วจับเวลา */
async function frameLatency() {
  return page.evaluate(
    () => new Promise((resolve) => {
      const t0 = performance.now();
      requestAnimationFrame(() => resolve(performance.now() - t0));
    })
  );
}

await page.goto(BASE, { waitUntil: 'networkidle' });
const sizeMb = (fs.statSync(HUGE).size / 1024 / 1024).toFixed(1);
console.log('ไฟล์ทดสอบ ' + sizeMb + ' MB (4,000 หน้า)');

await page.setInputFiles('#file-input', [HUGE]);
await page.click('#start-btn');

/* ---------- ระหว่างแปลง: หน้าเว็บต้องยังกดได้ ---------- */
const latencies = [];
let clicksOk = 0;
const rounds = 6;
for (let i = 0; i < rounds; i++) {
  await page.waitForTimeout(250);
  latencies.push(await frameLatency());
  // กดปุ่มจริง ๆ แล้วดูว่ามีผลทันทีไหม (สลับธีมไปกลับ)
  const before = await page.getAttribute('html', 'data-theme');
  await page.click('#theme-toggle', { timeout: 3000 });
  const after = await page.getAttribute('html', 'data-theme');
  if (before !== after) clicksOk += 1;
}
const worst = Math.max(...latencies);
const label = await page.textContent('#overall-label');
console.log('    ความหน่วงเฟรมสูงสุดระหว่างแปลง ' + worst.toFixed(0) + ' ms | สถานะ: ' + label.trim());
check('main thread ยังวาดเฟรมได้ระหว่างแปลง (ไม่ค้าง)', worst < 1000, worst.toFixed(0) + ' ms');
check('ปุ่มบนหน้าเว็บยังกดได้ทุกครั้งระหว่างแปลง', clicksOk === rounds, clicksOk + '/' + rounds);
check('ความคืบหน้าขยับจริง', /หน้า \d+ \/ 4000|กำลัง/.test(await page.textContent('.file-item')),
  (await page.textContent('.file-item')).replace(/\s+/g, ' ').slice(0, 80));

/* ---------- ยกเลิกกลางคัน ต้องหยุดทันที ---------- */
if (await page.isEnabled('#cancel-btn')) {
  const cancelStart = Date.now();
  await page.click('#cancel-btn');
  await page.waitForFunction(
    () => document.getElementById('file-list').textContent.includes('ยกเลิกแล้ว'),
    null,
    { timeout: 10000 }
  );
  const cancelMs = Date.now() - cancelStart;
  check('กดยกเลิกแล้วหยุดทันที (worker.terminate)', cancelMs < 3000, cancelMs + ' ms');
  check('หน้าเว็บยังตอบสนองหลังยกเลิก', (await frameLatency()) < 500);
} else {
  console.log('  (แปลงเสร็จก่อนจะได้กดยกเลิก — ข้ามการทดสอบยกเลิกรอบนี้)');
}

/* ---------- แปลงใหม่จนจบ ---------- */
console.log('แปลงไฟล์เดิมอีกครั้งจนจบ (อาจใช้เวลาสักครู่)');
await page.click('#clear-btn');
await page.setInputFiles('#file-input', [HUGE]);
const runStart = Date.now();
await page.click('#start-btn');
await page.waitForFunction(
  () => document.getElementById('overall-label').textContent.includes('เสร็จสิ้น'),
  null,
  { timeout: 600000 }
);
const runSecs = (Date.now() - runStart) / 1000;
const row = await page.textContent('.file-item');
check('แปลงไฟล์ 4,000 หน้าจนจบได้ (ไม่ค้าง)', row.includes('สำเร็จ'), row.replace(/\s+/g, ' ').slice(0, 110));
check('ใช้เวลาอยู่ในเกณฑ์ที่ยอมรับได้', runSecs < 300, runSecs.toFixed(1) + ' วินาที');
check('ยังตอบสนองทันทีหลังแปลงเสร็จ', (await frameLatency()) < 500);

await page.evaluate(() => { document.getElementById('log-panel').open = true; });
const logText = await page.textContent('#log-body');
check('มี log บอกเวลาที่ใช้ของแต่ละขั้นตอน', /รวมเวลาทั้งหมด/.test(logText) && /หน้าที่ช้าที่สุด/.test(logText));
check('มี log สรุปจำนวนหน้าที่สกัดข้อความได้', /สกัดข้อความครบ/.test(logText));

check('ไม่มี error ใน console', problems.length === 0, problems.slice(0, 3).join(' | '));
await browser.close();
console.log(process.exitCode ? '\nมีบางข้อไม่ผ่าน' : '\nผ่านทั้งหมด');
