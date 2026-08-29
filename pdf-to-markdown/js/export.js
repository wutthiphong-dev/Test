/**
 * export.js — บันทึกผลลัพธ์: ดาวน์โหลดทีละไฟล์, รวมเป็น .zip, หรือเขียนลงโฟลเดอร์โดยตรง
 */

/** BOM ของ UTF-8 — ใส่ไว้ให้โปรแกรมบน Windows อ่านภาษาไทยได้ถูกต้อง */
const BOM = String.fromCharCode(0xfeff);

/** ทำชื่อไฟล์ให้ปลอดภัยกับทุกระบบปฏิบัติการ */
export function safeFileName(name) {
  const cleaned = String(name)
    .replace(/\.pdf$/i, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || 'document';
}

/** กันชื่อซ้ำภายในชุดเดียวกัน */
export function uniqueName(base, used) {
  let name = base;
  let n = 2;
  while (used.has(name)) {
    name = base + ' (' + n + ')';
    n += 1;
  }
  used.add(name);
  return name;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** ดาวน์โหลดข้อความเป็นไฟล์ .md */
export function downloadMarkdown(markdown, filename, withBom = true) {
  const parts = withBom ? [BOM, markdown] : [markdown];
  triggerDownload(new Blob(parts, { type: 'text/markdown;charset=utf-8' }), filename);
}

export function downloadBlob(blob, filename) {
  triggerDownload(blob, filename);
}

/** ตรวจว่าเบราว์เซอร์รองรับ File System Access API หรือไม่ */
export function supportsFileSystemAccess() {
  return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
}

/** ให้ผู้ใช้เลือกโฟลเดอร์ปลายทาง */
export async function pickDirectory() {
  if (!supportsFileSystemAccess()) throw new Error('เบราว์เซอร์นี้ไม่รองรับการเลือกโฟลเดอร์');
  return window.showDirectoryPicker({ mode: 'readwrite', id: 'pdf2md-output' });
}

async function writeFile(dirHandle, name, contents) {
  const handle = await dirHandle.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(contents);
  await writable.close();
}

/**
 * เขียนไฟล์ผลลัพธ์ทั้งหมดลงโฟลเดอร์ที่เลือกไว้
 * @param {FileSystemDirectoryHandle} dirHandle
 * @param {Array<{name:string, markdown:string, images?:Array}>} items
 */
export async function saveToDirectory(dirHandle, items, onProgress) {
  let written = 0;
  let imagesWritten = 0;
  for (const item of items) {
    await writeFile(dirHandle, item.name, new Blob([BOM, item.markdown], { type: 'text/markdown;charset=utf-8' }));
    written += 1;
    if (item.images && item.images.length) {
      const imagesDir = await dirHandle.getDirectoryHandle('images', { create: true });
      for (const img of item.images) {
        await writeFile(imagesDir, img.name, img.blob);
        imagesWritten += 1;
      }
    }
    onProgress && onProgress(written, items.length);
  }
  return { written, imagesWritten };
}

/** รวมผลลัพธ์เป็นไฟล์ .zip เดียว (ใช้ JSZip ที่ bundle ไว้) */
export async function buildZip(items, onProgress) {
  if (!window.JSZip) throw new Error('ไม่พบไลบรารี JSZip');
  const zip = new window.JSZip();
  for (const item of items) {
    zip.file(item.name, BOM + item.markdown);
    for (const img of item.images || []) {
      zip.file('images/' + img.name, img.blob);
    }
  }
  return zip.generateAsync(
    { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } },
    (meta) => onProgress && onProgress(meta.percent)
  );
}
