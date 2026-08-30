/**
 * สร้างไฟล์ PDF ตัวอย่างสำหรับใช้ทดสอบตัวแปลง
 *
 *   npm install pdfkit           (ติดตั้งชั่วคราว ไม่ได้เป็น dependency ของแอป)
 *   node test/make-fixtures.js
 *
 * ผลลัพธ์จะถูกเขียนลง test/fixtures/
 */
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');

const OUT = path.join(__dirname, 'fixtures');
fs.mkdirSync(OUT, { recursive: true });

const THAI_REGULAR = '/usr/share/fonts/opentype/tlwg/Loma.otf';
const THAI_BOLD = '/usr/share/fonts/opentype/tlwg/Loma-Bold.otf';

function write(doc, file) {
  return new Promise((resolve) => {
    const stream = fs.createWriteStream(path.join(OUT, file));
    doc.pipe(stream);
    stream.on('finish', resolve);
    doc.end();
  });
}

/* ---------- เอกสารภาษาอังกฤษ: หัวข้อ / ลิสต์ / ตาราง / header-footer ซ้ำ ---------- */
async function makeEnglish() {
  const doc = new PDFDocument({ size: 'A4', margin: 56, autoFirstPage: false });
  const TOTAL = 4;
  let pageNo = 0;

  const chrome = () => {
    pageNo += 1;
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.save();
    doc.font('Helvetica').fontSize(9).fillColor('#444444');
    doc.text('Acme Handbook — Internal Draft', 56, 28, { width: 483, lineBreak: false });
    doc.text('© 2026 Acme Corporation', 56, 790, { width: 300, lineBreak: false });
    doc.text(`Page ${pageNo} of ${TOTAL}`, 400, 790, { width: 139, align: 'right', lineBreak: false });
    doc.restore();
    doc.page.margins.bottom = bottom;
    doc.fillColor('#000000');
    doc.x = 56;
    doc.y = 64;
  };

  const h = (text, size) => {
    doc.moveDown(0.6);
    doc.font('Helvetica-Bold').fontSize(size).text(text, { width: 483 });
    doc.moveDown(0.35);
  };
  const p = (text) => {
    doc.font('Helvetica').fontSize(11).text(text, { width: 483, align: 'left', lineGap: 2 });
    doc.moveDown(0.5);
  };
  const bullets = (items) => {
    doc.font('Helvetica').fontSize(11);
    items.forEach((t) => {
      doc.text('•  ' + t, { width: 455, indent: 14, lineGap: 2 });
    });
    doc.moveDown(0.5);
  };
  const numbered = (items) => {
    doc.font('Helvetica').fontSize(11);
    items.forEach((t, i) => {
      doc.text(`${i + 1}.  ${t}`, { width: 455, indent: 14, lineGap: 2 });
    });
    doc.moveDown(0.5);
  };
  const table = (rows, cols) => {
    const y0 = doc.y + 4;
    rows.forEach((row, r) => {
      doc.font(r === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(10);
      row.forEach((cell, c) => {
        doc.text(String(cell), cols[c], y0 + r * 18, { width: 150, lineBreak: false });
      });
    });
    doc.y = y0 + rows.length * 18 + 10;
    doc.x = 56;
  };

  doc.on('pageAdded', chrome);

  doc.addPage();
  h('Chapter 1: Getting Started', 22);
  p('This handbook explains how the Acme deployment pipeline works. It is written for engineers who have already completed the onboarding checklist and have access to the staging environment.');
  h('1.1 Installing the toolchain', 16);
  p('The toolchain ships as a single archive. Download it from the internal mirror, verify the checksum, and extract it into a directory that is on your PATH. The installer does not require administrator privileges on any supported platform.');
  bullets([
    'Download the archive for your operating system from the internal mirror.',
    'Verify the SHA-256 checksum before extracting anything.',
    'Extract the archive into a directory that already exists on your PATH.',
  ]);
  h('1.2 First run', 14);
  p('Run the command below to confirm that everything is wired up correctly. The first invocation creates a configuration directory in your home folder and prints a short summary of the detected environment.');
  numbered([
    'Open a new terminal so that the updated PATH is picked up.',
    'Run acme doctor and read the diagnostics report carefully.',
    'Fix anything that the report marks as an error before continuing.',
  ]);

  doc.addPage();
  h('Chapter 2: Environments', 22);
  p('Acme runs three long-lived environments. Each one is provisioned from the same set of modules, but the sizing parameters and the retention windows are deliberately different so that a mistake in one tier cannot cascade into the next.');
  h('2.1 Comparison table', 16);
  table(
    [
      ['Environment', 'Replicas', 'Retention'],
      ['Development', '1', '3 days'],
      ['Staging', '3', '14 days'],
      ['Production', '12', '400 days'],
    ],
    [56, 240, 400]
  );
  p('Retention windows are enforced by a nightly job. If a job fails twice in a row the on-call engineer receives a page, because silent data loss is much more expensive than a false alarm.');
  h('2.2 Access control', 14);
  p('Access is granted per environment and reviewed every quarter. Nobody keeps standing write access to production; elevated permissions are requested through the internal portal and expire automatically after eight hours.');

  doc.addPage();
  h('Chapter 3: Troubleshooting', 22);
  p('Most incidents fall into a small number of categories. Before escalating, work through the checklist in this chapter, because roughly two thirds of reported problems are resolved by the first three steps alone.');
  bullets([
    'Check the status page before assuming the problem is local to your machine.',
    'Re-run the failing command with the verbose flag enabled.',
    'Collect the diagnostics bundle and attach it to the incident ticket.',
  ]);
  h('3.1 Known issues', 16);
  p('A small number of issues are known and already tracked. They are listed here so that you do not spend time reproducing something that the platform team is already working on.');
  p('The synchronisation service occasionally reports a spurious conflict when two clients write to the same key within the same millisecond. The conflict is harmless and the next successful write clears it.');

  doc.addPage();
  h('Appendix A: Glossary', 22);
  p('The terms below appear throughout the handbook and are used with a specific meaning that may differ from their meaning elsewhere in the industry.');
  bullets([
    'Artifact: an immutable build output that is addressed by its content hash.',
    'Promotion: copying an artifact from one environment to the next without rebuilding it.',
    'Rollback: pointing an environment back at the previously promoted artifact.',
  ]);
  p('Anything that is not defined here follows the definitions in the platform glossary, which is maintained separately and updated more frequently than this handbook.');

  await write(doc, 'sample-en.pdf');
}

/* ---------- เอกสารภาษาไทย: สร้างด้วย pdf-lib เพื่อให้ ToUnicode ถูกต้อง ---------- */
/*
 * หมายเหตุ: pdfkit สร้าง ToUnicode ของฟอนต์ไทยได้ไม่ครบ (สระ/วรรณยุกต์บางตัวหาย)
 * จึงใช้ pdf-lib + แก้ตาราง ToUnicode จากชื่อ glyph (uniXXXX.alt -> U+XXXX) แทน
 * เพื่อให้ไฟล์ตัวอย่างสะท้อนไฟล์ไทยที่ถูกต้องจริง ๆ
 */
const THAI_FONT_CANDIDATES = [
  '/usr/share/fonts/truetype/sarabun/Sarabun_400Regular.ttf',
  '/usr/share/fonts/truetype/thai/Sarabun-Regular.ttf',
  '/usr/share/fonts/truetype/tlwg/Garuda.ttf',
];
const THAI_FONT_BOLD_CANDIDATES = [
  '/usr/share/fonts/truetype/sarabun/Sarabun_700Bold.ttf',
  '/usr/share/fonts/truetype/thai/Sarabun-Bold.ttf',
  '/usr/share/fonts/truetype/tlwg/Garuda-Bold.ttf',
];

function firstExisting(list) {
  return list.find((f) => fs.existsSync(f));
}

/**
 * แก้ตาราง ToUnicode: รวม glyph ทุกตัวที่ใช้จริงในเอกสาร (รวม glyph รูปแปรที่ได้จาก GSUB)
 * แล้วตั้ง codePoints จากชื่อ glyph (uni0E48.narrow -> U+0E48) เพื่อให้สกัดข้อความออกมาถูกต้อง
 */
function fixToUnicode(embeddedFont, texts) {
  const emb = embeddedFont.embedder;
  if (!emb || !emb.glyphCache) return;
  const byId = new Map();
  for (const g of emb.glyphCache.access()) byId.set(g.id, g);
  for (const t of texts) {
    for (const g of emb.font.layout(t, emb.fontFeatures).glyphs) {
      if (!byId.has(g.id)) byId.set(g.id, g);
    }
  }
  for (const g of byId.values()) {
    const m = /^uni([0-9A-Fa-f]{4})/.exec(g.name || '');
    if (m) g.codePoints = [parseInt(m[1], 16)];
  }
  emb.glyphCache.value = [...byId.values()].sort((a, b) => a.id - b.id);
}

/**
 * @param {{fixEncoding?:boolean, out?:string}} [options]
 *   fixEncoding=false จะได้ไฟล์ที่ ToUnicode เพี้ยน (สระ/วรรณยุกต์กลายเป็นอักขระแปลก ๆ)
 *   ซึ่งเป็นอาการจริงของ PDF ภาษาไทยจำนวนมาก ใช้ทดสอบตัวสแกนจุดปัญหาและการแก้ด้วย AI
 */
async function makeThai(options = {}) {
  const fixEncoding = options.fixEncoding !== false;
  const outName = options.out || 'sample-th.pdf';
  const regularPath = firstExisting(THAI_FONT_CANDIDATES);
  const boldPath = firstExisting(THAI_FONT_BOLD_CANDIDATES) || regularPath;
  if (!regularPath) {
    console.warn('ข้ามไฟล์ตัวอย่างภาษาไทย: ไม่พบฟอนต์ไทยในเครื่อง');
    return;
  }
  const { PDFDocument } = require('pdf-lib');
  const fontkit = require('@pdf-lib/fontkit');

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const regular = await doc.embedFont(fs.readFileSync(regularPath), { subset: false });
  const bold = await doc.embedFont(fs.readFileSync(boldPath), { subset: false });
  const drawn = [];
  const drawText = (target, text, opts) => {
    drawn.push(text);
    target.drawText(text, opts);
  };

  const W = 595.28;
  const H = 841.89;
  const LEFT = 56;
  const RIGHT = 56;
  const MAX = W - LEFT - RIGHT;
  const TOTAL_PAGES = 3;

  let page = null;
  let y = 0;
  let pageNo = 0;

  const newPage = () => {
    page = doc.addPage([W, H]);
    pageNo += 1;
    // header / footer ซ้ำทุกหน้า
    drawText(page, 'คู่มือการใช้งานระบบคลังสินค้า — ฉบับร่างภายใน', {
      x: LEFT, y: H - 34, size: 9, font: regular,
    });
    drawText(page, 'หน้า ' + pageNo + ' / ' + TOTAL_PAGES, { x: W / 2 - 24, y: 30, size: 9, font: regular });
    drawText(page, 'สงวนลิขสิทธิ์ บริษัท ตัวอย่าง จำกัด', { x: LEFT, y: 30, size: 9, font: regular });
    y = H - 72;
  };

  /** ตัดบรรทัด: ภาษาไทยตัดกลางคำได้ (เหมือนที่โปรแกรมจัดหน้าจริงทำ) */
  const wrap = (text, font, size) => {
    const lines = [];
    let line = '';
    for (const ch of text) {
      const test = line + ch;
      if (font.widthOfTextAtSize(test, size) > MAX && line) {
        lines.push(line);
        line = ch === ' ' ? '' : ch;
      } else {
        line = test;
      }
    }
    if (line.trim()) lines.push(line);
    return lines;
  };

  const draw = (text, { size = 12, font = regular, gapBefore = 0, gapAfter = 6, indent = 0 } = {}) => {
    y -= gapBefore;
    for (const line of wrap(text, font, size)) {
      if (y < 70) newPage();
      drawText(page, line, { x: LEFT + indent, y, size, font });
      y -= size * 1.55;
    }
    y -= gapAfter;
  };

  const h = (text, size) => draw(text, { size, font: bold, gapBefore: 10, gapAfter: 8 });
  const p = (text) => draw(text, { size: 12, gapAfter: 8 });
  const bullets = (items) => {
    for (const it of items) draw('•  ' + it, { size: 12, gapAfter: 2, indent: 14 });
    y -= 6;
  };
  const numbered = (items) => {
    items.forEach((it, i) => draw(`${i + 1}.  ${it}`, { size: 12, gapAfter: 2, indent: 14 }));
    y -= 6;
  };
  const table = (rows, xs) => {
    y -= 4;
    for (const row of rows) {
      row.forEach((cell, i) => drawText(page, cell, { x: LEFT + xs[i], y, size: 11, font: regular }));
      y -= 20;
    }
    y -= 8;
  };

  newPage();
  h('บทที่ 1 ภาพรวมระบบ', 22);
  p('ระบบคลังสินค้าถูกออกแบบมาเพื่อให้พนักงานหน้าคลังสามารถตรวจสอบจำนวนสินค้าคงเหลือได้ทันที โดยไม่ต้องรอให้ฝ่ายบัญชีปิดรอบก่อน ข้อมูลทั้งหมดจะถูกบันทึกไว้ในเครื่องของท่านเอง ไม่มีการส่งข้อมูลออกไปยังเซิร์ฟเวอร์ภายนอกแต่อย่างใด');
  h('1.1 ส่วนประกอบหลัก', 16);
  bullets([
    'หน้าจอรับสินค้า ใช้สำหรับบันทึกของที่เข้าคลังในแต่ละวัน',
    'หน้าตัดสินค้า ใช้สำหรับจ่ายของออกจากคลังไปยังหน้าร้าน',
    'รายงานคงเหลือ สรุปยอดคงเหลือรายวันและรายเดือน',
  ]);
  h('1.1.1 สิทธิ์การใช้งาน', 13.5);
  p('ผู้ใช้แต่ละคนจะได้รับสิทธิ์ตามหน้าที่ของตนเอง หัวหน้าคลังสามารถแก้ไขข้อมูลย้อนหลังได้ ส่วนพนักงานทั่วไปทำได้เพียงบันทึกรายการใหม่เท่านั้น หากต้องการสิทธิ์เพิ่มเติมให้ติดต่อผู้ดูแลระบบ');

  newPage();
  h('บทที่ 2 การตรวจนับสต็อก', 22);
  p('การตรวจนับสต็อกควรทำอย่างน้อยเดือนละหนึ่งครั้ง และควรบันทึกผลต่างทุกครั้งเพื่อให้สามารถย้อนกลับไปดูประวัติได้ภายหลัง หากพบผลต่างเกินร้อยละสามให้แจ้งหัวหน้าคลังทันที');
  h('2.1 ขั้นตอนการนับ', 16);
  numbered([
    'พิมพ์รายการสินค้าทั้งหมดในชั้นวางออกมาก่อน',
    'นับทีละชั้นแล้วบันทึกจำนวนลงในแบบฟอร์ม',
    'นำตัวเลขที่ได้มาเปรียบเทียบกับยอดในระบบ',
  ]);
  h('2.2 ตารางรอบการนับ', 16);
  table(
    [
      ['ประเภทสินค้า', 'รอบการนับ', 'ผู้รับผิดชอบ'],
      ['ของสด', 'ทุกวัน', 'พนักงานคลัง'],
      ['ของแห้ง', 'ทุกสัปดาห์', 'หัวหน้าคลัง'],
      ['อุปกรณ์สำนักงาน', 'ทุกเดือน', 'ฝ่ายจัดซื้อ'],
    ],
    [0, 190, 330]
  );

  newPage();
  h('ภาคผนวก ก คำศัพท์', 22);
  p('คำศัพท์ที่ใช้ในคู่มือชุดนี้อ้างอิงตามมาตรฐานกลางของบริษัท หากมีข้อสงสัยให้ติดต่อทีมงานคลังสินค้าโดยตรง ทีมงานจะปรับปรุงเอกสารฉบับนี้ทุกไตรมาส');
  bullets([
    'สต็อก หมายถึง จำนวนสินค้าคงเหลือที่นับได้จริงในคลัง',
    'ผลต่าง หมายถึง ส่วนต่างระหว่างยอดในระบบกับยอดที่นับได้',
  ]);

  if (fixEncoding) {
    fixToUnicode(regular, drawn);
    fixToUnicode(bold, drawn);
  }
  fs.writeFileSync(path.join(OUT, outName), await doc.save());
}

/* ---------- เอกสารที่เป็นภาพสแกน (ไม่มี text layer) ---------- */
/* ใช้ภาพหน้าเอกสารที่เตรียมไว้ (test/fixtures/scanned-page.png) ฝังลงเป็นหน้า PDF
   เพื่อให้ทดสอบทั้งการเตือน "อาจเป็นไฟล์สแกน", โหมด OCR และการแตกรูปภาพได้ */
async function makeScanned() {
  const { PDFDocument } = require('pdf-lib');
  const imgPath = path.join(OUT, 'scanned-page.png');
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  if (fs.existsSync(imgPath)) {
    const png = await doc.embedPng(fs.readFileSync(imgPath));
    page.drawImage(png, { x: 0, y: 0, width: 595.28, height: 841.89 });
  } else {
    console.warn('ไม่พบ scanned-page.png — สร้างหน้าสแกนแบบกราฟิกแทน');
    for (let i = 0; i < 18; i++) {
      page.drawRectangle({ x: 70, y: 750 - i * 26, width: 200 + ((i * 97) % 260), height: 9 });
    }
  }
  fs.writeFileSync(path.join(OUT, 'sample-scanned.pdf'), await doc.save());
}

/* ---------- เอกสารขนาดใหญ่ (200 หน้า) สำหรับทดสอบคิว/ยกเลิก/หน่วยความจำ ---------- */
/* ไฟล์นี้ไม่ได้ commit ไว้ (ดู .gitignore) — สร้างใหม่ได้ด้วย npm run fixtures */
async function makeLarge() {
  const doc = new PDFDocument({ size: 'A4', margin: 56, autoFirstPage: false });
  const PAGES = 200;
  let pageNo = 0;
  doc.on('pageAdded', () => {
    pageNo += 1;
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(9).fillColor('#555555');
    doc.text('Large Sample Document — Performance Test', 56, 28, { width: 483, lineBreak: false });
    doc.text('Page ' + pageNo + ' of ' + PAGES, 56, 790, { width: 483, align: 'right', lineBreak: false });
    doc.fillColor('#000000');
    doc.page.margins.bottom = bottom;
    doc.x = 56;
    doc.y = 64;
  });
  for (let i = 1; i <= PAGES; i++) {
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(18).text('Section ' + i, { width: 483 });
    doc.moveDown(0.4);
    doc.font('Helvetica').fontSize(11);
    for (let k = 0; k < 6; k++) {
      doc.text(
        'Paragraph ' + (k + 1) + ' of section ' + i + '. This filler text exists so that the document has a ' +
        'realistic amount of content on every page, which makes the queue, the progress bars and the ' +
        'cancel button behave the way they would with a real book-sized PDF file.',
        { width: 483, lineGap: 2 }
      );
      doc.moveDown(0.4);
    }
  }
  await write(doc, 'sample-large.pdf');
}

/* ---------- เอกสารไทยที่ "ช่องว่างเพี้ยน" (ตัวสกัดข้อความเดาระยะห่างผิด) ---------- */
/* จำลองอาการจริงจากผู้ใช้: "ท าไม" และ "แ ต ก ต่ า ง กั น ..." */
async function makeThaiSpaced() {
  const regularPath = firstExisting(THAI_FONT_CANDIDATES);
  if (!regularPath) {
    console.warn('ข้ามไฟล์ตัวอย่างช่องว่างเพี้ยน: ไม่พบฟอนต์ไทยในเครื่อง');
    return;
  }
  const { PDFDocument } = require('pdf-lib');
  const fontkit = require('@pdf-lib/fontkit');
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fs.readFileSync(regularPath), { subset: false });
  const drawn = [];
  const page = doc.addPage([595.28, 841.89]);

  const lines = [
    'บทที่ 1 ปัญหาช่องว่างจากการสกัดข้อความ',
    'ท าไมเอกสารบางไฟล์จึงมีช่องว่างแทรกกลางคำ',
    'สาเหตุมาจากการเดาระยะห่างของตัวอักษรผิดพลาด',
    'ตัวอย่างเช่นข้อความชุดนี้ที่ถูกเว้นวรรคทีละตัว',
    'แ ต ก ต่ า ง กั น ไ ป ม า ส ร้ า ง ค่ า ย ก ล',
    'ท่ านจะเห็นว่าบางคำมีช่องว่างคั่นระหว่างพยัญชนะกับสระ',
    'ย่อหน้านี้ถูกต้องอยู่แล้ว ไม่ควรถูกแก้ไขโดยไม่จำเป็น',
    'ของใช้ต่าง ๆ ในคลังสินค้า มีทั้งของสดและของแห้ง',
  ];
  let y = 770;
  for (const line of lines) {
    drawn.push(line);
    page.drawText(line, { x: 56, y, size: 14, font });
    y -= 34;
  }
  fixToUnicode(font, drawn);
  fs.writeFileSync(path.join(OUT, 'sample-th-spaced.pdf'), await doc.save());
}

