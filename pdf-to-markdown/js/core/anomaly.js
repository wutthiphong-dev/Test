/**
 * anomaly.js — Tier 2: ตรวจจับ "ตัวอักษรตกหล่นแบบเงียบ" จากความกว้างที่ผิดปกติ
 *
 * บาง PDF ฝัง ToUnicode มาไม่ครบ ทำให้ glyph บางตัว "สกัดออกมาไม่ได้เลย" โดยไม่ทิ้งร่องรอย
 * อะไรไว้ในข้อความ (ต่างจาก □ ที่ยังเห็นว่ามีปัญหา) วิธีจับคือเทียบ
 *   ความกว้างจริงของ text item บนหน้ากระดาษ  vs  ความกว้างที่ควรเป็นตามจำนวนตัวอักษรที่สกัดได้
 * ถ้ากว้างเกินไปมาก แปลว่ามีตัวอักษรที่ "วาดอยู่บนหน้า แต่ไม่มีในข้อความ"
 *
 * โมดูลนี้ไม่พึ่ง DOM จึงเทสต์ด้วย Node ได้
 */

/** อักขระที่ไม่กินความกว้าง (สระบน/ล่าง วรรณยุกต์ไทย และ combining marks สากล) */
const ZERO_WIDTH = /[ัิ-ฺ็-๎̀-ͯ​-‍﻿]/;
/** อักขระที่บอกว่า "อ่านไม่ออก" อย่างชัดเจน */
export const TOFU_RE = /[�■□☐☒￼]/;
/** เวอร์ชัน global สำหรับ .replace() — แยกกันไว้เพราะ .test() กับ regex ที่มี /g จะจำตำแหน่งเดิม */
const TOFU_ALL = /[�■□☐☒￼]/g;

