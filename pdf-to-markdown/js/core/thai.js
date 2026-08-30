/**
 * thai.js — ซ่อมข้อความภาษาไทยที่สกัดออกมาจาก PDF แล้วผิดรูป (ใช้กฎล้วน ๆ ไม่พึ่ง AI)
 *
 * ปัญหาที่พบบ่อยจริงในไฟล์ PDF ภาษาไทย (จาก Word / InDesign / LaTeX):
 *   • สระอำ ถูกแยกเป็น นิคหิต + สระอา   ("จํานวน" แทน "จำนวน")
 *   • สระอำ ตามด้วยสระอา ซ้ำ            ("จำานวน" แทน "จำนวน")
 *   • สระแอ ถูกเขียนเป็นสระเอสองตัว      ("เเละ" แทน "และ")
 *   • ลำดับวรรณยุกต์กับสระบนสลับกัน      ("ท้ัง" แทน "ทั้ง")
 *   • มีช่องว่างแทรกกลางคำ               ("ท าไม" แทน "ทำไม", "ท่ าน" แทน "ท่าน")
 *   • ตัวอักษรถูกเว้นวรรคทีละตัว          ("แ ต ก ต่ า ง" แทน "แตกต่าง")
 *
 * สองข้อหลังเกิดจาก heuristic เดาช่องว่างของตัวสกัดข้อความ (ระยะห่าง glyph ผิดเพี้ยนในบางฟอนต์)
 * ไม่ใช่ปัญหาทางภาษา AI จึงมักตอบข้อความเดิมกลับมา — ต้องแก้ด้วยกฎตั้งแต่ต้นทาง
 */

const UPPER_VOWEL = 'ัิีึื็ํ';
const TONE = '่้๊๋์';
/** สระบน สระล่าง วรรณยุกต์ และเครื่องหมายที่ต้องเกาะพยัญชนะเสมอ */
export const THAI_MARKS = UPPER_VOWEL + TONE + 'ฺุู๎';
/** สระที่ไม่มีทางขึ้นต้นคำ (ต้องตามหลังพยัญชนะเสมอ) */
const TRAILING_VOWELS = 'ะาำๅ';
/** สระหน้า — ไม่มีทางอยู่ท้ายคำ ต้องมีพยัญชนะตามหลังเสมอ */
const LEADING_VOWELS = 'เแโใไ';

const THAI_RE = /[฀-๿]/;
const MARK_RE = new RegExp('[' + THAI_MARKS + ']');
const CONSONANT_RE = /[ก-ฮ]/;

/** กฎซ่อมรูปสระ/วรรณยุกต์ (ไม่ยุ่งกับช่องว่าง) */
const SHAPE_RULES = [
  // อักขระที่มองไม่เห็น
  [/[​‌‍﻿­]/g, ''],
  [/ /g, ' '],
  // นิคหิต + สระอา -> สระอำ
  [/ํา/g, 'ำ'],
  // สระอำ + สระอา (ตัวซ้ำจากการแตก glyph) -> สระอำ
  [/ำา/g, 'ำ'],
  // นิคหิต + วรรณยุกต์ + สระอา -> วรรณยุกต์ + สระอำ  (เช่น "กํ่า")
  [new RegExp('ํ([' + TONE + '])า', 'g'), '$1ำ'],
  // สระเอ ซ้ำสองตัว -> สระแอ
  [/เเ/g, 'แ'],
  // วรรณยุกต์มาก่อนสระบน -> สลับให้ถูกลำดับ
  [new RegExp('([' + TONE + '])([' + UPPER_VOWEL + '])', 'g'), '$2$1'],
  // สระ/วรรณยุกต์ซ้ำติดกัน
  [new RegExp('([' + THAI_MARKS + '])\\1+', 'g'), '$1'],
];

/** กฎลบช่องว่างที่แทรกผิดที่ (ทำงานทีละบรรทัด ไม่ข้ามขึ้นบรรทัดใหม่) */
const SPACING_RULES = [
  // พยัญชนะ + ช่องว่าง + สระ/วรรณยุกต์ที่ต้องเกาะกัน  ("ทั น" -> "ทัน", "จ ํา" -> "จํา")
  ['markSpace', new RegExp('([฀-๿])[ \t]+([' + THAI_MARKS + '])', 'g'), '$1$2'],
  // พยัญชนะเปล่า + ช่องว่าง + สระอา -> สระอำ  ("ท าไม" -> "ทำไม")
  ['saraAm', new RegExp('([ก-ฮ])[ \t]+า(?![' + THAI_MARKS + '])', 'g'), '$1ำ'],
  // อักษรไทย + ช่องว่าง + สระที่ขึ้นต้นคำไม่ได้  ("ท่ าน" -> "ท่าน")
  ['trailingVowel', new RegExp('([฀-๿])[ \t]+([' + TRAILING_VOWELS + '])', 'g'), '$1$2'],
  // สระหน้า + ช่องว่าง + พยัญชนะ  ("เ ป็น" -> "เป็น")
  ['leadingVowel', new RegExp('([' + LEADING_VOWELS + '])[ \t]+(?=[ก-ฮ])', 'g'), '$1'],
];

