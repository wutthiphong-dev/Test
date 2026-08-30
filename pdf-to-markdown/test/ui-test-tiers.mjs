/**
 * ui-test-tiers.mjs — ทดสอบระบบซ่อมข้อความแบบลำดับขั้น (Tier 1-4) ในเบราว์เซอร์จริง
 *
 *   node test/mock-gemini.mjs 8792 &
 *   GEMINI_API_BASE=http://127.0.0.1:8792 node server.js 8160 &
 *   CHROME=/path/to/chrome node test/ui-test-tiers.mjs http://127.0.0.1:8160/ http://127.0.0.1:8792
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.argv[2] || 'http://127.0.0.1:8080/';
const MOCK = process.argv[3] || 'http://127.0.0.1:8792';
const DROPPED = path.join(here, 'fixtures', 'sample-th-dropped.pdf');
const PUA = path.join(here, 'fixtures', 'sample-th-pua.pdf');
const SPACED = path.join(here, 'fixtures', 'sample-th-spaced.pdf');
const TEST_KEY = 'AIzaSyTIER-TEST-abcdefghijklmn';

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
/** รอให้การสแกนในแถบข้าง (ทำใน worker) เสร็จก่อนตรวจผล */
const waitScan = () =>
  page.waitForFunction(
    () => !document.getElementById('ai-summary').textContent.includes('กำลังสแกน'),
    null,
    { timeout: 60000 }
  );
const waitDone = () =>
  page.waitForFunction(() => document.getElementById('overall-label').textContent.includes('เสร็จสิ้น'), null, { timeout: 180000 });

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.evaluate(() => { document.getElementById('settings-panel').open = true; });

/* ---------------- ตั้งค่าคีย์ (สำหรับ Tier 4) ---------------- */
await page.fill('#ai-key-input', TEST_KEY);
await page.click('#ai-key-save');
await page.waitForFunction(() => document.getElementById('ai-status-badge').textContent.includes('ตั้งค่าคีย์แล้ว'), null, { timeout: 15000 });

/* ---------------- รหัสฟอนต์ไทย (กล่องสี่เหลี่ยม) ---------------- */
console.log('ไฟล์ที่ ToUnicode ชี้ไปที่ Private Use Area (อาการ “กล่องสี่เหลี่ยม”)');
await page.setInputFiles('#file-input', [PUA]);
await page.click('#start-btn');
await waitDone();
await page.locator('.file-item').first().getByText('ดู / แก้ไข').click();
await page.waitForSelector('#preview-overlay:not(.hidden)');
const puaMd = await page.inputValue('#preview-editor');
check('ไม่เหลือกล่องสี่เหลี่ยมในผลลัพธ์',
  ![...puaMd].some((ch) => ch.charCodeAt(0) >= 0xe000 && ch.charCodeAt(0) <= 0xf8ff));
check('ข้อความไทยถูกต้องทั้งประโยค',
  puaMd.includes('บทที่ 351 วานรขาวลากดาบ คำพูดของวิญญูชน') &&
  puaMd.includes('อาจารย์ฝึกยุทธ์นั่งอยู่ข้างโต๊ะหิน ถือกระเป๋าใบเล็ก'),
  puaMd.split('\n')[0]);
await page.click('.tab[data-tab="ai"]');
await page.waitForSelector('#preview-ai:not(.hidden)');
await waitScan();
check('ไม่ต้องใช้ OCR หรือ AI เลยสำหรับไฟล์แบบนี้', (await page.locator('.ai-issue').count()) === 0);
await page.click('#preview-close');
await page.evaluate(() => { document.getElementById('log-panel').open = true; });
check('log รายงานจำนวนรหัสฟอนต์ที่แปลง',
  /แปลงรหัสฟอนต์ไทย \(Private Use Area\) กลับเป็นอักขระมาตรฐาน [\d,]+ ตัว/.test(await page.textContent('#log-body')));
await page.click('#clear-btn');

