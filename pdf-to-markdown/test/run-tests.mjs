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
import { scanIssues, summarizeIssues, validateSuggestion, hasDamage } from '../js/core/issues.js';
import {
  cleanupThaiText, collapseSpacedThaiRun, isSuspiciousSpace, normalizeThaiPua, THAI_PUA_MAP,
} from '../js/core/thai.js';
import { withTimeout } from '../js/core/convert.js';
import {
  findMissingGlyphRegions, effectiveLength, validateOcrResult, preservesOriginal, TOFU_RE,
} from '../js/core/anomaly.js';
import { issuesForTexts } from '../js/core/issues.js';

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

/* ---------------- รหัสฟอนต์ไทยใน Private Use Area ---------------- */
section('แปลงรหัส PUA ของฟอนต์ไทย (สาเหตุของ “กล่องสี่เหลี่ยม”)');
{
  const P = (code) => String.fromCharCode(code);
  const cases = [
    ['บนเส' + P(0xf70b) + 'นทาง', 'บนเส้นทาง'],
    ['นี่เป' + P(0xf712) + 'นการที่สวรรค' + P(0xf70e), 'นี่เป็นการที่สวรรค์'],
    ['เหมือนอย' + P(0xf70a) + 'างตอน', 'เหมือนอย่างตอน'],
    ['ฝ' + P(0xf703) + 'กยุทธ' + P(0xf70e), 'ฝึกยุทธ์'],
    ['โต' + P(0xf70c) + 'ะหิน กระเป' + P(0xf708) + 'า', 'โต๊ะหิน กระเป๋า'],
    ['ป' + P(0xf702) + 'ศาจ กับ ป' + P(0xf701) + 'ด', 'ปีศาจ กับ ปิด'],
    ['ฟ' + P(0xf706) + 'า และ ฝ' + P(0xf705) + 'าย', 'ฟ้า และ ฝ่าย'],
    ['คำพูดของวิญ' + P(0xf70f) + 'ูชน', 'คำพูดของวิญญูชน'],
    ['ประชันป' + P(0xf710) + 'ญญา', 'ประชันปัญญา'],
    ['ฝ' + P(0xf704) + 'นใจ', 'ฝืนใจ'],
  ];
  let ok = 0;
  for (const [input, want] of cases) {
    if (repairThai(input) === want) ok += 1;
    else console.log('      ผิด: ' + JSON.stringify(input) + ' -> ' + JSON.stringify(repairThai(input)) + ' (ควรได้ ' + want + ')');
  }
  check('แปลงรหัส PUA กลับเป็นอักขระไทยได้ถูกต้องทุกกรณี', ok === cases.length, ok + '/' + cases.length);
  check('ครอบคลุมรหัสตั้งแต่ U+F701 ถึง U+F717', Object.keys(THAI_PUA_MAP).length >= 20);
  check('ข้อความปกติไม่ถูกแตะ', repairThai('ข้อความนี้ถูกต้องอยู่แล้ว') === 'ข้อความนี้ถูกต้องอยู่แล้ว');
  check('ไม่มี PUA เหลือหลังแปลง',
    ![...repairThai(cases.map((c) => c[0]).join(' '))].some((ch) => ch.charCodeAt(0) >= 0xe000 && ch.charCodeAt(0) <= 0xf8ff));

  // วรรณยุกต์ที่ยังขาดสระบน ต้องถูกทำเครื่องหมายไว้ให้ Tier 3/4
  const need = normalizeThaiPua('อีกฝ' + P(0xf713) + 'งหนึ่ง');
  check('ทำเครื่องหมายจุดที่วรรณยุกต์มาแต่สระบนหาย', need.needVowel.length === 1 && need.text === 'อีกฝ่งหนึ่ง',
    JSON.stringify(need));
  check('นับจำนวนที่แปลงได้', normalizeThaiPua('บทที' + P(0xf70a) + ' เป' + P(0xf712) + 'น').replaced === 2);
}