export function hasThai(text) {
  return THAI_RE.test(text);
}

export function isThaiMark(ch) {
  return !!ch && MARK_RE.test(ch);
}

/** อักษรไทยที่ยืนเป็นฐานของคำได้ (ไม่ใช่สระ/วรรณยุกต์ที่ต้องเกาะตัวอื่น) */
export function isThaiBase(ch) {
  return !!ch && THAI_RE.test(ch) && !MARK_RE.test(ch);
}

/** ซ่อมรูปสระ/วรรณยุกต์ของข้อความหนึ่งชิ้น (ถ้าไม่มีอักษรไทยจะคืนค่าเดิมทันที) */
export function repairThai(text) {
  if (!text || !THAI_RE.test(text)) return text;
  let out = text;
  for (const [re, to] of SHAPE_RULES) out = out.replace(re, to);
  return out;
}

/**
 * "แ ต ก ต่ า ง" -> "แตกต่าง"
 *
 * ตรวจหาช่วงที่อักษรไทยเดี่ยว ๆ ถูกคั่นด้วยช่องว่างเดี่ยวติดกันตั้งแต่ 3 ตัวขึ้นไป
 * เขียนด้วยการไล่ทีละ token (ไม่ใช้ regex ที่มี quantifier ซ้อนกัน) เพื่อกัน catastrophic backtracking
 *
 * @param {string} line ข้อความหนึ่งบรรทัด
 * @param {number} [minRun=3] จำนวนตัวอักษรเดี่ยวต่อเนื่องขั้นต่ำที่จะถือว่าผิดปกติ
 * @returns {{text:string, collapsed:number}} collapsed = จำนวนช่วงที่ถูกยุบ
 */
export function collapseSpacedThaiRun(line, minRun = 3) {
  if (line.indexOf(' ') === -1 || !THAI_RE.test(line)) return { text: line, collapsed: 0, samples: [] };

  // split ด้วยช่องว่างเดี่ยว: ช่องว่างซ้อน 2 ตัวจะกลายเป็น token ว่าง ซึ่งตัดช่วงให้เองอยู่แล้ว
  const parts = line.split(' ');
  const out = [];
  const samples = [];
  let collapsed = 0;
  let i = 0;

  while (i < parts.length) {
    if (!isSingleThaiCluster(parts[i])) {
      out.push(parts[i]);
      i += 1;
      continue;
    }
    let j = i;
    while (j < parts.length && isSingleThaiCluster(parts[j])) j += 1;
    const runLength = j - i;
    if (runLength >= minRun) {
      const joined = parts.slice(i, j).join('');
      out.push(joined);
      samples.push({ from: parts.slice(i, j).join(' '), to: joined });
      collapsed += 1;
    } else {
      for (let k = i; k < j; k++) out.push(parts[k]);
    }
    i = j;
  }

  return { text: out.join(' '), collapsed, samples };
}

/** token นี้เป็น "อักษรไทยตัวเดียว + สระ/วรรณยุกต์ที่เกาะอยู่" หรือไม่ */
export function isSingleThaiCluster(token) {
  if (!token || token.length > 3) return false;
  const first = token[0];
  // ๆ และ ฯ ใช้เดี่ยว ๆ ได้จริงในภาษาไทย (เช่น "ต่าง ๆ") จึงไม่นับเป็นความเสียหาย
  if (first === 'ๆ' || first === 'ฯ') return false;
  if (!isThaiBase(first)) return false;
  for (let i = 1; i < token.length; i++) {
    if (!isThaiMark(token[i])) return false;
  }
  return true;
}

/**
 * ช่องว่างที่ตำแหน่ง index นี้ "น่าสงสัยว่าเป็นความเสียหาย" หรือไม่
 * ใช้ตอนขยายขอบเขตจุดปัญหา เพื่อให้ครอบคลุมทั้งคำที่ถูกหั่นด้วยช่องว่างปลอม
 */
