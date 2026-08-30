/**
 * extract.js — แปลง text content ของ pdf.js ให้เป็น "บรรทัด" ที่มีข้อมูลตำแหน่ง/ขนาดฟอนต์
 *
 * โมดูลนี้ตั้งใจให้ไม่พึ่ง DOM เลย เพื่อให้เรียกใช้ได้ทั้งในเบราว์เซอร์และใน Node (สำหรับเทสต์)
 */

import { repairThai, repairThaiTracked } from './thai.js';

/** ช่วงอักขระภาษาไทย */
const THAI = /[฀-๿]/;

export function isThaiChar(ch) {
  return !!ch && THAI.test(ch);
}

/** ขนาดฟอนต์จาก transform matrix ของ text item */
function itemFontSize(item) {
  const [a, b, c, d] = item.transform;
  const sz = Math.hypot(b, d) || Math.abs(d) || Math.hypot(a, c) || item.height || 0;
  return Math.round(sz * 100) / 100;
}

/**
 * รวม text items ของหนึ่งหน้าให้กลายเป็นบรรทัด
 *
 * @param {object} textContent ผลจาก page.getTextContent()
 * @param {{width:number,height:number}} viewport ขนาดหน้าที่ scale = 1
 * @param {object} [options]
 * @param {(fontName:string)=>({bold:boolean,italic:boolean}|null)} [options.fontInfo]
 *        callback สำหรับถามข้อมูลฟอนต์ (ตัวหนา/เอียง) จากชื่อฟอนต์ภายในของ pdf.js
 * @returns {{lines:Array, width:number, height:number}}
 */
export function pageToLines(textContent, viewport, options = {}) {
  const fontInfo = options.fontInfo || (() => null);
  const pageHeight = viewport.height;
  const raw = [];

  for (const item of textContent.items) {
    if (item.type) continue; // marked content
    const str = item.str;
    if (!str) continue;
    const blank = !str.trim();
    const size = itemFontSize(item);
    if (!(size > 0)) continue;
    const x0 = item.transform[4];
    const width = item.width || 0;
    const info = fontInfo(item.fontName) || {};
    raw.push({
      blank,
      text: str,
      x0,
      x1: x0 + width,
      // แปลงเป็นระบบพิกัดแบบ "บนลงล่าง" เพื่อให้เรียงลำดับการอ่านง่าย
      y: Math.round((pageHeight - item.transform[5]) * 100) / 100,
      size,
      bold: !!info.bold,
      italic: !!info.italic,
      fontName: item.fontName,
      hasEOL: !!item.hasEOL,
    });
  }

  raw.sort((a, b) => a.y - b.y || a.x0 - b.x0);

  /* ---- จัดกลุ่ม items ที่อยู่ระดับเดียวกันให้เป็นบรรทัดเดียว ---- */
  const groups = [];
  let current = null;
  for (const it of raw) {
    if (!current) {
      current = { y: it.y, items: [it] };
      continue;
    }
    const tol = Math.max(1.5, 0.4 * Math.max(it.size, current.items[0].size));
    if (Math.abs(it.y - current.y) <= tol) {
      current.items.push(it);
      // ใช้ค่า y ของตัวอักษรที่ใหญ่ที่สุดในบรรทัดเป็นตัวแทน
      current.y = Math.min(current.y, it.y);
    } else {
      groups.push(current);
      current = { y: it.y, items: [it] };
    }
  }
  if (current) groups.push(current);

  const repair = options.repairThai !== false;
  const counters = { puaFixed: 0 };
  const lines = groups.map((g) => buildLine(g.items, repair, counters)).filter((l) => l && l.text);
  return { lines, width: viewport.width, height: viewport.height, puaFixed: counters.puaFixed };
}