section('sample-th-pua.pdf (ไฟล์แบบเดียวกับที่ผู้ใช้เจอปัญหา)');
{
  const { markdown, stats } = await convertFile(fixture('sample-th-pua.pdf'));
  const puaLeft = [...markdown].filter((ch) => ch.charCodeAt(0) >= 0xe000 && ch.charCodeAt(0) <= 0xf8ff).length;
  check('ไม่เหลือกล่องสี่เหลี่ยมในผลลัพธ์', puaLeft === 0, puaLeft + ' ตัว');
  check('รายงานจำนวนที่แปลงในสถิติ', stats.tiers.pua > 0, JSON.stringify(stats.tiers));
  check('ข้อความไทยถูกต้องทั้งประโยค',
    markdown.includes('บทที่ 351 วานรขาวลากดาบ คำพูดของวิญญูชน') &&
    markdown.includes('พวกเจ้าอาศัยอยู่ใต้ชายคาของคนอื่นก็จงก้มหน้ายอมรับ') &&
    markdown.includes('อาจารย์ฝึกยุทธ์นั่งอยู่ข้างโต๊ะหิน ถือกระเป๋าใบเล็ก'));
  check('ไม่เหลือจุดที่ต้องให้ AI แก้', scanIssues(markdown).length === 0,
    scanIssues(markdown).map((i) => i.text).join(' | '));

  const raw = await convertFile(fixture('sample-th-pua.pdf'), { repairThai: false, cleanThaiSpacing: false });
  const puaRaw = [...raw.markdown].filter((ch) => ch.charCodeAt(0) >= 0xe000 && ch.charCodeAt(0) <= 0xf8ff).length;
  check('ถ้าปิดตัวซ่อม จะเห็นกล่องสี่เหลี่ยมเหมือนที่ผู้ใช้เจอ', puaRaw > 20, puaRaw + ' ตัว');
  check('และตัวสแกนจะรายงานว่าเป็นรหัส Private Use Area',
    scanIssues(raw.markdown).some((i) => i.reasons.includes('private-use')));
}

/* ---------------- ทำความสะอาดช่องว่างที่เพี้ยน (ไม่ใช้ AI) ---------------- */
section('ทำความสะอาดข้อความไทยด้วยกฎ (เคสจริงจากผู้ใช้)');
{
  const clean = (t) => cleanupThaiText(t).text;
  check('“ท าไม” -> “ทำไม”', clean('ท าไม') === 'ทำไม', clean('ท าไม'));
  check('“แ ต ก ต่ า ง กั น ไ ป ม า ส ร้ า ง ค่ า ย ก ล” -> “แตกต่างกันไปมาสร้างค่ายกล”',
    clean('แ ต ก ต่ า ง กั น ไ ป ม า ส ร้ า ง ค่ า ย ก ล') === 'แตกต่างกันไปมาสร้างค่ายกล',
    clean('แ ต ก ต่ า ง กั น ไ ป ม า ส ร้ า ง ค่ า ย ก ล'));
  check('“ท่ าน” -> “ท่าน” (ไม่กลายเป็นสระอำ)', clean('ท่ าน') === 'ท่าน', clean('ท่ าน'));
  check('“เ ป็ น” -> “เป็น”', clean('เ ป็ น') === 'เป็น', clean('เ ป็ น'));
  check('“ทั น ที” -> “ทันที” (ช่องว่างหน้าสระบน)', clean('ทั น ที') === 'ทันที', clean('ทั น ที'));

  const keep = [
    'ทั้งหมดนี้ถูกต้องอยู่แล้ว ไม่ควรถูกแก้ไข',
    'ของใช้ต่าง ๆ ในคลังสินค้า มีทั้งของสดและของแห้ง',
    'ราคา 25 บาท ต่อ ชิ้น และมีส่วนลด 10 เปอร์เซ็นต์',
    'This is plain English text that must not change.',
    '| ประเภทสินค้า | รอบการนับ | ผู้รับผิดชอบ |',
    '# บทที่ 1 ภาพรวมระบบ',
  ];
  check('ข้อความที่ถูกต้องอยู่แล้วต้องไม่ถูกแตะ', keep.every((t) => clean(t) === t),
    keep.filter((t) => clean(t) !== t).join(' | '));
  check('ยุบเฉพาะเมื่อมีตัวอักษรเดี่ยวติดกันตั้งแต่ 3 ตัว',
    collapseSpacedThaiRun('ก ข').collapsed === 0 && collapseSpacedThaiRun('ก ข ค').collapsed === 1);
  check('รู้จักช่องว่างที่น่าสงสัย', isSuspiciousSpace('ท าไม', 1) && !isSuspiciousSpace('ของ ดี', 3));
}