export function isSuspiciousSpace(text, index) {
  if (text[index] !== ' ' && text[index] !== '\t') return false;
  const before = text[index - 1];
  let after = text[index + 1];
  if (after === ' ' || after === '\t') return false; // ช่องว่างซ้อน = ตั้งใจเว้นจริง
  if (!before || !after) return false;
  if (!THAI_RE.test(before) || !THAI_RE.test(after)) return false;
  // สระ/วรรณยุกต์ หรือสระที่ขึ้นต้นคำไม่ได้ ตามหลังช่องว่าง = ผิดแน่นอน
  if (isThaiMark(after) || TRAILING_VOWELS.includes(after)) return true;
  // สระหน้าอยู่ก่อนช่องว่าง = ผิดแน่นอน
  if (LEADING_VOWELS.includes(before)) return true;
  // รูปแบบตัวอักษรเดี่ยวถูกเว้นวรรค: ดูว่า token สองฝั่งเป็น cluster เดี่ยวหรือไม่
  let start = index - 1;
  while (start > 0 && text[start - 1] !== ' ' && text[start - 1] !== '\n' && text[start - 1] !== '\t') start -= 1;
  let end = index + 1;
  while (end < text.length && text[end] !== ' ' && text[end] !== '\n' && text[end] !== '\t') end += 1;
  return isSingleThaiCluster(text.slice(start, index)) && isSingleThaiCluster(text.slice(index + 1, end));
}

/**
 * ลบช่องว่างที่คั่นระหว่างอักษรไทยสองตัวออกทั้งหมด
 *
 * ใช้เฉพาะตอนนำผล OCR มาแทนที่ข้อความเดิมที่ "ไม่มีช่องว่างอยู่เลย" เท่านั้น
 * (เรารู้จากข้อความเดิมว่าช่วงนี้ไม่ควรมีช่องว่าง จึงตัดสินใจได้อย่างปลอดภัย)
 */
export function stripSpacesBetweenThai(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ((ch === ' ' || ch === '\t') && THAI_RE.test(text[i - 1] || '') && THAI_RE.test(text[i + 1] || '')) continue;
    out += ch;
  }
  return out;
}

/**
 * ทำความสะอาดข้อความไทยทั้งก้อน — ใช้หลังแปลง PDF เสร็จ ก่อนสแกนหาจุดที่ต้องพึ่ง AI
 *
 * @param {string} text ข้อความ Markdown
 * @param {{minRun?:number}} [options]
 * @returns {{text:string, changed:boolean, stats:object}}
 */
export function cleanupThaiText(text, options = {}) {
  if (!text || !THAI_RE.test(text)) {
    return { text, changed: false, stats: { total: 0 } };
  }
  const minRun = options.minRun || 3;
  const maxSamples = options.maxSamples ?? 300;
  const stats = { collapsedRuns: 0, markSpace: 0, saraAm: 0, trailingVowel: 0, leadingVowel: 0, shape: 0, total: 0, samples: [] };
  const sample = (from, to, rule) => {
    if (stats.samples.length < maxSamples && from !== to) stats.samples.push({ from, to, rule });
  };

  const lines = text.split('\n');
  const cleanedLines = lines.map((line) => {
    if (!THAI_RE.test(line)) return line;
    let out = line;

    // 1) ยุบตัวอักษรที่ถูกเว้นวรรคทีละตัวก่อน (ต้องทำก่อนกฎอื่น ไม่งั้นช่วงจะถูกหั่นขาด)
    const collapsedResult = collapseSpacedThaiRun(out, minRun);
    for (const item of collapsedResult.samples || []) sample(item.from, item.to, 'collapse');
    out = collapsedResult.text;
    stats.collapsedRuns += collapsedResult.collapsed;

    // 2) ลบช่องว่างที่แทรกกลางคำ
    for (const [name, re, to] of SPACING_RULES) {
      let count = 0;
      out = out.replace(re, (...args) => {
        count += 1;
        // ใช้ replace แบบ callback เพื่อ "นับ" ได้ จึงต้องประกอบผลลัพธ์เอง
        const groups = args.slice(1, args.length - 2);
        const replaced = to.replace(/\$(\d)/g, (_, n) => groups[Number(n) - 1] ?? '');
        sample(args[0], replaced, name);
        return replaced;
      });
      stats[name] += count;
    }

    // 3) ยุบอีกรอบ — หลังลบช่องว่างกลางคำแล้ว ตัวอักษรที่เคยติดสระอาจกลายเป็น cluster เดี่ยว
    //    (เจอบ่อยกับผลลัพธ์ OCR ภาษาไทยที่เว้นวรรคทุกตัวอักษร: "จ ั ง ต ร ว จ" -> "จังตรวจ")
    const secondPass = collapseSpacedThaiRun(out, minRun);
    for (const item of secondPass.samples || []) sample(item.from, item.to, 'collapse');
    out = secondPass.text;
    stats.collapsedRuns += secondPass.collapsed;

    // 4) ซ่อมรูปสระ/วรรณยุกต์ที่อาจเกิดขึ้นหลังลบช่องว่าง (เช่น "ท ํา" -> "ทํา" -> "ทำ")
    const repaired = repairThai(out);
    if (repaired !== out) stats.shape += 1;
    out = repaired;

    return out;
  });

  const result = cleanedLines.join('\n');
  stats.total = stats.collapsedRuns + stats.markSpace + stats.saraAm + stats.trailingVowel + stats.leadingVowel + stats.shape;
  return { text: result, changed: result !== text, stats };
}
