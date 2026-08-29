/**
 * issues.js — สแกนหา "จุดที่น่าจะเสียหายจาก font encoding" ในข้อความภาษาไทยที่สกัดจาก PDF
 *
 * ปัญหาที่พบบ่อย: glyph ของสระ/วรรณยุกต์รูปแปร (uni0E48.narrow ฯลฯ) ถูก map กลับเป็นอักขระ
 * แปลก ๆ เช่น "ฝ่าย" -> "ฝˡาย", "ทั้ง" -> "ทัˣง", "ปิด" -> "ป˱ด" หรือสระหายกลายเป็นช่องว่าง
 * ("ฝ่าย" -> "ฝ่ าย") ซึ่ง regex ซ่อมตรง ๆ ไม่ได้ เพราะไม่รู้ว่าอักขระที่หายไปคือตัวไหน
 *
 * แนวคิด: หา "ตำแหน่งอักขระที่ผิดปกติ" ก่อน แล้วขยายออกเป็นช่วงสั้น ๆ รอบ ๆ (spot)
 * เพื่อส่งให้ AI แก้ทีละช่วง โดยแนบย่อหน้าทั้งย่อหน้าไปเป็นบริบท
 *
 * โมดูลนี้ไม่พึ่ง DOM จึงเทสต์ด้วย Node ได้
 */

const THAI = '฀-๿';
const THAI_RE = new RegExp('[' + THAI + ']');
const TONE = '่-๋';
const MARKS = 'ัิ-ฺ็่-๎';

/** อักขระที่ยอมรับได้ในข้อความปกติ (นอกเหนือจากนี้ถือว่าน่าสงสัย) */
const ALLOWED = new RegExp(
  '[' + THAI + 'A-Za-z0-9\\s' +
  '\\.,;:!?()\\[\\]{}<>/\\\\|@#$%&*+=_~^`\'"' +
  '‘’“”–—…·•©®™°§¶†‡' +
  '๏๚๛\\-]'
);