section('ทำความสะอาดในกระบวนการแปลงจริง (sample-th-spaced.pdf)');
{
  const { markdown, stats } = await convertFile(fixture('sample-th-spaced.pdf'));
  check('เคส “ท าไม” หายไปหลังแปลง', markdown.includes('ทำไม') && !markdown.includes('ท าไม'));
  check('เคสตัวอักษรถูกเว้นวรรคทีละตัวถูกยุบแล้ว',
    markdown.includes('แตกต่างกันไปมาสร้างค่ายกล') && !markdown.includes('แ ต ก'));
  check('เคส “ท่ าน” ถูกแก้เป็น “ท่าน”', markdown.includes('ท่านจะเห็น'));
  check('รายงานสถิติการทำความสะอาดกลับมาด้วย', !!(stats.cleanup && stats.cleanup.total > 0),
    JSON.stringify(stats.cleanup));
  check('ประโยคที่ถูกต้องอยู่แล้วไม่ถูกทำลาย', markdown.includes('ไม่ควรถูกแก้ไขโดยไม่จำเป็น') && markdown.includes('ต่าง ๆ'));
  check('ไม่เหลือจุดที่ต้องให้ AI แก้เลย', scanIssues(markdown).length === 0,
    scanIssues(markdown).map((i) => i.text).join(' | '));

  const raw = await convertFile(fixture('sample-th-spaced.pdf'), { cleanThaiSpacing: false });
  check('ถ้าปิดการทำความสะอาด ปัญหาจะยังอยู่ (พิสูจน์ว่ากฎนี้ทำงานจริง)', raw.markdown.includes('ท าไม'));
  check('และตัวสแกนจะจับได้ว่าเป็นจุดปัญหา', scanIssues(raw.markdown).length > 0);
}

section('ขอบเขตของจุดปัญหาต้องครอบคลุมทั้งคำ');
{
  const text = 'วันนี้ท าไมถึงมาสาย';
  const issues = scanIssues(text);
  check('จับช่วงได้ไม่ใช่แค่ตัวอักษรเดียว', issues.length === 1 && issues[0].length > 4,
    JSON.stringify(issues.map((i) => i.text)));
  check('ช่วงครอบคลุมทั้งคำที่ถูกช่องว่างหั่น', issues[0] && issues[0].text.includes('ท าไม'),
    issues[0] && issues[0].text);
  check('แทนที่ทั้งช่วงแล้วได้ประโยคที่ถูกต้อง',
    text.slice(0, issues[0].index) + 'วันนี้ทำไมถึงมาสาย'.slice(issues[0].index) === 'วันนี้ทำไมถึงมาสาย');

  const spaced = scanIssues('เขา แ ต ก ต่ า ง กั น มาก');
  check('ช่วงของตัวอักษรที่ถูกเว้นวรรครวมทั้งกลุ่ม',
    spaced.length === 1 && spaced[0].text === 'แ ต ก ต่ า ง กั น', JSON.stringify(spaced.map((i) => i.text)));
}

