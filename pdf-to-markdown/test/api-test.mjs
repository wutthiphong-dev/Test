/**
 * api-test.mjs — ทดสอบ endpoint /api/ai/* ของทั้ง server.js และ server.py
 *
 * ใช้ mock-gemini.mjs แทน Google จริง จึงทดสอบได้โดยไม่ต้องมี API key และไม่ต้องต่อเน็ต
 *
 *   node test/api-test.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..');
const ENV_PATH = path.join(ROOT, '.env');
const MOCK_PORT = 8795; // เลี่ยงพอร์ตที่ตัวอย่างใน README ใช้ (8790/8792)
const HEADERS = { 'X-Requested-With': 'pdf2md', 'Content-Type': 'application/json' };

let passed = 0;
let failed = 0;
const failures = [];

function check(name, ok, detail = '') {
  if (ok) {
    passed += 1;
    console.log('  ✔ ' + name);
  } else {
    failed += 1;
    failures.push(name + (detail ? ' — ' + detail : ''));
    console.log('  ✖ ' + name + (detail ? ' — ' + detail : ''));
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForPort(url, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      await fetch(url, { headers: HEADERS });
      return true;
    } catch {
      await sleep(150);
    }
  }
  throw new Error('เซิร์ฟเวอร์ไม่ขึ้นภายในเวลาที่กำหนด: ' + url);
}

function startProcess(cmd, args, env) {
  const child = spawn(cmd, args, {
    cwd: ROOT,
    env: { ...process.env, NO_BROWSER: '1', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}

async function api(base, route, options = {}) {
  const res = await fetch(base + route, {
    method: options.method || 'GET',
    headers: { ...HEADERS, ...(options.headers || {}) },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json, headers: res.headers };
}

/* ---------------- ชุดทดสอบต่อหนึ่งเซิร์ฟเวอร์ ---------------- */
async function testServer(label, cmd, args, port, mockBase) {
  console.log('\n' + label);
  if (fs.existsSync(ENV_PATH)) fs.rmSync(ENV_PATH);
  const child = startProcess(cmd, args, { GEMINI_API_BASE: mockBase, GEMINI_API_KEY: '' });
  const base = 'http://127.0.0.1:' + port;
  try {
    await waitForPort(base + '/');

    // ความปลอดภัย: ต้องมี header เฉพาะของแอป และ Origin ต้องเป็นของตัวเอง
    const noHeader = await fetch(base + '/api/ai/status');
    check('บล็อกคำขอที่ไม่มี header ของแอป (กันเว็บอื่นยิงเข้ามา)', noHeader.status === 403, 'ได้ ' + noHeader.status);
    const badOrigin = await api(base, '/api/ai/status', { headers: { Origin: 'https://evil.example' } });
    check('บล็อกคำขอที่มาจาก origin อื่น', badOrigin.status === 403, 'ได้ ' + badOrigin.status);

    let status = await api(base, '/api/ai/status');
    check('ตอนแรกยังไม่มีคีย์', status.status === 200 && status.json.configured === false);
    check('มีค่าโมเดลเริ่มต้นเป็น Flash รุ่นประหยัด', /flash/i.test(status.json.model || ''), status.json.model);

    // บันทึกคีย์ลง .env
    const saved = await api(base, '/api/ai/key', {
      method: 'POST',
      body: { apiKey: 'AIzaSyTEST-1234567890abcdef', model: 'gemini-2.5-flash-lite' },
    });
    check('บันทึกคีย์ลงไฟล์ .env ได้', saved.status === 200 && saved.json.configured === true);
    check('ไม่ส่งคีย์เต็มกลับมาให้หน้าเว็บ',
      JSON.stringify(saved.json).indexOf('1234567890abcdef') === -1, saved.json.keyHint);
    check('แสดงคีย์แบบปิดบังบางส่วน', /…/.test(saved.json.keyHint || ''), saved.json.keyHint);
    check('ไฟล์ .env ถูกสร้างจริง', fs.existsSync(ENV_PATH));
    if (fs.existsSync(ENV_PATH)) {
      const mode = fs.statSync(ENV_PATH).mode & 0o777;
      check('ไฟล์ .env ตั้งสิทธิ์ 600 (เจ้าของอ่านเท่านั้น)', mode === 0o600, '0' + mode.toString(8));
      check('ไฟล์ .env มีคีย์อยู่จริง', fs.readFileSync(ENV_PATH, 'utf8').includes('AIzaSyTEST'));
    }

    // ห้ามเสิร์ฟไฟล์ .env ผ่านเว็บ
    const envViaHttp = await fetch(base + '/.env');
    check('เปิด /.env ผ่านเว็บไม่ได้', envViaHttp.status === 403, 'ได้ ' + envViaHttp.status);

    // รายชื่อโมเดล
    const models = await api(base, '/api/ai/models');
    check('ดึงรายชื่อโมเดลได้', models.status === 200 && models.json.models.length === 2, JSON.stringify(models.json).slice(0, 80));
    check('กรองเฉพาะโมเดลที่ generateContent ได้',
      !JSON.stringify(models.json).includes('embedding'));

    // ทดสอบคีย์
    const test = await api(base, '/api/ai/test', { method: 'POST', body: {} });
    check('ปุ่มทดสอบคีย์ทำงาน', test.status === 200 && test.json.ok === true && /พร้อมใช้งาน/.test(test.json.reply || ''));

    // แก้ข้อความ
    const fix = await api(base, '/api/ai/fix', {
      method: 'POST',
      body: { spot: 'รอให้ฝˡายบัญชี', context: 'ข้อความทดสอบ รอให้ฝˡายบัญชีปิดรอบก่อน' },
    });
    check('ขอให้ AI แก้ข้อความแล้วได้ผลลัพธ์', fix.status === 200 && fix.json.text === 'รอให้ฝ่ายบัญชี', JSON.stringify(fix.json).slice(0, 120));
    check('รายงานจำนวนโทเคนที่ใช้', !!(fix.json.usage && fix.json.usage.totalTokens));

    // แก้หลายจุดในคำขอเดียว (Tier 4 แบบ batch)
    const batch = await api(base, '/api/ai/fix-batch', {
      method: 'POST',
      body: {
        items: [
          { id: 'a1', spot: 'รอให้ฝˡายบัญชี', context: 'ให้รอให้ฝˡายบัญชีปิดรอบก่อน' },
          { id: 'a2', spot: 'ข้อมูลทัˣงหมด', context: 'ข้อมูลทัˣงหมดจะถูกบันทึกไว้' },
          { id: 'a3', spot: 'บททีˠ 1', context: 'บททีˠ 1 ภาพรวมระบบ' },
        ],
      },
    });
    check('ส่งหลายจุดในคำขอเดียวได้', batch.status === 200 && batch.json.results.length === 3,
      JSON.stringify(batch.json).slice(0, 140));
    const byId = new Map((batch.json.results || []).map((r) => [r.id, r.text]));
    check('ผลลัพธ์จับคู่กับ id ที่ส่งไปถูกต้อง',
      byId.get('a1') === 'รอให้ฝ่ายบัญชี' && byId.get('a2') === 'ข้อมูลทั้งหมด' && byId.get('a3') === 'บทที่ 1',
      JSON.stringify([...byId]));
    check('รายงานจำนวนจุดที่ส่งไปในคำขอนั้น', batch.json.requested === 3);
    const emptyBatch = await api(base, '/api/ai/fix-batch', { method: 'POST', body: { items: [] } });
    check('ปฏิเสธคำขอ batch ที่ว่างเปล่า', emptyBatch.status === 400);
    const hugeBatch = await api(base, '/api/ai/fix-batch', {
      method: 'POST',
      body: { items: Array.from({ length: 61 }, (_, i) => ({ id: 'x' + i, spot: 'ทดˠสอบ', context: 'ทดˠสอบ' })) },
    });
    check('ปฏิเสธคำขอ batch ที่ใหญ่เกินไป', hugeBatch.status === 400);

    // ตรวจสอบว่าไม่รับ payload ที่ยาวเกินไป
    const tooLong = await api(base, '/api/ai/fix', {
      method: 'POST',
      body: { spot: 'ก'.repeat(500), context: 'x' },
    });
    check('ปฏิเสธข้อความที่ยาวเกินกำหนด', tooLong.status === 400, 'ได้ ' + tooLong.status);

    // คีย์ผิด -> ส่งข้อความผิดพลาดของ Google กลับมาให้ผู้ใช้เห็น
    await api(base, '/api/ai/key', { method: 'POST', body: { apiKey: 'BADKEY' } });
    const badKey = await api(base, '/api/ai/test', { method: 'POST', body: {} });
    check('คีย์ผิดแล้วแจ้งเหตุผลกลับมา', badKey.status === 400 && /API key not valid/i.test(badKey.json.error || ''), JSON.stringify(badKey.json));

    // ไม่มีคีย์ -> 428
    await api(base, '/api/ai/key', { method: 'POST', body: { apiKey: '' } });
    const noKey = await api(base, '/api/ai/fix', { method: 'POST', body: { spot: 'ทดˠสอบ', context: 'ทดˠสอบ' } });
    check('ยังไม่ตั้งคีย์แล้วเรียกใช้ จะบอกให้ไปตั้งค่าก่อน', noKey.status === 428, 'ได้ ' + noKey.status);
  } finally {
    child.kill('SIGTERM');
    await sleep(300);
    if (fs.existsSync(ENV_PATH)) fs.rmSync(ENV_PATH);
  }
}

