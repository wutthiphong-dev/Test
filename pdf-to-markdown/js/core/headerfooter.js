/**
 * headerfooter.js — ตรวจหา header / footer ที่ซ้ำกันหลาย ๆ หน้า แล้วทำเครื่องหมายไว้ให้ลบทิ้ง
 *
 * แนวคิด: ข้อความที่ "อยู่ตำแหน่งเดิม" (บน/ล่างของหน้า และระดับ y ใกล้เคียงกัน)
 * และ "ซ้ำกันหลายหน้า" หลังจากแทนตัวเลขด้วยสัญลักษณ์ # แล้ว ถือว่าเป็น header/footer
 */

const ZONE_RATIO = 0.11; // นับ 11% บนสุดและล่างสุดของหน้าเป็นเขต header/footer

/** ทำข้อความให้เป็นรูปแบบมาตรฐานเพื่อเทียบกันข้ามหน้า (เลขหน้าจะกลายเป็น #) */
export function normalizeForCompare(text) {
  return text
    .toLowerCase()
    .replace(/[0-9๐-๙]+/g, '#')
    .replace(/[\s ]+/g, ' ')
    .replace(/[‐‑‒–—―]/g, '-')
    .trim();
}

/** บรรทัดนี้เป็น "เลขหน้า" ล้วน ๆ หรือไม่ */
export function looksLikePageNumber(text) {
  const t = text.trim();
  if (!t) return false;
  if (t.length > 40) return false;
  const patterns = [
    /^[-–—[(\s]*[0-9๐-๙]{1,4}[)\]\s.–—-]*$/,                       // 12 , -12- , [12]
    /^page\s*[0-9]{1,4}(\s*(of|\/)\s*[0-9]{1,4})?$/i,               // Page 3 of 20
    /^p\.?\s*[0-9]{1,4}$/i,
    /^หน้า(ที่)?\s*[0-9๐-๙]{1,4}(\s*(จาก|\/|of)\s*[0-9๐-๙]{1,4})?$/, // หน้า 3 / 20
    /^[0-9๐-๙]{1,4}\s*[|/]\s*[0-9๐-๙]{1,4}$/,                       // 3 / 20
  ];
  return patterns.some((re) => re.test(t));
}

/** ตัดเฉพาะส่วนที่เป็นเลขหน้าออกจากท้าย/หัวบรรทัด (เช่น "บทที่ 2 การใช้งาน   45") */
export function stripTrailingPageNumber(text) {
  return text
    .replace(/\s{2,}[0-9๐-๙]{1,4}\s*$/, '')
    .replace(/^\s*[0-9๐-๙]{1,4}\s{2,}/, '')
    .trim();
}

/**
 * วิเคราะห์ทั้งเอกสาร แล้วคืน predicate ว่าบรรทัดไหนควรถูกตัดทิ้ง
 *
 * @param {Array<{lines:Array,height:number}>} pages
 * @param {{removeHeaderFooter:boolean, removePageNumbers:boolean}} settings
 * @param {{bodySize:number}} [stats] ใช้กันไม่ให้ลบหัวข้อตัวใหญ่ที่บังเอิญขึ้นต้นทุกหน้า
 */
export function analyzeRepeatedLines(pages, settings, stats = {}) {
  // header/footer ของจริงมักใช้ตัวอักษรไม่ใหญ่กว่าเนื้อความ
  // ถ้าใหญ่กว่านี้ถือว่าเป็นหัวข้อ (เช่น "บทที่ 3" ที่ขึ้นต้นทุกหน้า) จึงไม่ลบ
  const maxSize = (stats.bodySize || 0) * 1.1;
  const totalPages = pages.length;
  const occurrences = new Map(); // key -> Set(pageIndex)
  const keyOf = (line, page) => {
    const zone = zoneOf(line, page);
    if (!zone) return null;
    const norm = normalizeForCompare(line.text);
    if (!norm || norm === '#') return zone + '|' + bandOf(line, page) + '|' + norm;
    return zone + '|' + bandOf(line, page) + '|' + norm;
  };

  for (let p = 0; p < totalPages; p++) {
    const page = pages[p];
    for (const line of page.lines) {
      const key = keyOf(line, page);
      if (!key) continue;
      if (!occurrences.has(key)) occurrences.set(key, new Set());
      occurrences.get(key).add(p);
    }
  }

  // เกณฑ์: ต้องเจอซ้ำอย่างน้อยครึ่งหนึ่งของจำนวนหน้า (และอย่างน้อย 2 หน้า)
  const threshold = totalPages >= 3 ? Math.max(2, Math.ceil(totalPages * 0.5)) : 2;
  const repeated = new Set();
  for (const [key, pageSet] of occurrences) {
    if (pageSet.size >= threshold) repeated.add(key);
  }

  const removed = [];

  const shouldRemove = (line, page, pageIndex) => {
    if (maxSize && line.size > maxSize) return false;
    const zone = zoneOf(line, page);
    if (settings.removeHeaderFooter && zone) {
      const key = keyOf(line, page);
      if (key && repeated.has(key)) {
        removed.push({ page: pageIndex + 1, text: line.text, reason: zone === 'top' ? 'header' : 'footer' });
        return true;
      }
    }
    if (settings.removePageNumbers && looksLikePageNumber(line.text)) {
      // เลขหน้าลอย ๆ ตัดได้เลยถ้าอยู่ในเขตหัว/ท้ายกระดาษ
      if (zone) {
        removed.push({ page: pageIndex + 1, text: line.text, reason: 'page-number' });
        return true;
      }
    }
    return false;
  };

  return {
    shouldRemove,
    repeatedKeys: repeated,
    removedLog: removed,
    /** ข้อความที่ถูกตัดออกจริง (อ่านค่าได้หลังกรองเสร็จ ใช้แสดงใน log) */
    get patterns() {
      return [...new Set(removed.map((r) => normalizeForCompare(r.text)))].slice(0, 8);
    },
  };
}

function zoneOf(line, page) {
  const h = page.height || 842;
  if (line.y <= h * ZONE_RATIO) return 'top';
  if (line.y >= h * (1 - ZONE_RATIO)) return 'bottom';
  return null;
}

/** จัดกลุ่มตำแหน่งแนวตั้งเป็นแถบละ ~8pt เพื่อให้ "ตำแหน่งเดิม" ยืดหยุ่นเล็กน้อย */
function bandOf(line, page) {
  return Math.round(line.y / 8);
}