/** จำนวนตัวอักษรที่ "กินความกว้าง" จริง */
export function effectiveLength(text) {
  let n = 0;
  for (const ch of text || '') {
    if (!ZERO_WIDTH.test(ch)) n += 1;
  }
  return n;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * ประเมิน "ความกว้างเฉลี่ยต่อตัวอักษร" ของแต่ละฟอนต์+ขนาด จากข้อความในหน้าเดียวกัน
 * ใช้ค่ามัธยฐานเพื่อไม่ให้ช่วงที่มีตัวอักษรหายไป (ซึ่งกว้างผิดปกติ) ดึงค่าเฉลี่ยเพี้ยน
 */
export function measureCharWidths(lines) {
  const buckets = new Map();
  for (const line of lines) {
    for (const seg of line.segments || []) {
      const len = effectiveLength(seg.text);
      if (len < 2) continue;
      const width = seg.x1 - seg.x0;
      if (!(width > 0)) continue;
      const key = (seg.fontName || '?') + '|' + Math.round((seg.size || line.size) * 2) / 2;
      const list = buckets.get(key) || [];
      list.push(width / len);
      buckets.set(key, list);
    }
  }
  const result = new Map();
  for (const [key, list] of buckets) {
    if (list.length >= 3) result.set(key, median(list));
  }
  return result;
}

/**
 * ค่ามัธยฐานของช่องว่างระหว่าง text item ในหน้านี้ + จำนวนตัวอย่างที่เก็บได้
 * (บาง PDF ใส่ช่องว่างไว้ใน item เดียวกัน จึงแทบไม่มีตัวอย่างเลย ต้องมีค่าสำรอง)
 */
export function measureGapWidths(lines) {
  const buckets = new Map();
  for (const line of lines) {
    for (const seg of line.segments || []) {
      for (const gap of seg.gaps || []) {
        const key = (seg.fontName || '?') + '|' + Math.round((seg.size || line.size) * 2) / 2;
        const list = buckets.get(key) || [];
        list.push(gap.width);
        buckets.set(key, list);
      }
    }
  }
  const result = new Map();
  for (const [key, list] of buckets) result.set(key, { median: median(list), count: list.length });
  return result;
}

/** ประมาณตำแหน่ง x ของตัวอักษรลำดับที่ index ในช่วงข้อความ (สระ/วรรณยุกต์ไม่กินความกว้าง) */
function xAtCharIndex(seg, index, avgCharWidth) {
  return seg.x0 + effectiveLength(seg.text.slice(0, index)) * avgCharWidth;
}

/** กรอบสี่เหลี่ยมรอบช่วงตัวอักษรหนึ่ง ๆ (พิกัดแบบบนลงล่าง เหมือนที่ extract.js ใช้) */
export function charRangeRect(line, seg, from, to, avgCharWidth, padding = 4) {
  const size = seg.size || line.size || 12;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const x0 = clamp(xAtCharIndex(seg, from, avgCharWidth), seg.x0, seg.x1);
  const x1 = clamp(xAtCharIndex(seg, to, avgCharWidth), x0 + size, seg.x1);
  return {
    x: Math.max(0, x0 - padding),
    y: Math.max(0, line.y - size * 1.15 - padding),
    width: x1 - x0 + padding * 2,
    height: size * 1.65 + padding * 2,
  };
}

/**
 * หาจุดที่น่าจะมีตัวอักษร "วาดอยู่บนหน้าแต่สกัดออกมาไม่ได้" ในหนึ่งหน้า
 *
 * ใช้สามสัญญาณ
 *   1. tofu  — มี □ หรือ � อยู่ในข้อความตรง ๆ
 *   2. gap   — ช่องว่างระหว่าง glyph กว้างกว่าช่องว่างปกติของหน้านั้นมาก (ตัวอักษรหายไปเงียบ ๆ)
 *   3. width — ทั้งช่วงข้อความกว้างกว่าที่ควรเป็นตามจำนวนตัวอักษรที่สกัดได้
 *
 * @param {object} page  ผลจาก pageToLines (ต้องมี lines ที่มี segments)
 * @param {{widthTolerance?:number, minChars?:number, detectTofu?:boolean, detectWidth?:boolean,
 *          contextChars?:number}} [options]
 * @returns {Array<object>} รายการช่วงที่ต้องส่งให้ Tier 3 (OCR) ตรวจต่อ
 */
export function findMissingGlyphRegions(page, options = {}) {
  const tolerance = options.widthTolerance ?? 0.18;
  const minChars = options.minChars ?? 6;
  const contextChars = options.contextChars ?? 8;
  const wantTofu = options.detectTofu !== false;
  const wantWidth = options.detectWidth !== false;
  const charWidths = measureCharWidths(page.lines || []);
  const gapWidths = measureGapWidths(page.lines || []);
  const found = [];

  (page.lines || []).forEach((line, lineIndex) => {
    (line.segments || []).forEach((seg, segIndex) => {
      const key = (seg.fontName || '?') + '|' + Math.round((seg.size || line.size) * 2) / 2;
      const avgChar = charWidths.get(key) || (seg.size || line.size || 12) * 0.5;
      const gapStats = gapWidths.get(key);
      // ถ้ามีตัวอย่างช่องว่างน้อยเกินไป ให้ประเมินความกว้างช่องว่างปกติจากความกว้างตัวอักษรแทน
      const spaceBaseline = gapStats && gapStats.count >= 5 ? gapStats.median : avgChar * 0.35;
      // ความกว้างเฉลี่ยของ "ช่วงนี้เอง" — เอกสารที่ปนไทย/อังกฤษมีความกว้างต่อตัวต่างกันมาก
      // การเทียบกับตัวเองจึงแม่นกว่าเทียบกับค่าเฉลี่ยรวมของทั้งหน้า
      const segLen = effectiveLength(seg.text);
      const segAvg = segLen >= 6 ? (seg.x1 - seg.x0) / segLen : avgChar;
      const effAvg = Math.min(avgChar, segAvg) || avgChar;
      /** ขยายช่วงออกไปจนถึงช่องว่างจริง (หรือขอบของ segment) เพื่อไม่ให้ crop ตัดกลางคำ */
      const snapToWordBoundary = (from, to) => {
        const limit = options.snapLimit ?? 25;
        let start = Math.max(0, from);
        let end = Math.min(seg.text.length, to);
        let steps = limit;
        while (start > 0 && steps-- > 0 && !/\s/.test(seg.text[start - 1])) start -= 1;
        if (start > 0 && /\s/.test(seg.text[start - 1]) === false) start = 0;
        steps = limit;
        while (end < seg.text.length && steps-- > 0 && !/\s/.test(seg.text[end])) end += 1;
        if (end < seg.text.length && /\s/.test(seg.text[end]) === false) end = seg.text.length;
        return [start, end];
      };

      const add = (rawFrom, rawTo, reasons, extra = {}) => {
        const [from, to] = snapToWordBoundary(rawFrom, rawTo);
        const start = Math.max(0, from);
        const end = Math.min(seg.text.length, to);
        if (end <= start) return;
        const text = seg.text.slice(start, end);
        if (!text.trim()) return;
        // รวมกับจุดก่อนหน้าถ้าซ้อนทับกัน จะได้ไม่ OCR ซ้ำที่เดิม
        const last = found[found.length - 1];
        if (last && last.page === page.pageNumber && last.lineIndex === lineIndex &&
            last.segIndex === segIndex && start <= last.charEnd) {
          last.charEnd = Math.max(last.charEnd, end);
          last.text = seg.text.slice(last.charStart, last.charEnd);
          last.reasons = [...new Set([...last.reasons, ...reasons])];
          last.rect = charRangeRect(line, seg, last.charStart, last.charEnd, effAvg);
          return;
        }
        found.push({
          page: page.pageNumber,
          lineIndex,
          segIndex,
          charStart: start,
          charEnd: end,
          text,
          reasons,
          rect: charRangeRect(line, seg, start, end, effAvg),
          pageWidth: page.width,
          pageHeight: page.height,
          ...extra,
        });
      };

      // 0) วรรณยุกต์ที่แปลงจากรหัส PUA ได้ แต่สระบนหายไปตั้งแต่ต้นทาง — ต้องอ่านจากภาพเท่านั้น
      for (const spot of seg.puaVowelSpots || []) {
        add(spot - contextChars, spot + contextChars + 1, ['pua-vowel']);
      }

      // 1) tofu
      if (wantTofu) {
        for (let i = 0; i < seg.text.length; i++) {
          if (TOFU_RE.test(seg.text[i])) {
            add(i - contextChars, i + contextChars + 1, ['tofu']);
          }
        }
      }

      if (!wantWidth) return;

      // 2) ช่องว่างที่กว้างผิดปกติ = มีตัวอักษรหายไปตรงนั้น
      const gapLimit = Math.max(spaceBaseline * (1 + tolerance * 4), effAvg * (1 + tolerance * 0.6));
      for (const gap of seg.gaps || []) {
        if (gap.width <= gapLimit) continue;
        const missing = Math.max(1, Math.round(gap.width / effAvg) - 1);
        add(gap.at - contextChars, gap.at + contextChars, ['gap'], {
          estimatedMissing: missing,
          gapWidth: Math.round(gap.width * 10) / 10,
        });
      }

      // 3) ทั้งช่วงกว้างเกินจำนวนตัวอักษรที่สกัดได้
      const actual = seg.x1 - seg.x0;
      if (segLen >= minChars && actual > 0 && charWidths.has(key)) {
        const expected = segLen * avgChar;
        const ratio = actual / expected;
        if (ratio >= 1 + tolerance) {
          add(0, seg.text.length, ['width'], { ratio: Math.round(ratio * 100) / 100 });
        }
      }
    });
  });

  return found;
}

/** ตัวอักษรเดิม (ยกเว้นที่อ่านไม่ออก) ต้องยังอยู่ครบในผล OCR ตามลำดับเดิม */
export function preservesOriginal(original, candidate) {
  const strip = (t) => t.replace(/\s/g, '').replace(TOFU_ALL, '');
  const a = strip(original);
  const b = strip(candidate);
  let i = 0;
  for (const ch of b) {
    if (i < a.length && ch === a[i]) i += 1;
  }
  return i === a.length;
}

/**
 * ตัดสินใจว่าจะรับผลจาก OCR มาใช้แทนข้อความเดิมไหม
 * @returns {{ok:boolean, text?:string, reason?:string}}
 */
export function validateOcrResult(original, ocrText, confidence, options = {}) {
  const minConfidence = options.minConfidence ?? 70;
  if (typeof ocrText !== 'string') return { ok: false, reason: 'OCR ไม่คืนข้อความ' };
  const text = ocrText.replace(/\s+/g, ' ').trim();
  if (!text) return { ok: false, reason: 'OCR อ่านไม่ได้เลย' };
  if (!(confidence >= minConfidence)) {
    return { ok: false, reason: 'ความมั่นใจ ' + Math.round(confidence || 0) + '% ต่ำกว่าเกณฑ์ ' + minConfidence + '%' };
  }
  const cleanOriginal = (original || '').replace(/\s+/g, ' ').trim();
  if (text === cleanOriginal) return { ok: false, reason: 'อ่านได้เหมือนเดิม ไม่ต้องแก้' };
  if (TOFU_RE.test(text)) return { ok: false, reason: 'ผล OCR ยังมีอักขระที่อ่านไม่ออก' };
  // ผลลัพธ์ต้องยาวใกล้เคียงของเดิม (ยาวขึ้นได้เพราะเติมตัวที่หายไป แต่ไม่ควรพรวดพราด)
  const lenOriginal = cleanOriginal.length || 1;
  if (text.length > lenOriginal * 2 + 6) return { ok: false, reason: 'ผล OCR ยาวผิดปกติ' };
  if (text.length * 2 + 4 < lenOriginal) return { ok: false, reason: 'ผล OCR สั้นผิดปกติ' };
  // OCR ต้อง "เติม" ตัวอักษรที่หายไปเท่านั้น ห้ามทำให้ตัวอักษรเดิมหายไป
  if (options.mustPreserveOriginal !== false && !preservesOriginal(cleanOriginal, text)) {
    return { ok: false, reason: 'ผล OCR ทำให้ตัวอักษรเดิมบางตัวหายไป จึงไม่นำมาใช้' };
  }
  return { ok: true, text };
}
