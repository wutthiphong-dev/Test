/**
 * ui-test-ai.mjs — ทดสอบฟีเจอร์ "แก้ข้อความด้วย AI" ทั้งเส้นทางในเบราว์เซอร์จริง
 *
 * ใช้ mock-gemini.mjs แทน Google จึงไม่ต้องมีคีย์จริงและไม่ต้องต่อเน็ต
 *
 *   node test/mock-gemini.mjs 8792 &
 *   GEMINI_API_BASE=http://127.0.0.1:8792 node server.js 8127 &
 *   CHROME=/path/to/chrome node test/ui-test-ai.mjs http://127.0.0.1:8127/ http://127.0.0.1:8792
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.argv[2] || 'http://127.0.0.1:8127/';
const MOCK = process.argv[3] || 'http://127.0.0.1:8792';
const BROKEN = path.join(here, 'fixtures', 'sample-th-broken.pdf');
const TEST_KEY = 'AIzaSyUI-TEST-abcdefghijklmnop';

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
  if (r.status() >= 400 && r.status() !== 403 && r.status() !== 428) {
    problems.push('http ' + r.status() + ': ' + r.url());
  }
});

const check = (name, ok, extra = '') => {
  console.log((ok ? '  ✔ ' : '  ✖ ') + name + (extra ? ' — ' + extra : ''));
  if (!ok) process.exitCode = 1;
};

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.evaluate(() => {
  document.getElementById('settings-panel').open = true;
});

/* ---------------- หน้า Settings ---------------- */
console.log('หน้าตั้งค่า Gemini');
await page.waitForFunction(() => !document.getElementById('ai-status-badge').textContent.includes('กำลังตรวจสอบ'));
check('เริ่มต้นแจ้งว่ายังไม่ได้ตั้งค่าคีย์',
  (await page.textContent('#ai-status-badge')).includes('ยังไม่ได้ตั้งค่า'));
check('มีคำเตือนเรื่องอินเทอร์เน็ตและข้อมูลที่ส่งออก',
  (await page.textContent('.ai-privacy')).includes('อินเทอร์เน็ต') &&
  (await page.textContent('.ai-privacy')).includes('ย่อหน้า'));

await page.fill('#ai-key-input', TEST_KEY);
await page.click('#ai-key-save');
await page.waitForFunction(() => document.getElementById('ai-status-badge').textContent.includes('ตั้งค่าคีย์แล้ว'), null, { timeout: 15000 });
check('บันทึกคีย์แล้วสถานะเปลี่ยนเป็นตั้งค่าแล้ว', true);
check('ล้างช่องกรอกคีย์ทิ้งหลังบันทึก (ไม่ค้างอยู่ในหน้าเว็บ)', (await page.inputValue('#ai-key-input')) === '');
check('แสดงคีย์แบบปิดบัง ไม่ใช่คีย์เต็ม',
  (await page.textContent('#ai-status-text')).includes('…') &&
  !(await page.content()).includes(TEST_KEY));
const storage = await page.evaluate(() => JSON.stringify(localStorage));
check('ไม่มีคีย์อยู่ใน localStorage ของเบราว์เซอร์', !storage.includes('AIzaSyUI'));

await page.click('#ai-key-test');
await page.waitForFunction(() => document.getElementById('ai-status-badge').textContent.includes('คีย์ใช้งานได้'), null, { timeout: 20000 });
check('ปุ่มทดสอบคีย์ทำงานและรายงานผล', (await page.textContent('#ai-status-text')).includes('พร้อมใช้งาน'));

await page.click('#ai-model-refresh');
await page.waitForFunction(() => document.querySelectorAll('#ai-model-list option').length >= 2, null, { timeout: 15000 });
check('โหลดรายชื่อโมเดลจากคีย์ได้', (await page.locator('#ai-model-list option').count()) >= 2);
check('ค่าเริ่มต้นเป็นโมเดล Flash รุ่นประหยัด', (await page.inputValue('#ai-model-input')).includes('flash-lite'));