/** อักขระ ASCII/สัญลักษณ์ที่ไม่ควรโผล่คั่นกลางคำไทย */
const ODD_INLINE = /[A-Za-z+*=^~|\\`<>]/;

/** คำไทยตัวเดียวที่ใช้เดี่ยว ๆ ได้จริง */
const STANDALONE = new Set(['ๆ', 'ฯ', 'ณ', 'ธ', 'ผ', 'ปี', 'ที่', 'ก็']);

export const REASON_LABELS = {
  'strange-char': 'มีอักขระแปลกปนกลางคำไทย',
  'latin-in-thai': 'มีตัวอักษรละติน/สัญลักษณ์คั่นกลางคำไทย',
  'replacement-char': 'มีอักขระที่อ่านไม่ออก (U+FFFD)',
  'orphan-mark': 'สระ/วรรณยุกต์ลอยอยู่หน้าคำ',
  'leftover-nikhahit': 'มีนิคหิตค้างอยู่ (สระอำอาจแตก)',
  'double-tone': 'มีวรรณยุกต์ซ้อนกันสองตัว',
  'dropped-vowel': 'พยัญชนะเดี่ยวไม่มีสระ อาจมีสระหายไป',
};

const HIGH = new Set(['strange-char', 'latin-in-thai', 'replacement-char', 'double-tone', 'orphan-mark']);

/** ตัดย่อหน้า (คั่นด้วยบรรทัดว่าง) พร้อมตำแหน่งเริ่มต้นในข้อความเดิม */
function paragraphRanges(text) {
  const ranges = [];
  let start = 0;
  const re = /\n\s*\n/g;
  let m;
  while ((m = re.exec(text))) {
    ranges.push([start, m.index]);
    start = m.index + m[0].length;
  }
  ranges.push([start, text.length]);
  return ranges.filter(([a, b]) => b > a);
}

const isThai = (ch) => !!ch && THAI_RE.test(ch);
const isMark = (ch) => !!ch && new RegExp('[' + MARKS + ']').test(ch);
const isSpace = (ch) => !ch || /\s/.test(ch);

/** หาตำแหน่งอักขระที่ผิดปกติในย่อหน้าเดียว */
function findDamagedPositions(paragraph) {
  const found = [];
  const add = (index, reason) => found.push({ index, reason });

  for (let i = 0; i < paragraph.length; i++) {
    const ch = paragraph[i];
    const prev = paragraph[i - 1];
    const next = paragraph[i + 1];

    if (ch === '�') {
      add(i, 'replacement-char');
      continue;
    }
    // อักขระนอกชุดที่ยอมรับ และอยู่ติดกับอักษรไทย
    if (!ALLOWED.test(ch) && (isThai(prev) || isThai(next))) {
      add(i, 'strange-char');
      continue;
    }
    // ตัวอักษรละติน/สัญลักษณ์ตัวเดียวคั่นกลางอักษรไทย
    if (ODD_INLINE.test(ch) && isThai(prev) && isThai(next)) {
      add(i, 'latin-in-thai');
      continue;
    }
    // นิคหิตที่ไม่ได้ตามด้วยสระอา (สระอำที่แตกและซ่อมอัตโนมัติไม่ได้)
    if (ch === 'ํ' && next !== 'า') {
      add(i, 'leftover-nikhahit');
      continue;
    }
    // วรรณยุกต์ซ้อนกันสองตัว
    if (new RegExp('[' + TONE + ']').test(ch) && new RegExp('[' + TONE + ']').test(prev || '')) {
      add(i, 'double-tone');
      continue;
    }
    // สระ/วรรณยุกต์ลอยหน้าคำ (ไม่มีพยัญชนะรองรับ)
    if (isMark(ch) && !isThai(prev)) {
      add(i, 'orphan-mark');
    }
  }
  return found;
}

/** พยัญชนะเดี่ยว ๆ ที่น่าจะมีสระหายไป เช่น "ฝ่ าย" -> ["ฝ่", "าย"] */
function findDroppedVowelTokens(paragraph) {
  const out = [];
  const tokenRe = /\S+/g;
  const tokens = [];
  let m;
  while ((m = tokenRe.exec(paragraph))) tokens.push({ text: m[0], index: m.index });
  const single = new RegExp('^[ก-ฮ][' + TONE + ']?$');

  tokens.forEach((tok, i) => {
    if (!single.test(tok.text) || STANDALONE.has(tok.text)) return;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];
    if (!((prev && THAI_RE.test(prev.text)) || (next && THAI_RE.test(next.text)))) return;
    out.push({ index: tok.index, length: tok.text.length, reason: 'dropped-vowel' });
  });
  return out;
}

/** ขยายช่วงรอบ ๆ จุดเสียหายให้เป็นข้อความสั้น ๆ ที่ AI แก้ได้ */
function expandSpot(paragraph, from, to, pad) {
  let start = from;
  let end = to;
  let left = pad;
  while (left > 0 && start > 0 && !isSpace(paragraph[start - 1])) {
    start -= 1;
    left -= 1;
  }
  let right = pad;
  while (right > 0 && end < paragraph.length && !isSpace(paragraph[end])) {
    end += 1;
    right -= 1;
  }
  // อย่าให้ช่วงเริ่มด้วยสระ/วรรณยุกต์ที่หลุดจากพยัญชนะ และอย่าตัดกลาง cluster
  while (start > 0 && isMark(paragraph[start])) start -= 1;
  while (end < paragraph.length && isMark(paragraph[end])) end += 1;
  return [start, end];
}

/**
 * สแกนข้อความทั้งก้อน
 *
 * @param {string} text ข้อความ Markdown
 * @param {{includeMedium?:boolean, maxContext?:number, pad?:number, mergeDistance?:number}} [options]
 * @returns {Array<object>} รายการจุดที่น่าสงสัย เรียงตามตำแหน่ง
 */
export function scanIssues(text, options = {}) {
  const includeMedium = options.includeMedium !== false;
  const maxContext = options.maxContext || 1500;
  const pad = options.pad ?? 6;
  const mergeDistance = options.mergeDistance ?? 6;
  const issues = [];

  for (const [pStart, pEnd] of paragraphRanges(text)) {
    const paragraph = text.slice(pStart, pEnd);
    if (/^\s*```/.test(paragraph) || /^\s*<!--/.test(paragraph)) continue;
    if (!THAI_RE.test(paragraph)) continue;

    const isHeading = /^\s*#{1,6}\s/.test(paragraph);
    const marks = findDamagedPositions(paragraph).map((d) => ({
      from: d.index,
      to: d.index + 1,
      reason: d.reason,
    }));
    if (!isHeading) {
      for (const t of findDroppedVowelTokens(paragraph)) {
        marks.push({ from: t.index, to: t.index + t.length, reason: t.reason });
      }
    }
    if (!marks.length) continue;
    marks.sort((a, b) => a.from - b.from);

    // รวมจุดที่อยู่ใกล้กันให้เป็นช่วงเดียว
    const clusters = [];
    for (const mark of marks) {
      const last = clusters[clusters.length - 1];
      if (last && mark.from - last.to <= mergeDistance) {
        last.to = Math.max(last.to, mark.to);
        last.reasons.add(mark.reason);
      } else {
        clusters.push({ from: mark.from, to: mark.to, reasons: new Set([mark.reason]) });
      }
    }

    const context = paragraph.length > maxContext ? paragraph.slice(0, maxContext) : paragraph;

    for (const cluster of clusters) {
      const reasons = [...cluster.reasons];
      const severity = reasons.some((r) => HIGH.has(r)) ? 'high' : 'medium';
      if (severity !== 'high' && !includeMedium) continue;

      const [start, end] = expandSpot(paragraph, cluster.from, cluster.to, pad);
      const spot = paragraph.slice(start, end);
      if (!spot.trim()) continue;

      issues.push({
        id: 'issue-' + (pStart + start) + '-' + spot.length,
        index: pStart + start,
        length: spot.length,
        text: spot,
        context,
        contextIndex: pStart,
        // ตำแหน่งของ spot ภายใน context (ใช้ทำไฮไลต์และบอก AI ว่าต้องแก้ช่วงไหน)
        spotInContext: start,
        reasons,
        severity,
        line: text.slice(0, pStart + start).split('\n').length,
      });
    }
  }

  issues.sort((a, b) => a.index - b.index);
  return issues;
}

