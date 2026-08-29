/**
 * run-tests.mjs — ชุดทดสอบเอนจินแปลง (รันด้วย Node ไม่ต้องใช้เบราว์เซอร์)
 *
 *   npm test
 *
 * ทดสอบกับไฟล์ตัวอย่างใน test/fixtures/ ว่าแปลงออกมาแล้วโครงสร้างถูกต้อง
 * และไม่มีขยะจาก header/footer ปนมา
 */
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { convertFile } from './convert-file.mjs';
import { repairThai } from '../js/core/thai.js';
import { looksLikePageNumber, normalizeForCompare } from '../js/core/headerfooter.js';
import { matchListItem, joinWrapped } from '../js/core/markdown.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => path.join(here, 'fixtures', name);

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

function section(title) {
  console.log('\n' + title);
}

/* ---------------- ทดสอบฟังก์ชันย่อย ---------------- */
section('ฟังก์ชันพื้นฐาน');
check('ซ่อมสระอำที่ถูกแยก (นิคหิต + สระอา)', repairThai('จํานวน') === 'จำนวน');
check('ซ่อมสระอำที่ซ้ำสระอา', repairThai('จำานวน') === 'จำนวน');
check('ซ่อมสระเอสองตัวเป็นสระแอ', repairThai('เเละ') === 'และ');
check('สลับวรรณยุกต์กับสระบนให้ถูกลำดับ', repairThai('ท้ัง') === 'ทั้ง');
check('ไม่แตะข้อความอังกฤษ', repairThai('plain english text') === 'plain english text');
check('รู้จักเลขหน้าแบบไทย', looksLikePageNumber('หน้า 3 / 20'));
check('รู้จักเลขหน้าแบบอังกฤษ', looksLikePageNumber('Page 4 of 30'));
check('ไม่เข้าใจผิดว่าหัวข้อคือเลขหน้า', !looksLikePageNumber('บทที่ 1 ภาพรวม'));
check('แทนตัวเลขด้วย # ตอนเทียบข้อความ', normalizeForCompare('Page 12 of 40') === 'page # of #');
check('ตรวจ bullet list', matchListItem('•  ข้อความ').ordered === false);
check('ตรวจ numbered list', matchListItem('2. ข้อสอง').ordered === true);
check('ไม่ตัดสินว่าประโยคธรรมดาเป็นลิสต์', matchListItem('ราคา 2 บาท') === null);
check('ต่อคำอังกฤษที่ถูกตัดด้วยยัติภังค์', joinWrapped('hyphen-', 'ated') === 'hyphenated');
check('ต่อบรรทัดภาษาไทยโดยไม่แทรกช่องว่าง', joinWrapped('ทดสอบการตัด', 'บรรทัด') === 'ทดสอบการตัดบรรทัด');
check('ต่อบรรทัดภาษาอังกฤษด้วยช่องว่าง', joinWrapped('first line', 'second line') === 'first line second line');

/* ---------------- เอกสารภาษาอังกฤษ ---------------- */
section('sample-en.pdf (ภาษาอังกฤษ 4 หน้า)');
{
  const { markdown, stats, warnings } = await convertFile(fixture('sample-en.pdf'));
  check('อ่านครบ 4 หน้า', stats.pages === 4, 'ได้ ' + stats.pages);
  check('หัวข้อระดับ 1 ถูกต้อง', markdown.includes('# Chapter 1: Getting Started'));
  check('หัวข้อระดับ 2 ถูกต้อง', markdown.includes('## 1.1 Installing the toolchain'));
  check('หัวข้อระดับ 3 ถูกต้อง', markdown.includes('### 1.2 First run'));
  check('ตัด header ที่ซ้ำทุกหน้าออก', !markdown.includes('Acme Handbook'));
  check('ตัด footer/เลขหน้าออก', !/Page \d of 4/.test(markdown) && !markdown.includes('Acme Corporation'));
  check('แปลง bullet list', markdown.includes('- Verify the SHA-256 checksum before extracting anything.'));
  check('แปลง numbered list', markdown.includes('2. Run acme doctor and read the diagnostics report carefully.'));
  check('แปลงตารางเป็น markdown table', markdown.includes('| Environment | Replicas | Retention |'));
  check('แถวในตารางครบ', markdown.includes('| Production | 12 | 400 days |'));
  check('รวมย่อหน้าที่ถูกตัดบรรทัด', markdown.includes('It is written for engineers who have already completed the onboarding checklist'));
  check('ไม่มีบรรทัดสั้นแตกกระจาย', markdown.split('\n').filter((l) => l.trim() && l.length < 25 && !l.startsWith('#') && !l.startsWith('|')).length <= 2);
  check('ไม่มีคำเตือนเรื่องไฟล์สแกน', !warnings.some((w) => w.type === 'scanned-doc'));
}