/* ---------------- retry เมื่อโดน 429 ---------------- */
async function testRetry(label, cmd, args, port) {
  console.log('\n' + label);
  const mock = startProcess('node', [path.join(here, 'mock-gemini.mjs'), String(MOCK_PORT + 1)], {
    MOCK_FAIL_FIRST: '2',
  });
  const mockBase = 'http://127.0.0.1:' + (MOCK_PORT + 1);
  const child = startProcess(cmd, args, { GEMINI_API_BASE: mockBase, GEMINI_API_KEY: 'AIzaSyTEST-retry' });
  try {
    await waitForPort(mockBase + '/__stats');
    await waitForPort('http://127.0.0.1:' + port + '/');
    const started = Date.now();
    const fix = await api('http://127.0.0.1:' + port, '/api/ai/fix', {
      method: 'POST',
      body: { spot: 'ทัˣงหมด', context: 'ข้อมูลทัˣงหมดจะถูกบันทึก' },
    });
    const elapsed = Date.now() - started;
    check('โดน 429 สองครั้งแล้วยัง retry จนสำเร็จ', fix.status === 200 && fix.json.text === 'ทั้งหมด', JSON.stringify(fix.json).slice(0, 120));
    check('นับจำนวนครั้งที่เรียกได้ถูกต้อง (ครั้งที่ 3 สำเร็จ)', fix.json.attempts === 3, 'attempts=' + fix.json.attempts);
    check('มีการหน่วงเวลาก่อน retry จริง (backoff)', elapsed > 1000, elapsed + ' ms');
    const stats = await (await fetch(mockBase + '/__stats')).json();
    check('ฝั่ง mock บันทึกว่าเคยตอบ 429 ไปแล้ว 2 ครั้ง', stats.rateLimited === 2, JSON.stringify(stats));
  } finally {
    child.kill('SIGTERM');
    mock.kill('SIGTERM');
    await sleep(300);
    if (fs.existsSync(ENV_PATH)) fs.rmSync(ENV_PATH);
  }
}

/* ---------------- main ---------------- */
const backup = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH) : null;
const mock = startProcess('node', [path.join(here, 'mock-gemini.mjs'), String(MOCK_PORT)], {});
const mockBase = 'http://127.0.0.1:' + MOCK_PORT;

try {
  await waitForPort(mockBase + '/__stats');
  await testServer('server.js (Node)', 'node', ['server.js', '8781'], 8781, mockBase);
  await testServer('server.py (Python)', 'python3', ['server.py', '8782'], 8782, mockBase);
  await testRetry('retry/backoff เมื่อเจอ 429 — server.js', 'node', ['server.js', '8783'], 8783);
  await testRetry('retry/backoff เมื่อเจอ 429 — server.py', 'python3', ['server.py', '8784'], 8784);
} finally {
  mock.kill('SIGTERM');
  if (backup) fs.writeFileSync(ENV_PATH, backup);
}

console.log('\n' + '='.repeat(50));
console.log('ผ่าน ' + passed + ' ข้อ / ไม่ผ่าน ' + failed + ' ข้อ');
if (failed) {
  console.log('\nรายการที่ไม่ผ่าน:');
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