/* ---------------- ปุ่มทำความสะอาดข้อความ (สำหรับไฟล์ที่แปลงไว้ก่อนมีฟีเจอร์นี้) ---------------- */
console.log('ปุ่มทำความสะอาดข้อความ');
await page.uncheck('#set-cleanThaiSpacing'); // จำลองไฟล์เก่าที่แปลงไว้ตอนยังไม่มีการทำความสะอาด
await page.setInputFiles('#file-input', [path.join(here, 'fixtures', 'sample-th-spaced.pdf')]);
await page.click('#start-btn');
await page.waitForFunction(() => document.getElementById('overall-label').textContent.includes('เสร็จสิ้น'), null, { timeout: 120000 });
await page.locator('.file-item', { hasText: 'sample-th-spaced.pdf' }).getByText('ดู / แก้ไข').click();
await page.waitForSelector('#preview-overlay:not(.hidden)');
const dirty = await page.inputValue('#preview-editor');
check('ปิดการทำความสะอาดแล้วข้อความยังเพี้ยนอยู่', dirty.includes('ท าไม') && dirty.includes('แ ต ก'));
await page.click('#preview-clean');
await page.waitForFunction(
  () => !document.getElementById('preview-editor').value.includes('ท าไม'),
  null,
  { timeout: 30000 }
);
const cleaned = await page.inputValue('#preview-editor');
check('กดปุ่มแล้ว “ท าไม” กลายเป็น “ทำไม”', cleaned.includes('ทำไม') && !cleaned.includes('ท าไม'));
check('กดปุ่มแล้วตัวอักษรที่ถูกเว้นวรรคถูกยุบ', cleaned.includes('แตกต่างกันไปมาสร้างค่ายกล'));
check('สแกนใหม่หลังทำความสะอาด (ไม่เหลือจุดที่ต้องใช้ AI)',
  (await page.locator('.ai-issue').count()) === 0 || (await page.textContent('#tab-ai-count')) === '',
  await page.textContent('#tab-ai-count'));
await page.click('#preview-close');
await page.click('#clear-btn');
await page.check('#set-cleanThaiSpacing');

/* ---------------- แปลงไฟล์ที่ข้อความเพี้ยน ---------------- */
console.log('แปลงไฟล์ที่ font encoding เพี้ยน');
await page.setInputFiles('#file-input', [BROKEN]);
await page.click('#start-btn');
await page.waitForFunction(() => document.getElementById('overall-label').textContent.includes('เสร็จสิ้น'), null, { timeout: 120000 });
const rowText = await page.textContent('.file-item');
check('รายการไฟล์เตือนว่ามีจุดที่ต้องให้ AI ช่วย', /เหลือให้ AI \d+ จุด/.test(rowText), rowText.replace(/\s+/g, ' ').slice(0, 100));

await page.locator('.file-item').first().getByText('ดู / แก้ไข').click();
await page.waitForSelector('#preview-overlay:not(.hidden)');
await page.click('.tab[data-tab="ai"]');
await page.waitForSelector('#preview-ai:not(.hidden)');

const issueCount = await page.locator('.ai-issue').count();
check('สแกนเจอจุดที่น่าสงสัยและแสดงในแถบข้าง', issueCount > 10, issueCount + ' จุด');
check('ไฮไลต์จุดที่น่าสงสัยในเนื้อความ', (await page.locator('#ai-text mark').count()) > 10);
check('แท็บแสดงจำนวนจุดที่พบ', /\d+/.test(await page.textContent('#tab-ai-count')));

/* ---------------- แก้ทีละจุด + ปฏิเสธ ---------------- */
console.log('แก้ทีละจุด');
const first = page.locator('.ai-issue').first();
const firstBefore = (await first.textContent()).includes('ยังไม่แก้');
check('จุดแรกเริ่มต้นที่สถานะยังไม่แก้', firstBefore);
await first.getByText('แก้จุดนี้ด้วย AI').click();
await page.waitForFunction(() => document.querySelector('.ai-issue .ai-diff-new') !== null, null, { timeout: 30000 });
check('AI เสนอผลแก้ไขพร้อมเปรียบเทียบข้อความเดิม/ใหม่',
  (await page.locator('.ai-issue .ai-diff-old').count()) > 0 &&
  (await page.locator('.ai-issue .ai-diff-new').count()) > 0);
const suggestion = await page.locator('.ai-issue .ai-diff-new').first().textContent();
check('ข้อความที่เสนอไม่มีอักขระเพี้ยนเหลืออยู่', !/[ˠˡˣ˫˱]/.test(suggestion), suggestion);

// ปฏิเสธจุดที่สอง
const second = page.locator('.ai-issue').nth(1);
await second.getByText('แก้จุดนี้ด้วย AI').click();
await page.waitForFunction(
  () => document.querySelectorAll('.ai-issue .ai-diff-new').length >= 2, null, { timeout: 30000 });
await second.getByText('ปฏิเสธ').click();
check('ปฏิเสธทีละจุดได้', (await page.locator('.ai-issue.is-rejected').count()) >= 1);

// ยอมรับจุดแรก
const textBefore = await page.inputValue('#preview-editor');
await page.locator('.ai-issue').first().getByText('ยอมรับ').click();
await page.waitForTimeout(400);
const textAfter = await page.inputValue('#preview-editor');
check('ยอมรับแล้วข้อความในตัวแก้ไขเปลี่ยนจริง', textBefore !== textAfter);
check('มีไฮไลต์สีเฉพาะของ AI สำหรับจุดที่แก้แล้ว', (await page.locator('#ai-text mark.ai').count()) >= 1);