/* ---------------- เอกสารภาษาไทย ---------------- */
section('sample-th.pdf (ภาษาไทย 3 หน้า)');
{
  const { markdown, stats } = await convertFile(fixture('sample-th.pdf'));
  check('อ่านครบ 3 หน้า', stats.pages === 3);
  check('หัวข้อภาษาไทยระดับ 1', markdown.includes('# บทที่ 1 ภาพรวมระบบ'));
  check('หัวข้อภาษาไทยระดับ 2', markdown.includes('## 1.1 ส่วนประกอบหลัก'));
  check('หัวข้อภาษาไทยระดับ 3', markdown.includes('### 1.1.1 สิทธิ์การใช้งาน'));
  check('ตัด header ภาษาไทยที่ซ้ำทุกหน้า', !markdown.includes('ฉบับร่างภายใน'));
  check('ตัด footer/เลขหน้าภาษาไทย', !markdown.includes('หน้า 1 / 3') && !markdown.includes('สงวนลิขสิทธิ์'));
  check('ซ่อมสระอำในผลลัพธ์จริง', markdown.includes('จำนวน') && !markdown.includes('จํา'));
  check('bullet list ภาษาไทย', markdown.includes('- หน้าจอรับสินค้า ใช้สำหรับบันทึกของที่เข้าคลังในแต่ละวัน'));
  check('numbered list ภาษาไทย', markdown.includes('1. พิมพ์รายการสินค้าทั้งหมดในชั้นวางออกมาก่อน'));
  check('ตารางภาษาไทย', markdown.includes('| ประเภทสินค้า | รอบการนับ | ผู้รับผิดชอบ |'));
  check('ต่อย่อหน้าไทยโดยไม่แทรกช่องว่างกลางคำ', markdown.includes('ระบบคลังสินค้าถูกออกแบบมาเพื่อให้พนักงานหน้าคลัง'));
  check('ไม่มีช่องว่างหน้าสระ/วรรณยุกต์', !/[฀-๿][ \t]+[ัิีึื็่้๊๋์ํุู]/.test(markdown));
}

/* ---------------- ไฟล์สแกน ---------------- */
section('sample-scanned.pdf (หน้าสแกน ไม่มี text layer)');
{
  const { markdown, stats, warnings } = await convertFile(fixture('sample-scanned.pdf'));
  check('สกัดข้อความได้แทบไม่มี', stats.chars < 40, stats.chars + ' ตัวอักษร');
  check('เตือนว่าหน้านี้อาจเป็นภาพสแกน', warnings.some((w) => w.type === 'low-text'));
  check('เตือนระดับเอกสารว่าน่าจะเป็นไฟล์สแกน', warnings.some((w) => w.type === 'scanned-doc'));
  check('ผลลัพธ์ว่าง ไม่มีขยะ', markdown.trim().length === 0);
}

/* ---------------- ไฟล์เสีย ---------------- */
section('sample-broken.pdf (ไฟล์เสีย)');
{
  let error = null;
  try {
    await convertFile(fixture('sample-broken.pdf'));
  } catch (err) {
    error = err;
  }
  check('ไฟล์เสียต้องโยน error ออกมาให้จัดการได้', !!error, error ? error.name : 'ไม่มี error');
  const after = await convertFile(fixture('sample-en.pdf'));
  check('ไฟล์ถัดไปยังแปลงได้ตามปกติ', after.stats.pages === 4);
}

/* ---------------- ปิดการลบ header/footer ---------------- */
section('ตัวเลือกปิด/เปิดการลบ header-footer');
{
  const { markdown } = await convertFile(fixture('sample-en.pdf'), {
    removeHeaderFooter: false,
    removePageNumbers: false,
  });
  check('เมื่อปิดตัวเลือก header จะยังอยู่', markdown.includes('Acme Handbook'));
}
{
  const { markdown } = await convertFile(fixture('sample-en.pdf'), { detectTables: false });
  check('เมื่อปิดการเดาตาราง จะไม่มีตาราง markdown', !markdown.includes('| Environment |'));
}
{
  const { markdown } = await convertFile(fixture('sample-en.pdf'), { pageMarkers: true });
  check('ใส่คอมเมนต์เลขหน้าได้', markdown.includes('<!-- หน้า 2 -->'));
}

/* ---------------- เอกสารขนาดใหญ่ (ถ้ามี) ---------------- */
const large = fixture('sample-large.pdf');
if (fs.existsSync(large)) {
  section('sample-large.pdf (200 หน้า)');
  const t0 = Date.now();
  const { markdown, stats } = await convertFile(large);
  const secs = (Date.now() - t0) / 1000;
  check('อ่านครบ 200 หน้า', stats.pages === 200);
  check('ตัด header/footer ออกครบทุกหน้า', !markdown.includes('Performance Test') && !/Page \d+ of 200/.test(markdown));
  check('ไม่เผลอตัดหัวข้อที่ขึ้นต้นทุกหน้า', stats.headingCount === 200, 'ได้ ' + stats.headingCount);
  check('ใช้เวลาไม่เกิน 30 วินาที', secs < 30, secs.toFixed(1) + ' วินาที');
} else {
  console.log('\n(ข้าม sample-large.pdf — สร้างได้ด้วย node test/make-fixtures.js --large)');
}

console.log('\n' + '='.repeat(50));
console.log('ผ่าน ' + passed + ' ข้อ / ไม่ผ่าน ' + failed + ' ข้อ');
if (failed) {
  console.log('\nรายการที่ไม่ผ่าน:');
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