/* ---------------- ตัวสแกนจุดที่ font encoding เพี้ยน ---------------- */
section('ตัวสแกนจุดข้อความเพี้ยน (ใช้กับฟีเจอร์แก้ด้วย AI)');
{
  const broken = await convertFile(fixture('sample-th-broken.pdf'));
  const issues = scanIssues(broken.markdown);
  const sum = summarizeIssues(issues);
  check('เจอจุดที่เพี้ยนในไฟล์ที่ ToUnicode เสีย', issues.length > 10, issues.length + ' จุด');
  check('ทุกจุดมีย่อหน้าเป็นบริบทติดมาด้วย', issues.every((i) => i.context && i.context.length > i.text.length));
  check('ช่วงข้อความที่ส่งให้ AI ไม่ยาวเกินกำหนด', issues.every((i) => i.length <= 60),
    Math.max(...issues.map((i) => i.length)) + ' ตัวอักษร');
  check('ระบุตำแหน่งในข้อความได้ถูกต้อง',
    issues.every((i) => broken.markdown.slice(i.index, i.index + i.length) === i.text));
  check('บอกเหตุผลของแต่ละจุด', issues.every((i) => i.reasons.length > 0));
  check('สรุปจำนวนครั้งที่ต้องเรียก AI ได้', sum.unique > 0 && sum.unique <= sum.total);

  const clean = await convertFile(fixture('sample-th.pdf'));
  check('ไฟล์ไทยที่ปกติต้องไม่ถูกแจ้งเตือน', scanIssues(clean.markdown).length === 0,
    scanIssues(clean.markdown).map((i) => i.text).join(' | '));
  const en = await convertFile(fixture('sample-en.pdf'));
  check('เอกสารภาษาอังกฤษล้วนต้องไม่ถูกแจ้งเตือน', scanIssues(en.markdown).length === 0);
}

