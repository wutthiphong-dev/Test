/**
 * markdown.js — heuristic แปลง "บรรทัด" ที่ได้จาก extract.js ให้เป็น Markdown
 *
 * ตรวจจับ: หัวข้อ (จากขนาด/ความหนาฟอนต์), bullet list, numbered list,
 * ย่อหน้าที่ถูกตัดบรรทัด, ตารางแบบง่าย (จากตำแหน่งคอลัมน์) และสารบัญ
 */

const THAI_CHAR = /[฀-๿]/;

export const SENSITIVITY = {
  low: { ratio: 1.35, boldHeading: false, maxLevels: 3 },
  medium: { ratio: 1.15, boldHeading: true, maxLevels: 4 },
  high: { ratio: 1.06, boldHeading: true, maxLevels: 4 },
};

const BULLET_RE = /^([•▪▫◦●○·∙‣▸▹►*+])\s+(.*)$/;
const DASH_BULLET_RE = /^([-–—])\s+(.*)$/;
const ORDERED_RE = /^\(?([0-9]{1,3}|[๐-๙]{1,3}|[a-zA-Z]|[ivxlcdmIVXLCDM]{1,5}|[ก-ฮ])[.)]\s+(.*)$/;

/* ------------------------------------------------------------------ */
/* ตัวช่วยทั่วไป                                                        */
/* ------------------------------------------------------------------ */

/** ต่อข้อความสองบรรทัดเข้าด้วยกันอย่างถูกต้อง (ภาษาไทยไม่ต้องเติมช่องว่าง) */
export function joinWrapped(prev, next) {
  if (!prev) return next;
  if (!next) return prev;
  const a = prev[prev.length - 1];
  const b = next[0];

  // คำภาษาอังกฤษที่ถูกตัดด้วยยัติภังค์ท้ายบรรทัด
  if (/[A-Za-z]-$/.test(prev) && /^[a-z]/.test(next)) {
    return prev.slice(0, -1) + next;
  }
  // ภาษาไทยตัดบรรทัดกลางคำ/กลางประโยคโดยไม่มีช่องว่าง
  if (THAI_CHAR.test(a) && THAI_CHAR.test(b)) return prev + next;
  if (/\s$/.test(prev)) return prev + next;
  return prev + ' ' + next;
}

function escapeCell(text) {
  return text.replace(/\|/g, '\\|').trim();
}