/* ---------------- Tier 1-3 ทำงานระหว่างแปลง ---------------- */
console.log('แปลงไฟล์ที่มีตัวอักษรตกหล่นและ □ (Tier 1-3)');
check('ค่าเริ่มต้นเปิด Tier 2 และ Tier 3 ไว้',
  (await page.isChecked('#set-detectMissingGlyphs')) && (await page.isChecked('#set-ocrRegions')));

await page.setInputFiles('#file-input', [DROPPED]);
await page.click('#start-btn');
await waitDone();

const row = await page.textContent('.file-item');
console.log('    ' + row.replace(/\s+/g, ' ').slice(0, 150));
check('รายการไฟล์แสดงจำนวนที่แก้ด้วย OCR', /OCR \d+ จุด/.test(row), row.match(/OCR \d+ จุด/)?.[0]);
check('รายการไฟล์แสดงจำนวนที่เหลือให้ AI', /เหลือให้ AI \d+ จุด/.test(row));

await page.evaluate(() => { document.getElementById('log-panel').open = true; });
const log = await page.textContent('#log-body');
check('log สรุปผลของแต่ละ Tier', /สรุปการซ่อมข้อความ — แก้ด้วยกฎภาษาไทย \d+ จุด/.test(log));
check('log บอกว่า Tier 2 พบกี่จุด', /Tier 2: พบจุดที่น่าจะมีตัวอักษรตกหล่น \d+ จุด/.test(log));
check('log บอกผลของ Tier 3', /Tier 3: OCR เฉพาะจุด \d+ จุด/.test(log), (log.match(/Tier 3: OCR เฉพาะจุด[^\n]*/) || [''])[0].slice(0, 110));

/* ---------------- ผลลัพธ์ในหน้า editor ---------------- */
await page.locator('.file-item').first().getByText('ดู / แก้ไข').click();
await page.waitForSelector('#preview-overlay:not(.hidden)');
const md = await page.inputValue('#preview-editor');
check('OCR เติมตัวอักษรอังกฤษที่หายไปกลับมา', md.includes('The printer is ready'), md.match(/The p[^.]*\./)?.[0]);
check('OCR แก้ตัวอักษร □ ให้ถูกต้อง', md.includes('พนักงานคลังตรวจนับสินค้าทุกสัปดาห์') && !md.includes('□'));
check('บรรทัดที่ถูกต้องอยู่แล้วไม่ถูกแตะ', md.includes('บรรทัดสุดท้ายนี้ถูกต้องทุกตัวอักษร'));

await page.click('.tab[data-tab="ai"]');
await page.waitForSelector('#preview-ai:not(.hidden)');
await waitScan();
check('มีกล่องสรุปผลของแต่ละ Tier ในแถบข้าง', (await page.textContent('#ai-tier-summary')).includes('กฎภาษาไทย'));
check('ไฮไลต์จุดที่ OCR แก้ด้วยสีเฉพาะ', (await page.locator('#ai-text mark.ocr').count()) > 0);
check('มีคำอธิบายสีของแต่ละ Tier', (await page.locator('.tier-legend span').count()) >= 4);
check('มีการ์ดของผล OCR ให้ตรวจทาน', (await page.locator('.ai-issue.is-ocr').count()) > 0);

/* ---------------- ปฏิเสธผล OCR แล้วต้องคืนค่าเดิม ---------------- */
const beforeReject = await page.inputValue('#preview-editor');
await page.locator('.ai-issue.is-ocr').first().getByText('ปฏิเสธ').click();
await page.waitForTimeout(400);
await waitScan();
const afterReject = await page.inputValue('#preview-editor');
check('ปฏิเสธผล OCR แล้วข้อความกลับเป็นของเดิม', beforeReject !== afterReject);
check('ข้อความเดิมที่มีปัญหากลับมาจริง', /The p nter|□/.test(afterReject), afterReject.match(/The p[^.]*\./)?.[0]);

