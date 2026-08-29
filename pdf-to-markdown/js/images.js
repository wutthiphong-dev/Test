/**
 * images.js — ดึงรูปภาพในหน้า PDF ออกมาเป็นไฟล์ PNG (ทำงานเฉพาะในเบราว์เซอร์)
 *
 * ใช้ operator list ของ pdf.js เพื่อรู้ว่ารูปถูกวางไว้ตรงไหน (ติดตาม transform matrix เอง)
 * แล้วแปลงข้อมูลภาพเป็น PNG ผ่าน canvas
 */
import { pdfjsLib } from './pdfjs.js';

const OPS = pdfjsLib.OPS;

function mul(m, n) {
  // m ถูกนำไปใช้ก่อน n (เหมือน CTM ของ PDF)
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

/** รอให้ pdf.js decode รูปเสร็จ (มี timeout กันค้าง) */
function getImageObject(page, objId, timeoutMs = 8000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (!done) {
        done = true;
        resolve(v);
      }
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      const store = objId.startsWith('g_') ? page.commonObjs : page.objs;
      store.get(objId, (obj) => {
        clearTimeout(timer);
        finish(obj);
      });
    } catch {
      clearTimeout(timer);
      finish(null);
    }
  });
}

/** สร้าง canvas ให้ได้ทั้งบนหน้าเว็บและใน Web Worker */
function createCanvas(width, height) {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function imageToCanvas(img) {
  const width = img.width;
  const height = img.height;
  if (!width || !height) return null;
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext('2d');

  const bitmap = img.bitmap || (typeof ImageBitmap !== 'undefined' && img instanceof ImageBitmap ? img : null);
  if (bitmap) {
    ctx.drawImage(bitmap, 0, 0);
    return canvas;
  }

  const data = img.data;
  if (!data) return null;
  const out = ctx.createImageData(width, height);
  const dst = out.data;

  if (img.kind === 1 || data.length === Math.ceil(width / 8) * height) {
    // ขาวดำ 1 บิตต่อพิกเซล
    const rowBytes = Math.ceil(width / 8);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const bit = (data[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1;
        const v = bit ? 255 : 0;
        const o = (y * width + x) * 4;
        dst[o] = dst[o + 1] = dst[o + 2] = v;
        dst[o + 3] = 255;
      }
    }
  } else if (img.kind === 2 || data.length === width * height * 3) {
    for (let i = 0, j = 0; i < data.length; i += 3, j += 4) {
      dst[j] = data[i];
      dst[j + 1] = data[i + 1];
      dst[j + 2] = data[i + 2];
      dst[j + 3] = 255;
    }
  } else if (data.length === width * height * 4) {
    dst.set(data);
  } else if (data.length === width * height) {
    for (let i = 0, j = 0; i < data.length; i++, j += 4) {
      dst[j] = dst[j + 1] = dst[j + 2] = data[i];
      dst[j + 3] = 255;
    }
  } else {
    return null;
  }
  ctx.putImageData(out, 0, 0);
  return canvas;
}

function canvasToBlob(canvas) {
  if (canvas.convertToBlob) return canvas.convertToBlob({ type: 'image/png' });
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
}

/**
 * สร้าง hook สำหรับดึงรูปภาพของแต่ละหน้า
 * @param {{baseName:string, minSize?:number, onLog?:Function}} opts
 */
export function createImageExtractor(opts) {
  const minSize = opts.minSize ?? 32;
  const seen = new Set();
  let counter = 0;

  return async function getImages(page, pageNumber, opList) {
    const viewport = page.getViewport({ scale: 1 });
    const results = [];
    if (!opList) return results;

    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const placements = [];

    for (let i = 0; i < opList.fnArray.length; i++) {
      const fn = opList.fnArray[i];
      const args = opList.argsArray[i];
      if (fn === OPS.save) {
        stack.push(ctm.slice());
      } else if (fn === OPS.restore) {
        ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      } else if (fn === OPS.transform) {
        ctm = mul(args, ctm);
      } else if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat) {
        placements.push({ objId: args[0], ctm: ctm.slice() });
      } else if (fn === OPS.paintInlineImageXObject) {
        placements.push({ inline: args[0], ctm: ctm.slice() });
      }
    }

    for (const place of placements) {
      const w = Math.abs(place.ctm[0]) || 0;
      const h = Math.abs(place.ctm[3]) || 0;
      if (w < minSize || h < minSize) continue;

      const img = place.inline || (await getImageObject(page, place.objId));
      if (!img) continue;
      if (place.objId) {
        const key = pageNumber + ':' + place.objId;
        if (seen.has(key)) continue;
        seen.add(key);
      }

      let canvas = null;
      try {
        canvas = imageToCanvas(img);
      } catch {
        canvas = null;
      }
      if (!canvas) continue;
      if (canvas.width < minSize || canvas.height < minSize) continue;

      const blob = await canvasToBlob(canvas);
      canvas.width = canvas.height = 0; // คายหน่วยความจำ
      if (!blob) continue;

      counter += 1;
      const name = `${opts.baseName}-p${pageNumber}-${counter}.png`;
      const yTop = viewport.height - (place.ctm[5] + Math.max(place.ctm[3], 0));
      results.push({
        page: pageNumber,
        y: yTop,
        name,
        path: 'images/' + name,
        alt: `รูปภาพหน้า ${pageNumber}`,
        blob,
        width: canvas.width,
        height: canvas.height,
      });
    }

    return results;
  };
}