/** ประกอบ items ในบรรทัดเดียวกันเป็นข้อความ + แบ่ง "ช่อง" ตามช่องว่างกว้าง ๆ (ใช้เดาตาราง) */
function buildLine(all, repair, counters) {
  all.sort((a, b) => a.x0 - b.x0);
  const items = all.filter((i) => !i.blank);
  if (!items.length) return null;

  const segments = [];
  let seg = null;
  let boldChars = 0;
  let italicChars = 0;
  let totalChars = 0;
  const sizeWeight = new Map();

  for (const it of items) {
    const len = it.text.trim().length || 1;
    totalChars += len;
    if (it.bold) boldChars += len;
    if (it.italic) italicChars += len;
    sizeWeight.set(it.size, (sizeWeight.get(it.size) || 0) + len);

    if (!seg) {
      seg = { text: it.text, x0: it.x0, x1: it.x1, size: it.size, bold: it.bold, fontName: it.fontName, gaps: [] };
      continue;
    }
    const gap = it.x0 - seg.x1;
    const ref = Math.min(it.size, seg.size) || it.size;
    if (gap > Math.max(1.2 * ref, 6)) {
      // ช่องว่างกว้างมาก → น่าจะเป็นคนละคอลัมน์
      segments.push(seg);
      seg = { text: it.text, x0: it.x0, x1: it.x1, size: it.size, bold: it.bold, fontName: it.fontName, gaps: [] };
    } else {
      const needSpace =
        gap > 0.22 * ref &&
        !/\s$/.test(seg.text) &&
        !/^\s/.test(it.text);
      // จำช่องว่างที่ "กว้างกว่าปกติ" ไว้ เผื่อเป็นร่องรอยของตัวอักษรที่วาดอยู่แต่สกัดไม่ได้
      if (gap > 0.05 * ref) {
        seg.gaps.push({ at: seg.text.length + (needSpace ? 1 : 0), width: gap, x0: seg.x1, x1: it.x0 });
      }
      seg.text += (needSpace ? ' ' : '') + it.text;
      seg.x1 = Math.max(seg.x1, it.x1);
      seg.size = Math.max(seg.size, it.size);
      seg.bold = seg.bold || it.bold;
    }
  }
  if (seg) segments.push(seg);

  // จำไว้ว่าบรรทัดจบด้วยช่องว่างหรือไม่ (ใช้ตอนต่อย่อหน้าที่ถูกตัดบรรทัด)
  const lastRaw = all[all.length - 1];
  const endsWithSpace = !!lastRaw && (lastRaw.blank || /\s$/.test(lastRaw.text));
  for (const s of segments) {
    s.text = s.text.replace(/\s+/g, ' ').trim();
    if (repair) {
      // แปลงรหัส PUA ของฟอนต์ไทยกลับเป็นอักขระมาตรฐาน พร้อมจำตำแหน่งที่ยังขาดสระบน
      const fixed = repairThaiTracked(s.text);
      s.text = fixed.text;
      if (fixed.needVowel.length) s.puaVowelSpots = fixed.needVowel;
      if (counters && fixed.replaced) counters.puaFixed += fixed.replaced;
    }
  }
  const kept = segments.filter((s) => s.text.length);
  if (!kept.length) return null;

  // ขนาดฟอนต์ตัวแทนของบรรทัด = ขนาดที่มีจำนวนตัวอักษรมากที่สุด
  let size = 0;
  let best = -1;
  for (const [sz, w] of sizeWeight) {
    if (w > best || (w === best && sz > size)) {
      best = w;
      size = sz;
    }
  }

  return {
    text: kept.map((s) => s.text).join(' ').replace(/\s+/g, ' ').trim(),
    segments: kept,
    x0: kept[0].x0,
    x1: kept[kept.length - 1].x1,
    y: Math.min(...items.map((i) => i.y)),
    size,
    maxSize: Math.max(...items.map((i) => i.size)),
    endsWithSpace,
    bold: totalChars > 0 && boldChars / totalChars >= 0.6,
    italic: totalChars > 0 && italicChars / totalChars >= 0.6,
    chars: totalChars,
  };
}

/**
 * สถิติของทั้งเอกสาร: ขนาดฟอนต์ของเนื้อความ, ระยะห่างบรรทัด, ขอบซ้าย/ขวา
 */
export function documentStats(pages) {
  const sizeHist = new Map();
  const gaps = [];
  const lefts = [];
  const rights = [];

  for (const page of pages) {
    const lines = page.lines;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const key = Math.round(l.size * 2) / 2;
      sizeHist.set(key, (sizeHist.get(key) || 0) + l.chars);
      lefts.push(l.x0);
      rights.push(l.x1);
      if (i > 0) {
        const g = l.y - lines[i - 1].y;
        if (g > 0 && g < 4 * l.size) gaps.push(g);
      }
    }
  }

  let bodySize = 12;
  let bestWeight = -1;
  for (const [size, weight] of sizeHist) {
    if (weight > bestWeight) {
      bestWeight = weight;
      bodySize = size;
    }
  }

  return {
    bodySize,
    lineGap: median(gaps) || bodySize * 1.35,
    leftMargin: percentile(lefts, 0.1),
    rightEdge: percentile(rights, 0.9),
    sizes: [...sizeHist.entries()].sort((a, b) => b[1] - a[1]),
  };
}

export function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.round((s.length - 1) * p)));
  return s[idx];
}