/* ---------------- แก้ทั้งหมด ---------------- */
console.log('แก้ทั้งหมดด้วย AI');
const statsBeforeAll = await (await fetch(MOCK + '/__stats')).json();
await page.click('#ai-fix-all');
await page.waitForSelector('#ai-confirm:not(.hidden)');
const confirmText = await page.textContent('#ai-confirm');
check('มีหน้ายืนยันบอกจำนวนครั้งที่จะเรียกก่อนเริ่มจริง', /จะเรียก Gemini ทั้งหมด \d+ ครั้ง/.test(confirmText), confirmText.replace(/\s+/g, ' ').slice(0, 120));
check('หน้ายืนยันบอกโมเดลและจำนวนคำขอพร้อมกัน', /โมเดล/.test(confirmText) && /พร้อมกันสูงสุด \d+/.test(confirmText));

await page.click('#ai-confirm .btn-primary');
await page.waitForSelector('#ai-run-progress:not(.hidden)');
await page.waitForFunction(
  () => document.querySelectorAll('.ai-issue .badge').length > 0 &&
    [...document.querySelectorAll('.ai-issue')].every((el) => !el.textContent.includes('กำลังถาม AI')),
  null,
  { timeout: 120000 }
);
check('แสดงความคืบหน้าระหว่างแก้ทั้งหมด', (await page.textContent('#ai-progress-label')).includes('แก้แล้ว'));

const suggested = await page.locator('.ai-issue .ai-diff-new').count();
check('AI เสนอผลครบทุกจุดที่ค้างอยู่', suggested > 10, suggested + ' จุด');

await page.click('#ai-accept-all');
await page.waitForTimeout(600);
check('จุดที่ผู้ใช้ปฏิเสธไว้ยังไม่ถูกแก้ (ระบบเคารพการปฏิเสธ)',
  (await page.locator('.ai-issue').count()) === 1, (await page.locator('.ai-issue').count()) + ' จุด');

// กลับไปแก้จุดที่เคยปฏิเสธ เพื่อยืนยันว่าเปลี่ยนใจได้
const remaining = page.locator('.ai-issue').first();
await remaining.getByText('แก้จุดนี้ด้วย AI').click();
await page.waitForFunction(() => document.querySelector('.ai-issue .ai-diff-new') !== null, null, { timeout: 30000 });
await page.locator('.ai-issue').first().getByText('ยอมรับ').click();
await page.waitForTimeout(500);
check('กลับมาแก้จุดที่เคยปฏิเสธได้', (await page.locator('.ai-issue').count()) === 0,
  (await page.locator('.ai-issue').count()) + ' จุด');

const finalText = await page.inputValue('#preview-editor');
check('หลังยอมรับทั้งหมด ไม่มีอักขระเพี้ยนเหลือ', !/[ˠˡˣ˫˱]/.test(finalText.replace(/[^\S\n]/g, ' ')), (finalText.match(/[ˠˡˣ˫˱]/g) || []).join(''));
check('คำที่เคยเพี้ยนกลับมาถูกต้อง',
  finalText.includes('ฝ่ายบัญชี') && finalText.includes('ทั้งหมด') && finalText.includes('บทที่'));
check('สแกนแล้วไม่เหลือจุดที่น่าสงสัย', (await page.locator('.ai-issue').count()) === 0,
  (await page.locator('.ai-issue').count()) + ' จุด');

/* ---------------- ตรวจฝั่ง mock ---------------- */
const stats = await (await fetch(MOCK + '/__stats')).json();
check('จำกัดจำนวนคำขอพร้อมกันไม่เกิน 3', stats.maxConcurrent <= 3, 'สูงสุด ' + stats.maxConcurrent);
const sentItems = (stats.batchItems || 0) - (statsBeforeAll.batchItems || 0);
const sentCalls = stats.total - statsBeforeAll.total;
check('รวมหลายจุดเป็นคำขอเดียว (ประหยัดโทเคน)', sentItems >= 15 && sentCalls < 5,
  'ส่ง ' + sentItems + ' จุด โดยใช้เพียง ' + sentCalls + ' คำขอ');

// เรียกซ้ำจุดเดิมต้องใช้แคช ไม่ยิงใหม่
const callsBefore = stats.total;
await page.click('#ai-rescan');
await page.waitForTimeout(300);
const statsAfter = await (await fetch(MOCK + '/__stats')).json();
check('สแกนใหม่แล้วไม่เรียก Gemini ซ้ำ (ใช้แคช)', statsAfter.total === callsBefore, callsBefore + ' -> ' + statsAfter.total);

check('ไม่มี error ใน console', problems.length === 0, problems.slice(0, 3).join(' | '));
await browser.close();
console.log(process.exitCode ? '\nมีบางข้อไม่ผ่าน' : '\nผ่านทั้งหมด');