/* ---------- เอกสารที่ "ตัวอักษรตกหล่นแบบเงียบ" และมี □ (สำหรับ Tier 2/3) ---------- */
/*
 * จำลอง PDF แบบ "ภาพ + ชั้นข้อความที่มองไม่เห็น" ซึ่งเป็นโครงสร้างเดียวกับไฟล์สแกนที่ผ่าน OCR มา
 *   • ภาพ (dropped-page.png) คือหน้าที่มองเห็นจริง — ตัวอักษรครบทุกตัว OCR อ่านได้
 *   • ชั้นข้อความ (opacity 0) คือสิ่งที่สกัดออกมาได้ — จงใจให้บางตัวอักษรหายไป
 * ผลคือช่วงข้อความหนึ่ง ๆ "กว้างกว่าจำนวนตัวอักษรที่สกัดได้" ซึ่งเป็นสัญญาณที่ Tier 2 ใช้จับ
 * และมีอีกบรรทัดที่ตัวอักษรกลายเป็น □ สำหรับทดสอบอีกทางหนึ่ง
 */
async function makeDroppedGlyphs() {
  const regularPath = firstExisting(THAI_FONT_CANDIDATES);
  const boldPath = firstExisting(THAI_FONT_BOLD_CANDIDATES) || regularPath;
  const imagePath = path.join(OUT, 'dropped-page.png');
  if (!regularPath || !fs.existsSync(imagePath)) {
    console.warn('ข้ามไฟล์ตัวอย่างตัวอักษรตกหล่น: ต้องมีฟอนต์ไทยและไฟล์ dropped-page.png');
    return;
  }
  const { PDFDocument } = require('pdf-lib');
  const fontkit = require('@pdf-lib/fontkit');

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fs.readFileSync(regularPath), { subset: false });
  const bold = await doc.embedFont(fs.readFileSync(boldPath), { subset: false });
  const png = await doc.embedPng(fs.readFileSync(imagePath));

  const W = 595.28;
  const H = 841.89;
  const SCALE = W / 1240; // ภาพถูกเรนเดอร์ที่ความกว้าง 1240 px
  const page = doc.addPage([W, H]);
  page.drawImage(png, { x: 0, y: 0, width: W, height: H });

  const drawn = [];
  /** วาดชั้นข้อความที่มองไม่เห็นทับตำแหน่งเดิมของภาพ */
  const layer = (topPx, sizePx, parts, useBold = false) => {
    const size = sizePx * SCALE;
    const baselinePx = topPx + sizePx * 0.8;
    const y = H - baselinePx * SCALE;
    const usedFont = useBold ? bold : font;
    let x = 100 * SCALE;
    for (const part of parts) {
      if (part.gap) {
        // เว้นระยะไว้เท่ากับความกว้างของตัวอักษรที่ "หายไป" (ตัวอักษรยังอยู่ในภาพ)
        x += usedFont.widthOfTextAtSize(part.gap, size);
        continue;
      }
      drawn.push(part.text);
      page.drawText(part.text, { x, y, size, font: usedFont, opacity: 0 });
      x += usedFont.widthOfTextAtSize(part.text, size);
    }
  };

  // บรรทัดปกติ (ไม่มีปัญหา)
  layer(180, 46, [{ text: 'รายงานตรวจนับสินค้าประจำเดือน' }], true);
  layer(300, 36, [{ text: 'The total price is 1250 baht per item.' }]);
  // ตัวอักษร "ri" ในคำว่า printer หายไปเงียบ ๆ (ภาพยังมีครบ)
  layer(380, 36, [{ text: 'The p' }, { gap: 'ri' }, { text: 'nter is ready for the next report.' }]);
  layer(460, 36, [{ text: 'ราคาสินค้ารวมทั้งหมดคือหนึ่งพันบาท' }]);
  // "กลุ่ม" -> "ุ่ม" (ก และ ล หายไป)
  layer(540, 36, [{ text: 'ยอดคงเหลือของสินค้า' }, { gap: 'กล' }, { text: 'ุ่มนี้ยังไม่ครบ' }]);
  // ตัวอักษรกลายเป็น □
  layer(620, 36, [{ text: 'พนักงานคลังตรวจนับ□ินค้าทุก□ัปดาห์' }]);
  layer(700, 36, [{ text: 'บรรทัดสุดท้ายนี้ถูกต้องทุกตัวอักษร' }]);

  fixToUnicode(font, drawn);
  fixToUnicode(bold, drawn);
  fs.writeFileSync(path.join(OUT, 'sample-th-dropped.pdf'), await doc.save());
}

