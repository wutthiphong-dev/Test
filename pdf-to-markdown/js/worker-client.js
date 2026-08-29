/**
 * worker-client.js — ฝั่งหน้าเว็บที่คุย Web Worker
 *
 * แยกเป็นสองแบบ
 *   • งานแปลง PDF  — worker ใหม่ต่อหนึ่งไฟล์ ยกเลิกได้ทันทีด้วย terminate()
 *   • งานข้อความ    — worker ตัวเดียวใช้ร่วมกัน (สแกนจุดปัญหา / ทำความสะอาดข้อความ)
 */

const WORKER_URL = new URL('./convert-worker.js', import.meta.url);

function newWorker() {
  return new Worker(WORKER_URL, { type: 'module' });
}

export class CancelledError extends Error {
  constructor(message = 'ยกเลิกโดยผู้ใช้') {
    super(message);
    this.name = 'CancelledError';
    this.cancelled = true;
  }
}

/**
 * เริ่มแปลงไฟล์หนึ่งไฟล์ใน worker ของตัวเอง
 *
 * @param {File|Blob} file
 * @param {object} settings
 * @param {{onProgress?:Function, onLog?:Function, onOpened?:Function, stallMs?:number}} handlers
 * @returns {{promise:Promise<object>, cancel:(reason?:string)=>void, isRunning:()=>boolean}}
 */
export function runConversion(file, settings, handlers = {}) {
  const worker = newWorker();
  const stallMs = handlers.stallMs || 45000;
  let settled = false;
  let lastBeat = Date.now();
  let stallTimer = null;
  let warnedStall = false;
  let rejectRun = null;

  const stop = () => {
    clearInterval(stallTimer);
    try {
      worker.terminate();
    } catch {
      /* ไม่เป็นไร */
    }
  };

  const promise = new Promise((resolve, reject) => {
    rejectRun = reject;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      stop();
      fn(value);
    };

    worker.onmessage = (event) => {
      const msg = event.data || {};
      lastBeat = Date.now();
      switch (msg.type) {
        case 'progress':
          handlers.onProgress && handlers.onProgress(msg);
          break;
        case 'log':
          handlers.onLog && handlers.onLog(msg.level, msg.message);
          break;
        case 'opened':
          handlers.onOpened && handlers.onOpened(msg.numPages);
          break;
        case 'done':
          finish(resolve, msg);
          break;
        case 'error': {
          const err = new Error(msg.message || 'เกิดข้อผิดพลาดใน worker');
          if (msg.name) err.name = msg.name;
          finish(reject, err);
          break;
        }
        default:
          break;
      }
    };

    worker.onerror = (event) => {
      finish(reject, new Error('worker ล้มเหลว: ' + (event.message || 'ไม่ทราบสาเหตุ')));
    };

    // เฝ้าดูว่ายังขยับอยู่ไหม — ถ้าเงียบนานผิดปกติให้เตือนผู้ใช้ว่ากดยกเลิกได้
    stallTimer = setInterval(() => {
      if (settled) return;
      const idle = Date.now() - lastBeat;
      if (idle > stallMs && !warnedStall) {
        warnedStall = true;
        handlers.onLog &&
          handlers.onLog(
            'warn',
            'ไม่มีความคืบหน้ามา ' + Math.round(idle / 1000) +
              ' วินาที — กดปุ่มยกเลิกเพื่อหยุดได้ทันที (หน้าเว็บยังใช้งานได้ปกติ)'
          );
      }
      if (idle < stallMs) warnedStall = false;
    }, 5000);

    worker.postMessage({ type: 'convert', id: 1, file, settings });
  });

  return {
    promise,
    isRunning: () => !settled,
    /** หยุดทันทีแบบเด็ดขาด ไม่ต้องรอให้ loop ข้างในเช็ค flag */
    cancel(reason) {
      if (settled) return;
      settled = true;
      stop();
      if (rejectRun) rejectRun(new CancelledError(reason));
    },
  };
}

/* ------------------------------------------------------------------ */
/* worker สำหรับงานข้อความ (สแกน / ทำความสะอาด)                        */
/* ------------------------------------------------------------------ */
let textWorker = null;
let nextId = 1;
const pending = new Map();

function ensureTextWorker() {
  if (textWorker) return textWorker;
  textWorker = newWorker();
  textWorker.onmessage = (event) => {
    const msg = event.data || {};
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (msg.type === 'error') {
      const err = new Error(msg.message || 'worker ล้มเหลว');
      if (msg.name) err.name = msg.name;
      entry.reject(err);
    } else {
      entry.resolve(msg);
    }
  };
  textWorker.onerror = () => {
    for (const entry of pending.values()) entry.reject(new Error('worker สำหรับงานข้อความล้มเหลว'));
    pending.clear();
    textWorker = null;
  };
  return textWorker;
}

function callTextWorker(payload, timeoutMs = 30000) {
  const worker = ensureTextWorker();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (!pending.has(id)) return;
      pending.delete(id);
      // งานข้อความค้างนานผิดปกติ -> ทิ้ง worker ตัวนั้นแล้วเริ่มใหม่ ไม่ปล่อยให้ค้างถาวร
      try {
        worker.terminate();
      } catch {
        /* ไม่เป็นไร */
      }
      textWorker = null;
      reject(new Error('งานข้อความใช้เวลานานเกินไป จึงหยุดไว้ก่อน'));
    }, timeoutMs);
    pending.set(id, {
      resolve: (msg) => {
        clearTimeout(timer);
        resolve(msg);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });
    worker.postMessage({ ...payload, id });
  });
}

/** สแกนหาจุดที่ข้อความน่าสงสัย (รันใน worker) */
export async function scanTextInWorker(text, options = {}) {
  const res = await callTextWorker({ type: 'scan', text, options });
  return res.issues || [];
}

/** ทำความสะอาดข้อความไทยด้วยกฎ (รันใน worker) */
export async function cleanTextInWorker(text) {
  const res = await callTextWorker({ type: 'clean', text });
  return { text: res.text, changed: res.changed, stats: res.stats, elapsedMs: res.elapsedMs };
}

export function disposeTextWorker() {
  if (textWorker) {
    try {
      textWorker.terminate();
    } catch {
      /* ไม่เป็นไร */
    }
    textWorker = null;
  }
}