/* ---------------- Tier 4: แก้ที่เหลือแบบ batch ---------------- */
const statsBefore = await (await fetch(MOCK + '/__stats')).json();
const issueCount = await page.locator('.ai-issue:not(.is-ocr)').count();
if (issueCount > 0) {
  await page.click('#ai-fix-all');
  await page.waitForSelector('#ai-confirm:not(.hidden)');
  const confirmText = await page.textContent('#ai-confirm');
  check('หน้ายืนยันบอกว่าจะรวมส่งเป็นชุด', /รวมส่งเป็นชุด ชุดละไม่เกิน \d+ จุด/.test(confirmText),
    confirmText.replace(/\s+/g, ' ').slice(0, 130));
  await page.click('#ai-confirm .btn-primary');
  await page.waitForFunction(
    () => [...document.querySelectorAll('.ai-issue')].every((el) => !el.textContent.includes('กำลังถาม AI')),
    null,
    { timeout: 120000 }
  );
  const statsAfter = await (await fetch(MOCK + '/__stats')).json();
  const calls = statsAfter.total - statsBefore.total;
  check('Tier 4 ใช้คำขอแบบ batch (คำขอน้อยกว่าจำนวนจุด)', calls <= Math.ceil(issueCount / 10),
    issueCount + ' จุด ใช้ ' + calls + ' คำขอ');
  check('ผลลัพธ์กลับมาจับคู่กับจุดได้ถูกต้อง', (await page.locator('.ai-issue .ai-diff-new').count()) > 0);
} else {
  console.log('  (ไม่เหลือจุดให้ AI แก้ — ข้ามการทดสอบ Tier 4)');
}
await page.click('#preview-close');

/* ---------------- ปิด Tier 3 แล้วต้องไม่มี OCR ---------------- */
console.log('ปิด Tier 3 แล้วแปลงใหม่');
await page.click('#clear-btn');
await page.uncheck('#set-ocrRegions');
await page.setInputFiles('#file-input', [DROPPED]);
await page.click('#start-btn');
await waitDone();
const rowNoOcr = await page.textContent('.file-item');
check('ปิด Tier 3 แล้วไม่มีการแก้ด้วย OCR', !/OCR \d+ จุด/.test(rowNoOcr), rowNoOcr.replace(/\s+/g, ' ').slice(0, 110));
check('แต่ยังตรวจเจอจุดที่ต้องให้ AI ช่วย', /เหลือให้ AI [1-9]/.test(rowNoOcr));
await page.check('#set-ocrRegions');

/* ---------------- Tier 1 ต้องยังทำงานเหมือนเดิม ---------------- */
console.log('ตรวจว่า Tier 1 (กฎภาษาไทย) ยังทำงานเหมือนเดิม');
await page.click('#clear-btn');
await page.setInputFiles('#file-input', [SPACED]);
await page.click('#start-btn');
await waitDone();
await page.locator('.file-item').first().getByText('ดู / แก้ไข').click();
await page.waitForSelector('#preview-overlay:not(.hidden)');
const spacedMd = await page.inputValue('#preview-editor');
check('Tier 1 ยังแก้ “ท าไม” เป็น “ทำไม”', spacedMd.includes('ทำไม') && !spacedMd.includes('ท าไม'));
check('Tier 1 ยังยุบตัวอักษรที่ถูกเว้นวรรค', spacedMd.includes('แตกต่างกันไปมาสร้างค่ายกล'));
await page.click('.tab[data-tab="ai"]');
await page.waitForSelector('#preview-ai:not(.hidden)');
await waitScan();
check('ไฟล์นี้ไม่ต้องใช้ OCR หรือ AI เลย', (await page.locator('.ai-issue').count()) === 0);
await page.click('#preview-close');

check('ไม่มี error ใน console', problems.length === 0, problems.slice(0, 3).join(' | '));
await browser.close();
console.log(process.exitCode ? '\nมีบางข้อไม่ผ่าน' : '\nผ่านทั้งหมด');