/* ---------- เอกสารไทยที่ ToUnicode ชี้ไปที่ Private Use Area ของฟอนต์ ---------- */
/*
 * จำลองอาการจริงจากผู้ใช้: ฟอนต์ตระกูล Angsana/Cordia เก็บรูปแปรของวรรณยุกต์ไว้ใน U+F700–U+F71A
 * พอสกัดข้อความออกมาจึงกลายเป็นกล่องสี่เหลี่ยมเต็มไปหมด ทั้งที่ตัวอักษรจริงถูกต้อง
 */
async function makeThaiPua() {
  const regularPath = firstExisting(THAI_FONT_CANDIDATES);
  if (!regularPath) {
    console.warn('ข้ามไฟล์ตัวอย่าง PUA: ไม่พบฟอนต์ไทยในเครื่อง');
    return;
  }
  const { PDFDocument } = require('pdf-lib');
  const fontkit = require('@pdf-lib/fontkit');
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fs.readFileSync(regularPath), { subset: false });
  const page = doc.addPage([595.28, 841.89]);

  const lines = [
    'บทที่ 351 วานรขาวลากดาบ คำพูดของวิญญูชน',
    'บนเส้นทางของชีวิตคน มักจะต้องเจอฝนกระหน่ำลมพัดแรง',
    'นี่เป็นการที่สวรรค์กำลังบอกเตือนคนบนโลกว่า',
    'พวกเจ้าอาศัยอยู่ใต้ชายคาของคนอื่นก็จงก้มหน้ายอมรับ',
    'อาจารย์ฝึกยุทธ์นั่งอยู่ข้างโต๊ะหิน ถือกระเป๋าใบเล็ก',
    'เขาเปิดปากพูดด้วยน้ำเสียงเย็นชาว่าจะปกป้องภูเขาลูกนี้',
  ];
  let y = 760;
  for (const line of lines) {
    page.drawText(line, { x: 56, y, size: 16, font });
    y -= 40;
  }

  // ชี้ ToUnicode ของวรรณยุกต์/สระบนไปที่ PUA เหมือนที่ฟอนต์ไทยหลายตัวทำ
  const toPua = { 0x0e48: 0xf70a, 0x0e49: 0xf70b, 0x0e4a: 0xf70c, 0x0e4b: 0xf70d,
                  0x0e4c: 0xf70e, 0x0e47: 0xf712, 0x0e31: 0xf710 };
  const emb = font.embedder;
  const byId = new Map();
  for (const g of emb.glyphCache.access()) byId.set(g.id, g);
  // ต้องรวม glyph รูปแปรที่ได้จาก GSUB ด้วย ไม่งั้นจะไม่มีรายการใน ToUnicode
  for (const line of lines) {
    for (const g of emb.font.layout(line, emb.fontFeatures).glyphs) if (!byId.has(g.id)) byId.set(g.id, g);
  }
  for (const g of byId.values()) {
    const m = /^uni([0-9A-Fa-f]{4})/.exec(g.name || '');
    if (!m) continue;
    const cp = parseInt(m[1], 16);
    g.codePoints = [toPua[cp] !== undefined ? toPua[cp] : cp];
  }
  emb.glyphCache.value = [...byId.values()].sort((a, b) => a.id - b.id);
  fs.writeFileSync(path.join(OUT, 'sample-th-pua.pdf'), await doc.save());
}