/** สรุปจำนวนจุด และจำนวนข้อความไม่ซ้ำ (= จำนวนครั้งที่ต้องเรียก AI จริง) */
export function summarizeIssues(issues) {
  const byText = new Map();
  for (const issue of issues) {
    const list = byText.get(issue.text) || [];
    list.push(issue);
    byText.set(issue.text, list);
  }
  return {
    total: issues.length,
    unique: byText.size,
    high: issues.filter((i) => i.severity === 'high').length,
    medium: issues.filter((i) => i.severity === 'medium').length,
    byText,
  };
}

/** ตรวจว่ายังมีอักขระผิดปกติเหลืออยู่ในข้อความสั้น ๆ หรือไม่ */
export function hasDamage(text) {
  return findDamagedPositions(text).length > 0;
}

/**
 * ตรวจคำตอบจาก AI ก่อนนำไปแทนที่ (กันโมเดลตอบยาว อธิบาย หรือแต่งเนื้อหาเพิ่ม)
 * @returns {{ok:boolean, text?:string, reason?:string}}
 */
export function validateSuggestion(original, suggestion) {
  if (typeof suggestion !== 'string') return { ok: false, reason: 'ไม่ได้ข้อความกลับมา' };
  let out = suggestion.trim();
  out = out.replace(/^["'«“„]+|["'»”]+$/g, '').trim();
  if (!out) return { ok: false, reason: 'ได้ข้อความว่าง' };
  if (/[\r\n]/.test(out)) return { ok: false, reason: 'ตอบกลับมาหลายบรรทัด' };
  if (out === original) return { ok: false, reason: 'ข้อความไม่เปลี่ยนแปลง' };
  if (out.length > original.length * 2 + 10) return { ok: false, reason: 'คำตอบยาวผิดปกติ' };
  if (out.length * 2 + 6 < original.length) return { ok: false, reason: 'คำตอบสั้นผิดปกติ' };
  if (!THAI_RE.test(out)) return { ok: false, reason: 'คำตอบไม่มีอักษรไทย' };
  if (hasDamage(out)) return { ok: false, reason: 'คำตอบยังมีอักขระแปลกอยู่' };
  return { ok: true, text: out };
}