/** กันไม่ให้ข้อความธรรมดากลายเป็น syntax ของ markdown โดยไม่ตั้งใจ */
function escapeInline(text) {
  return text.replace(/^(\s*)(#{1,6}\s|>\s|\|)/, (m, sp, sym) => sp + '\\' + sym);
}

function isAllCaps(text) {
  const letters = text.replace(/[^A-Za-z]/g, '');
  return letters.length >= 3 && letters === letters.toUpperCase();
}

/* ------------------------------------------------------------------ */
/* การจัดระดับหัวข้อ                                                    */
/* ------------------------------------------------------------------ */

/**
 * สร้างตารางแปลง "ขนาดฟอนต์ -> ระดับหัวข้อ"
 */
export function buildHeadingScale(pages, stats, sensitivity = 'medium') {
  const cfg = SENSITIVITY[sensitivity] || SENSITIVITY.medium;
  const totalChars = pages.reduce(
    (sum, p) => sum + p.lines.reduce((s, l) => s + l.chars, 0),
    0
  ) || 1;

  const perSize = new Map();
  for (const page of pages) {
    for (const line of page.lines) {
      const key = Math.round(line.size * 2) / 2;
      const e = perSize.get(key) || { chars: 0, lines: 0 };
      e.chars += line.chars;
      e.lines += 1;
      perSize.set(key, e);
    }
  }

  const candidates = [...perSize.entries()]
    .filter(([size, info]) => {
      if (size < stats.bodySize * cfg.ratio) return false;
      // ขนาดที่กินเนื้อที่เอกสารมากเกินไปไม่น่าใช่หัวข้อ
      return info.chars / totalChars < 0.25;
    })
    .map(([size]) => size)
    .sort((a, b) => b - a)
    .slice(0, cfg.maxLevels);

  const scale = new Map();
  candidates.forEach((size, i) => scale.set(size, i + 1));
  return { scale, cfg, boldLevel: Math.min(candidates.length + 1, 6) };
}

function headingLevelFor(line, headingScale, stats) {
  const { scale, cfg, boldLevel } = headingScale;
  const key = Math.round(line.size * 2) / 2;
  if (scale.has(key)) {
    // หัวข้อควรเป็นบรรทัดสั้น ๆ ไม่ใช่ย่อหน้ายาวที่บังเอิญตัวใหญ่
    if (line.text.length <= 160) return scale.get(key);
  }
  if (cfg.boldHeading && line.bold && key >= Math.round(stats.bodySize * 2) / 2) {
    const t = line.text.trim();
    if (t.length <= 80 && !/[.。]$/.test(t) && !BULLET_RE.test(t) && !DASH_BULLET_RE.test(t)) {
      return boldLevel;
    }
  }
  if (cfg.boldHeading && isAllCaps(line.text) && line.text.trim().length <= 60 && key > stats.bodySize) {
    return boldLevel;
  }
  return 0;
}

/* ------------------------------------------------------------------ */
/* ตาราง                                                               */
/* ------------------------------------------------------------------ */

/**
 * หาแถวที่น่าจะเป็นตารางในหนึ่งหน้า
 * คืนค่าเป็น array ของ {start, end, columns} (index อ้างอิง lines ของหน้านั้น)
 */
export function detectTableGroups(lines, stats) {
  const groups = [];
  const tol = Math.max(6, stats.bodySize * 0.6);
  let i = 0;

  while (i < lines.length) {
    if (lines[i].segments.length < 2) {
      i += 1;
      continue;
    }
    let j = i;
    while (j + 1 < lines.length && lines[j + 1].segments.length >= 2) {
      const gap = lines[j + 1].y - lines[j].y;
      if (gap > stats.lineGap * 2.5) break; // เว้นห่างมาก น่าจะคนละตาราง
      j += 1;
    }
    const run = lines.slice(i, j + 1);
    if (run.length >= 2) {
      const columns = clusterColumns(run, tol);
      if (columns.length >= 2 && !looksLikeContents(run)) {
        groups.push({ start: i, end: j, columns });
      }
    }
    i = j + 1;
  }
  return groups;
}

function clusterColumns(rows, tol) {
  const xs = [];
  for (const r of rows) for (const s of r.segments) xs.push(s.x0);
  xs.sort((a, b) => a - b);

  const clusters = [];
  for (const x of xs) {
    const last = clusters[clusters.length - 1];
    if (last && x - last.center <= tol) {
      last.values.push(x);
      last.center = last.values.reduce((a, b) => a + b, 0) / last.values.length;
    } else {
      clusters.push({ center: x, values: [x] });
    }
  }
  // คอลัมน์ที่ใช้ได้ต้องปรากฏในแถวส่วนใหญ่
  const minRows = Math.max(2, Math.ceil(rows.length * 0.6));
  return clusters
    .filter((c) => {
      const hit = rows.filter((r) => r.segments.some((s) => Math.abs(s.x0 - c.center) <= tol)).length;
      return hit >= minRows;
    })
    .map((c) => c.center);
}

/** สารบัญ (ข้อความยาว + เลขหน้าท้ายบรรทัด) ไม่ควรถูกแปลงเป็นตาราง */
function looksLikeContents(rows) {
  let hits = 0;
  for (const r of rows) {
    const last = r.segments[r.segments.length - 1];
    const first = r.segments[0];
    if (/^[0-9๐-๙]{1,4}$/.test(last.text) && first.text.length > 12) hits += 1;
  }
  return hits >= Math.ceil(rows.length * 0.6);
}

function renderTable(rows, columns, tol) {
  const grid = rows.map((r) => {
    const cells = new Array(columns.length).fill('');
    for (const seg of r.segments) {
      let best = 0;
      let bestDist = Infinity;
      columns.forEach((c, idx) => {
        const d = Math.abs(seg.x0 - c);
        if (d < bestDist) {
          bestDist = d;
          best = idx;
        }
      });
      cells[best] = cells[best] ? cells[best] + ' ' + seg.text : seg.text;
    }
    return cells.map(escapeCell);
  });

  // ตัดคอลัมน์ที่ว่างทั้งหมดทิ้ง
  const keep = columns.map((_, idx) => grid.some((row) => row[idx]));
  const trimmed = grid.map((row) => row.filter((_, idx) => keep[idx]));
  const width = trimmed[0].length;
  if (width < 2) return null;

  const head = trimmed[0];
  const body = trimmed.slice(1);
  const out = [];
  out.push('| ' + head.join(' | ') + ' |');
  out.push('| ' + head.map(() => '---').join(' | ') + ' |');
  for (const row of body) {
    while (row.length < width) row.push('');
    out.push('| ' + row.slice(0, width).join(' | ') + ' |');
  }
  return out.join('\n');
}

/* ------------------------------------------------------------------ */
/* ตัวสร้าง Markdown                                                   */
/* ------------------------------------------------------------------ */

/**
 * @param {Array} pages  หน้าที่ผ่านการกรอง header/footer แล้ว
 * @param {object} settings
 * @param {object} stats  ผลจาก documentStats()
 * @returns {{markdown:string, headings:Array}}
 */
export function buildMarkdown(pages, settings, stats) {
  const sensitivity = settings.headingSensitivity || 'medium';
  const headingScale = buildHeadingScale(pages, stats, sensitivity);
  const blocks = [];
  const headings = [];

  let para = null;      // ย่อหน้าที่กำลังต่อบรรทัดอยู่
  let paraLine = null;  // บรรทัดสุดท้ายของย่อหน้า (ใช้ตัดสินว่าจะต่อหรือขึ้นย่อหน้าใหม่)
  let list = null;      // ลิสต์ที่กำลังสะสมอยู่

  const flushPara = () => {
    if (para && para.trim()) blocks.push({ type: 'para', text: para.trim() });
    para = null;
    paraLine = null;
  };
  const flushList = () => {
    if (list && list.items.length) blocks.push(list);
    list = null;
  };
  const flushAll = () => {
    flushPara();
    flushList();
  };

  for (const page of pages) {
    const lines = page.lines;

    if (page.ocrText) {
      flushAll();
      // หน้าที่ใช้ OCR ยังต้องอ้างอิงรูปภาพที่แตกออกมาได้
      for (const image of (page.images || []).slice().sort((a, b) => a.y - b.y)) {
        blocks.push({ type: 'image', image });
      }
      blocks.push({ type: 'para', text: page.ocrText.trim() });
      if (settings.pageMarkers) blocks.push({ type: 'rule', page: page.pageNumber });
      continue;
    }

    const tableGroups = settings.detectTables === false ? [] : detectTableGroups(lines, stats);
    const inTable = new Map();
    tableGroups.forEach((g, gi) => {
      for (let k = g.start; k <= g.end; k++) inTable.set(k, gi);
    });

    const pageImages = (page.images || []).slice().sort((a, b) => a.y - b.y);
    let imgIdx = 0;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // แทรกรูปภาพตามตำแหน่งแนวตั้งที่พบในหน้า
      while (imgIdx < pageImages.length && pageImages[imgIdx].y <= line.y) {
        flushAll();
        blocks.push({ type: 'image', image: pageImages[imgIdx] });
        imgIdx += 1;
      }

      /* ----- ตาราง ----- */
      if (inTable.has(i)) {
        const g = tableGroups[inTable.get(i)];
        if (i === g.start) {
          flushAll();
          const md = renderTable(lines.slice(g.start, g.end + 1), g.columns, Math.max(6, stats.bodySize * 0.6));
          if (md) blocks.push({ type: 'table', text: md });
          else for (let k = g.start; k <= g.end; k++) blocks.push({ type: 'para', text: escapeInline(lines[k].text) });
        }
        continue;
      }

      /* ----- หัวข้อ ----- */
      const level = headingLevelFor(line, headingScale, stats);
      if (level) {
        flushAll();
        const text = line.text.trim();
        blocks.push({ type: 'heading', level, text });
        headings.push({ level, text, page: page.pageNumber });
        continue;
      }

      /* ----- ลิสต์ ----- */
      const item = matchListItem(line.text);
      if (item) {
        flushPara();
        const indent = list ? Math.max(0, Math.round((line.x0 - list.baseX) / (stats.bodySize * 1.2))) : 0;
        if (!list || list.ordered !== item.ordered) {
          flushList();
          list = { type: 'list', ordered: item.ordered, items: [], baseX: line.x0 };
        }
        list.items.push({
          text: escapeInline(item.text),
          marker: item.marker,
          indent: Math.min(indent, 3),
          textX: line.segments[0].x0,
          contentX: line.x0 + estimateMarkerWidth(item.marker, line.size),
        });
        continue;
      }

      /* ----- บรรทัดต่อของลิสต์ ----- */
      if (list && list.items.length && settings.mergeParagraphs !== false) {
        const lastItem = list.items[list.items.length - 1];
        const prevLine = lines[i - 1];
        const closeEnough = prevLine && line.y - prevLine.y <= stats.lineGap * 1.8;
        if (closeEnough && line.x0 >= list.baseX + stats.bodySize * 0.4) {
          const glue = prevLine && prevLine.endsWithSpace ? ' ' : '';
          lastItem.text = joinWrapped(lastItem.text + glue, escapeInline(line.text));
          continue;
        }
      }

      /* ----- ย่อหน้า ----- */
      flushList();
      const prev = paraLine;
      if (para && prev && shouldMerge(prev, line, stats, settings)) {
        para = joinWrapped(prev.endsWithSpace ? para + ' ' : para, line.text);
      } else {
        flushPara();
        para = escapeInline(line.text);
      }
      paraLine = line;
    }

    while (imgIdx < pageImages.length) {
      flushAll();
      blocks.push({ type: 'image', image: pageImages[imgIdx] });
      imgIdx += 1;
    }

    if (settings.pageMarkers) {
      flushAll();
      blocks.push({ type: 'rule', page: page.pageNumber });
    } else if (!settings.mergeAcrossPages) {
      flushAll();
    }
  }

  flushAll();
  return { markdown: renderBlocks(blocks), headings, blocks };
}

function estimateMarkerWidth(marker, size) {
  return (marker.length + 1) * size * 0.5;
}

/** ตัดสินว่าบรรทัดถัดไปเป็นส่วนต่อของย่อหน้าเดิมหรือไม่ */
function shouldMerge(prev, line, stats, settings) {
  if (settings.mergeParagraphs === false) return false;
  const gap = line.y - prev.y;
  if (gap <= 0) return false;                               // ข้ามหน้า/คอลัมน์
  if (gap > stats.lineGap * 1.8) return false;              // เว้นบรรทัดชัดเจน
  if (Math.abs(line.size - prev.size) > 0.6) return false;  // เปลี่ยนขนาดฟอนต์
  // บรรทัดก่อนหน้าจบก่อนขอบขวามาก ๆ = จบย่อหน้าแล้ว
  const usable = stats.rightEdge - stats.leftMargin;
  if (usable > 0 && prev.x1 < stats.rightEdge - usable * 0.12) return false;
  // ย่อหน้าใหม่ที่ย่อหน้าแรกเข้าไป (first-line indent)
  if (line.x0 > prev.x0 + stats.bodySize * 1.2) return false;
  return true;
}

/** ตรวจว่าบรรทัดเป็นรายการ (bullet / ตัวเลข) หรือไม่ */
export function matchListItem(text) {
  const t = text.trim();
  let m = BULLET_RE.exec(t);
  if (m && m[2].trim()) return { ordered: false, marker: m[1], text: m[2].trim() };

  m = DASH_BULLET_RE.exec(t);
  if (m && m[2].trim() && m[2].trim().length > 1) return { ordered: false, marker: m[1], text: m[2].trim() };

  m = ORDERED_RE.exec(t);
  if (m && m[2].trim()) {
    // กันกรณี "A. Einstein said ..." ที่ไม่ใช่ลิสต์: ยอมรับเฉพาะตัวเลข หรือ ตัวอักษรเดี่ยวตามด้วยข้อความยาว
    const marker = m[1];
    if (/^[0-9๐-๙]+$/.test(marker) || m[2].trim().length > 3) {
      return { ordered: true, marker, text: m[2].trim() };
    }
  }
  return null;
}

/** ประกอบ block ทั้งหมดเป็นข้อความ Markdown */
function renderBlocks(blocks) {
  const out = [];
  for (const b of blocks) {
    switch (b.type) {
      case 'heading':
        out.push('#'.repeat(Math.min(6, b.level)) + ' ' + b.text);
        break;
      case 'para':
        out.push(b.text);
        break;
      case 'table':
        out.push(b.text);
        break;
      case 'rule':
        out.push(`<!-- หน้า ${b.page} -->`);
        break;
      case 'image':
        out.push(`![${b.image.alt || ''}](${b.image.path})`);
        break;
      case 'list': {
        const lines = [];
        let counter = 0;
        for (const item of b.items) {
          const pad = '  '.repeat(item.indent || 0);
          if (b.ordered) {
            counter += 1;
            const num = /^[0-9]+$/.test(item.marker) ? item.marker : String(counter);
            lines.push(`${pad}${num}. ${item.text}`);
          } else {
            lines.push(`${pad}- ${item.text}`);
          }
        }
        out.push(lines.join('\n'));
        break;
      }
      default:
        break;
    }
  }
  return out.join('\n\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}