/* ---------- ไฟล์เสีย (ตัดกลางไฟล์) สำหรับทดสอบว่าคิวไม่หยุดทั้งหมด ---------- */
function makeBroken() {
  const src = fs.readFileSync(path.join(OUT, 'sample-en.pdf'));
  fs.writeFileSync(path.join(OUT, 'sample-broken.pdf'), src.subarray(0, 1800));
}

/* ---------- เอกสารหนักมาก (~4,000 หน้า) สำหรับทดสอบว่าแอปไม่ค้าง ---------- */
/* ไฟล์นี้ไม่ได้ commit ไว้ — สร้างด้วย: node test/make-fixtures.js --huge */
async function makeHuge() {
  const PAGES = parseInt(process.env.HUGE_PAGES || '4000', 10);
  const doc = new PDFDocument({ size: 'A4', margin: 56, autoFirstPage: false });
  let pageNo = 0;
  doc.on('pageAdded', () => {
    pageNo += 1;
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('Helvetica').fontSize(9).fillColor('#555555');
    doc.text('Very Large Sample Book', 56, 28, { width: 483, lineBreak: false });
    doc.text('Page ' + pageNo + ' of ' + PAGES, 56, 790, { width: 483, align: 'right', lineBreak: false });
    doc.fillColor('#000000');
    doc.page.margins.bottom = bottom;
    doc.x = 56;
    doc.y = 64;
  });

  const spaced = 'แ ต ก ต่ า ง กั น ไ ป ม า ส ร้ า ง ค่ า ย ก ล';
  const thaiFont = firstExisting(THAI_FONT_CANDIDATES);
  if (thaiFont) doc.registerFont('thai', thaiFont);
  for (let i = 1; i <= PAGES; i++) {
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(16).text('Chapter ' + i, { width: 483 });
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(11);
    for (let k = 0; k < 5; k++) {
      doc.text(
        'Paragraph ' + (k + 1) + ' of chapter ' + i + '. ' +
        'Filler text that keeps every page realistically full so that timing, memory use and ' +
        'the responsiveness of the interface are all exercised the way a real book would exercise them.',
        { width: 483, lineGap: 2 }
      );
      doc.moveDown(0.3);
    }
    // หน้าที่ "ผิดปกติ" แทรกเป็นระยะ เพื่อทดสอบกฎทำความสะอาดและหน้าที่หนักกว่าปกติ
    if (i % 500 === 0) {
      doc.moveDown(0.5);
      doc.font('Helvetica').fontSize(11).text('Thai spacing artifact sample below:', { width: 483 });
      if (thaiFont) {
        doc.font('thai').fontSize(12);
        for (let k = 0; k < 20; k++) doc.text(spaced, { width: 483 });
        doc.font('Helvetica').fontSize(11);
      }
    }
    if (i % 997 === 0) {
      // หน้าที่มี text item ย่อย ๆ จำนวนมาก
      for (let k = 0; k < 400; k++) {
        doc.text(String(k % 10), 56 + (k % 40) * 12, 300 + Math.floor(k / 40) * 12, { lineBreak: false });
      }
    }
  }
  await write(doc, 'sample-huge.pdf');
}

(async () => {
  await makeEnglish();
  await makeThai();
  await makeThai({ fixEncoding: false, out: 'sample-th-broken.pdf' });
  await makeThaiSpaced();
  await makeDroppedGlyphs();
  await makeThaiPua();
  await makeScanned();
  makeBroken();
  if (process.argv.includes('--large')) await makeLarge();
  if (process.argv.includes('--huge')) await makeHuge();
  console.log('เขียนไฟล์ตัวอย่างไว้ที่', OUT);
})();
