#!/usr/bin/env node
/**
 * fix-markdown.mjs — ซ่อมไฟล์ .md ที่แปลงไว้ก่อนหน้านี้ (ไม่ต้องแปลง PDF ใหม่)
 *
 *   node tools/fix-markdown.mjs ไฟล์เดิม.md [ไฟล์ใหม่.md]
 *
 * ใช้ตัวซ่อมชุดเดียวกับในแอป:
 *   • แปลงรหัส Private Use Area ของฟอนต์ไทย (สาเหตุของ "กล่องสี่เหลี่ยม") กลับเป็นอักขระมาตรฐาน
 *   • ซ่อมรูปสระ/วรรณยุกต์ (ํา -> ำ, เเ -> แ, สลับลำดับวรรณยุกต์)
 *   • ลบช่องว่างที่แทรกกลางคำ และยุบตัวอักษรที่ถูกเว้นวรรคทีละตัว
 *
 * ถ้าไม่ระบุไฟล์ปลายทาง จะเขียนเป็น <ชื่อเดิม>.fixed.md
 */
import fs from 'node:fs';
import path from 'node:path';
import { cleanupThaiText } from '../js/core/thai.js';

const [input, output] = process.argv.slice(2);
if (!input) {
  console.error('ใช้: node tools/fix-markdown.mjs <ไฟล์.md> [ไฟล์ปลายทาง.md]');
  process.exit(1);
}
const dest = output || input.replace(/\.md$/i, '') + '.fixed.md';

const text = fs.readFileSync(input, 'utf8');
const countPua = (s) => {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xe000 && c <= 0xf8ff) n += 1;
  }
  return n;
};

const before = countPua(text);
const started = Date.now();
const result = cleanupThaiText(text);
const after = countPua(result.text);
fs.writeFileSync(dest, result.text, 'utf8');

const th = (n) => n.toLocaleString('th-TH');
console.log('ไฟล์ต้นทาง : ' + path.basename(input) + ' (' + th(text.length) + ' ตัวอักษร)');
console.log('กล่องสี่เหลี่ยม (PUA): ' + th(before) + ' -> ' + th(after));
console.log('ซ่อมรูปสระ/วรรณยุกต์ : ' + th(result.stats.shape) + ' บรรทัด');
console.log('ลบช่องว่างกลางคำ    : ' + th(result.stats.markSpace + result.stats.trailingVowel + result.stats.leadingVowel) + ' จุด');
console.log('ยุบตัวอักษรที่เว้นวรรค : ' + th(result.stats.collapsedRuns) + ' ช่วง');
console.log('เขียนผลลัพธ์ที่   : ' + dest + ' (' + ((Date.now() - started) / 1000).toFixed(1) + ' วินาที)');