section('การตรวจคำตอบจาก AI ก่อนนำไปใช้');
{
  check('รับคำตอบที่แก้ถูกต้อง', validateSuggestion('ฝˡายบัญชี', 'ฝ่ายบัญชี').ok);
  check('ตัดเครื่องหมายคำพูดที่โมเดลใส่มาให้', validateSuggestion('ฝˡาย', '"ฝ่าย"').text === 'ฝ่าย');
  check('ปฏิเสธคำตอบหลายบรรทัด', !validateSuggestion('ฝˡาย', 'ฝ่าย\nอธิบายเพิ่ม').ok);
  check('ปฏิเสธคำตอบที่ยาวผิดปกติ', !validateSuggestion('ฝˡาย', 'ฝ่ายบัญชีของบริษัทแห่งนี้ทำงานหนักมากจริง ๆ').ok);
  check('ปฏิเสธคำตอบที่ไม่เปลี่ยนอะไรเลย', !validateSuggestion('ฝˡาย', 'ฝˡาย').ok);
  check('ปฏิเสธคำตอบที่ยังมีอักขระเพี้ยน', !validateSuggestion('ฝˡายบัญชี', 'ฝˡายบัญชี!').ok);
  check('ปฏิเสธคำตอบที่ไม่มีภาษาไทย', !validateSuggestion('ฝˡาย', 'department').ok);
  check('รู้ว่าข้อความไหนยังเพี้ยนอยู่', hasDamage('ทัˣงหมด') && !hasDamage('ทั้งหมด'));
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

/* ---------------- Tier 2: ตรวจตัวอักษรตกหล่นจากความกว้าง ---------------- */
section('Tier 2 — ตรวจจับตัวอักษรที่วาดอยู่แต่สกัดไม่ได้');
{
  const line = (text, x0, x1, segs) => ({
    text, x0, x1, y: 100, size: 16,
    segments: segs || [{ text, x0, x1, size: 16, fontName: 'f1', gaps: [] }],
    chars: text.length,
  });
  // หน้าปกติ: ความกว้างสอดคล้องกับจำนวนตัวอักษร
  const normalPage = {
    pageNumber: 1, width: 595, height: 842,
    lines: [line('ราคาสินค้ารวมทั้งหมด', 50, 194), line('ยอดคงเหลือของสินค้า', 50, 194), line('ตรวจนับทุกสัปดาห์', 50, 158)],
  };
  check('หน้าที่ปกติต้องไม่ถูกแจ้งเตือน', findMissingGlyphRegions(normalPage).length === 0);

  // มีช่องว่างระหว่าง glyph กว้างผิดปกติ = ตัวอักษรหายไป
  const gapPage = {
    pageNumber: 2, width: 595, height: 842,
    lines: [
      line('ราคาสินค้ารวมทั้งหมด', 50, 194),
      line('ยอดคงเหลือของสินค้า', 50, 194),
      {
        text: 'ตรวจนับ ทุกสัปดาห์', x0: 50, x1: 210, y: 140, size: 16, chars: 18,
        segments: [{
          text: 'ตรวจนับ ทุกสัปดาห์', x0: 50, x1: 210, size: 16, fontName: 'f1',
          gaps: [{ at: 8, width: 26, x0: 118, x1: 144 }],
        }],
      },
    ],
  };
  const gapFound = findMissingGlyphRegions(gapPage);
  check('จับช่องว่างที่กว้างผิดปกติได้', gapFound.length === 1 && gapFound[0].reasons.includes('gap'),
    JSON.stringify(gapFound.map((f) => f.reasons)));
  check('บอกกรอบสำหรับ crop ไป OCR ได้', !!(gapFound[0] && gapFound[0].rect.width > 0 && gapFound[0].rect.height > 0),
    JSON.stringify(gapFound[0] && gapFound[0].rect));
  check('ประเมินจำนวนตัวอักษรที่หายไปได้', (gapFound[0] || {}).estimatedMissing >= 1);
  check('ปรับความไวให้ต่ำลงมาก ๆ แล้วเลิกแจ้งเตือน (ปุ่มปรับความไวใช้งานได้จริง)',
    findMissingGlyphRegions(gapPage, { widthTolerance: 4 }).length === 0,
    JSON.stringify(findMissingGlyphRegions(gapPage, { widthTolerance: 4 }).map((f) => f.reasons)));
  check('ปิด Tier 2 (ตรวจความกว้าง) ได้', findMissingGlyphRegions(gapPage, { detectWidth: false }).length === 0);

  // มี □
  const tofuPage = {
    pageNumber: 3, width: 595, height: 842,
    lines: [line('ราคาสินค้ารวมทั้งหมด', 50, 194), line('ตรวจนับ□ินค้าทุกสัปดาห์', 50, 210), line('ยอดคงเหลือของสินค้า', 50, 194)],
  };
  const tofuFound = findMissingGlyphRegions(tofuPage);
  check('จับอักขระ □ ได้', tofuFound.length === 1 && tofuFound[0].reasons.includes('tofu'));
  check('ปิดการตรวจ □ ได้', findMissingGlyphRegions(tofuPage, { detectTofu: false }).length === 0);
  check('นับความยาวโดยไม่นับสระ/วรรณยุกต์', effectiveLength('ทั้งหมด') === 5, String(effectiveLength('ทั้งหมด')));
}

section('Tier 3 — ตรวจผล OCR ก่อนนำมาใช้');
{
  check('รับผลที่เติมตัวอักษรที่หายไป', validateOcrResult('The p nter is ready', 'The printer is ready', 92).ok);
  check('ไม่รับเมื่อความมั่นใจต่ำกว่าเกณฑ์', !validateOcrResult('The p nter', 'The printer', 55).ok);
  check('ปรับเกณฑ์ความมั่นใจได้', validateOcrResult('The p nter', 'The printer', 55, { minConfidence: 50 }).ok);
  check('ไม่รับเมื่อ OCR ทำให้ตัวอักษรเดิมหายไป',
    !validateOcrResult('ยอดคงเหลือของสินค้านี้', 'ยอดคงเหลือของสินคานี', 95).ok);
  check('ไม่รับเมื่อผลเหมือนเดิมทุกประการ', !validateOcrResult('ปกติดี', 'ปกติดี', 99).ok);
  check('ไม่รับเมื่อผล OCR ยังมี □', !validateOcrResult('ตรวจ□นับ', 'ตรวจ□นับสินค้า', 99).ok);
  check('ตรวจว่าตัวอักษรเดิมยังอยู่ครบ',
    preservesOriginal('ตรวจนับ□ินค้าทุก□ัปดาห์', 'ตรวจนับสินค้าทุกสัปดาห์') &&
    !preservesOriginal('ตรวจนับสินค้า', 'ตรวจนบสินค้า'));
  check('รู้จักอักขระที่อ่านไม่ออก', TOFU_RE.test('ก□ข') && !TOFU_RE.test('กขค'));
}

section('การส่งต่อจาก Tier 3 ไป Tier 4');
{
  const text = 'ย่อหน้าแรกปกติดี\n\nยอดคงเหลือของสินค้าุ่มนี้ยังไม่ครบ\n\nย่อหน้าท้าย';
  const handed = issuesForTexts(text, [{ from: 'ยอดคงเหลือของสินค้าุ่มนี้ยังไม่ครบ', reason: 'ocr-uncertain' }]);
  check('สร้างจุดให้ AI จากช่วงที่ OCR ไม่ผ่านได้', handed.length === 1);
  check('ระบุตำแหน่งในข้อความถูกต้อง',
    handed[0] && text.slice(handed[0].index, handed[0].index + handed[0].length) === handed[0].text);
  check('แนบย่อหน้าเป็นบริบทมาด้วย', handed[0] && handed[0].context.includes('ยอดคงเหลือ'));
  check('ไม่ซ้ำกับจุดที่ตัวสแกนเจออยู่แล้ว',
    issuesForTexts(text, [{ from: 'ยอดคงเหลือของสินค้าุ่มนี้ยังไม่ครบ' }],
      { existing: [{ index: text.indexOf('ยอดคง'), length: 10 }] }).length === 0);
}

section('sample-th-dropped.pdf (ตัวอักษรตกหล่น + □) ผ่านทั้งกระบวนการ');
{
  const { markdown, stats } = await convertFile(fixture('sample-th-dropped.pdf'));
  check('Tier 2 พบจุดที่ต้องตรวจซ้ำ', stats.tiers.ocrCandidates >= 2, JSON.stringify(stats.tiers));
  check('ยังไม่มี OCR ในฝั่ง Node จึงไม่มีการแก้ (ต้องรันในเบราว์เซอร์)', stats.tiers.ocrApplied === 0);
  check('ข้อความที่เสียหายยังอยู่ให้ตรวจสอบได้', markdown.includes('The p nter') || markdown.includes('□'));
  const clean = await convertFile(fixture('sample-th.pdf'));
  check('ไฟล์ปกติไม่ถูกตั้งข้อสงสัย', clean.stats.tiers.ocrCandidates === 0, JSON.stringify(clean.stats.tiers));
}

/* ---------------- กันหน้าที่ค้าง + ประสิทธิภาพ ---------------- */
section('กันหน้าที่ค้าง (timeout ต่อหน้า)');
{
  const fast = await withTimeout(Promise.resolve('ok'), 1000, 'งานเร็ว');
  check('งานที่เสร็จทันเวลาได้ผลลัพธ์ปกติ', fast === 'ok');

  let timedOut = null;
  try {
    await withTimeout(new Promise((r) => setTimeout(r, 500)), 30, 'งานช้า');
  } catch (err) {
    timedOut = err;
  }
  check('งานที่ช้าเกินกำหนดถูกตัดทิ้งพร้อมชื่อ error ที่ระบุได้', timedOut && timedOut.name === 'PageTimeoutError',
    timedOut && timedOut.name);

  const tiny = await convertFile(fixture('sample-en.pdf'), { pageTimeoutMs: 1 });
  check('ตั้ง timeout สั้นมากแล้วยังแปลงจบ ไม่โยน error ทิ้งทั้งไฟล์', typeof tiny.markdown === 'string');
  check('รายงานจำนวนหน้าที่ข้ามไว้ในสถิติ', typeof tiny.stats.skippedPages === 'number');
}

section('กัน regex ระเบิด (catastrophic backtracking)');
{
  const bomb1 = 'ก '.repeat(40000);
  const t1 = Date.now();
  const cleaned = cleanupThaiText(bomb1);
  const ms1 = Date.now() - t1;
  check('ยุบตัวอักษรที่ถูกเว้นวรรค 40,000 ตัวได้เร็ว', ms1 < 2000, ms1 + ' ms');
  check('ผลลัพธ์ถูกยุบจริง (ช่องว่างระหว่างตัวอักษรหายไป)',
    cleaned.text.length <= bomb1.length * 0.55 && !cleaned.text.includes('ก ก'),
    cleaned.text.length + ' จาก ' + bomb1.length);

  const bomb2 = ('ฝˡายบัญชี ทัˣงหมด '.repeat(5000));
  const t2 = Date.now();
  const found = scanIssues(bomb2);
  const ms2 = Date.now() - t2;
  check('สแกนข้อความเสียหาย 10,000 จุดได้เร็ว', ms2 < 5000, ms2 + ' ms, ' + found.length + ' จุด');

  const bomb3 = ('เ' + 'า'.repeat(5000) + ' ').repeat(50);
  const t3 = Date.now();
  cleanupThaiText(bomb3);
  scanIssues(bomb3);
  check('ข้อความรูปแบบผิดปกติสุดขั้วก็ไม่ค้าง', Date.now() - t3 < 3000, (Date.now() - t3) + ' ms');
}

const huge = fixture('sample-huge.pdf');
if (fs.existsSync(huge)) {
  section('sample-huge.pdf (4,000 หน้า — ทดสอบว่าไม่ค้าง)');
  const t0 = Date.now();
  const { markdown, stats } = await convertFile(huge);
  const secs = (Date.now() - t0) / 1000;
  check('แปลงจบครบ 4,000 หน้า', stats.pages === 4000 && stats.processedPages === 4000,
    stats.processedPages + '/' + stats.pages);
  check('ไม่มีหน้าไหนถูกข้าม', stats.skippedPages === 0, stats.skippedPages + ' หน้า');
  check('ใช้เวลาไม่เกิน 90 วินาที', secs < 90, secs.toFixed(1) + ' วินาที');
  check('มีข้อมูลเวลาแต่ละขั้นตอนใน log', !!(stats.timings && stats.timings.slowestPage),
    JSON.stringify(stats.timings));
  check('ทำความสะอาดข้อความไทยในไฟล์ใหญ่ได้', stats.cleanup.collapsedRuns > 0, JSON.stringify(stats.cleanup));
  const t1 = Date.now();
  scanIssues(markdown);
  check('สแกนหาจุดปัญหาบนเอกสาร ' + (markdown.length / 1e6).toFixed(1) + ' MB เร็วพอ', Date.now() - t1 < 10000,
    (Date.now() - t1) + ' ms');
} else {
  console.log('\n(ข้าม sample-huge.pdf — สร้างได้ด้วย node test/make-fixtures.js --huge)');
}

console.log('\n' + '='.repeat(50));
console.log('ผ่าน ' + passed + ' ข้อ / ไม่ผ่าน ' + failed + ' ข้อ');
if (failed) {
  console.log('\nรายการที่ไม่ผ่าน:');
  for (const f of failures) console.log('  - ' + f);
  process.exit(1);
}
