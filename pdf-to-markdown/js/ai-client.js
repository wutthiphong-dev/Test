/**
 * ai-client.js — ตัวเรียกใช้ Gemini ผ่าน local server ของแอปนี้
 *
 * หน้าเว็บ **ไม่เคยเห็น API key** — คีย์ถูกเก็บไว้ในไฟล์ .env ฝั่งเซิร์ฟเวอร์เท่านั้น
 * โมดูลนี้ดูแลเรื่องจำกัดจำนวนคำขอพร้อมกัน, retry เมื่อโดน rate limit และแคชผลลัพธ์
 */

const HEADERS = { 'Content-Type': 'application/json', 'X-Requested-With': 'pdf2md' };

export class AiError extends Error {
  constructor(message, status = 0, retryAfter = null) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

async function request(route, options = {}) {
  let res;
  try {
    res = await fetch(route, {
      method: options.method || 'GET',
      headers: HEADERS,
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
  } catch (err) {
    throw new AiError('ติดต่อ local server ไม่ได้: ' + err.message, 0);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const retryAfter = Number(res.headers.get('retry-after')) || null;
    throw new AiError((data && data.error) || 'คำขอล้มเหลว (HTTP ' + res.status + ')', res.status, retryAfter);
  }
  return data;
}

export class AiClient {
  /**
   * @param {{concurrency?:number, onLog?:(level:string,msg:string)=>void}} [options]
   */
  constructor(options = {}) {
    this.concurrency = options.concurrency || 3;
    this.batchSize = options.batchSize || 25;
    this.onLog = options.onLog || (() => {});
    this.cache = new Map();   // spot -> ข้อความที่แก้แล้ว
    this.inflight = new Map(); // spot -> promise (กันยิงซ้ำจุดเดียวกันพร้อมกัน)
    this.active = 0;
    this.waiting = [];
    this.calls = 0;
    this.model = '';
  }

  /* ---------- ข้อมูลการตั้งค่า ---------- */
  status() {
    return request('/api/ai/status');
  }

  async saveKey(apiKey, model) {
    const body = {};
    if (apiKey !== undefined) body.apiKey = apiKey;
    if (model) body.model = model;
    const res = await request('/api/ai/key', { method: 'POST', body });
    this.model = res.model;
    return res;
  }

  testKey(model) {
    return request('/api/ai/test', { method: 'POST', body: { model } });
  }

  listModels() {
    return request('/api/ai/models');
  }

  /* ---------- คิวจำกัดจำนวนคำขอพร้อมกัน ---------- */
  async acquire() {
    if (this.active < this.concurrency) {
      this.active += 1;
      return;
    }
    await new Promise((resolve) => this.waiting.push(resolve));
    this.active += 1;
  }

  release() {
    this.active -= 1;
    const next = this.waiting.shift();
    if (next) next();
  }

  hasCached(spot) {
    return this.cache.has(spot);
  }

  getCached(spot) {
    return this.cache.get(spot);
  }

  /** จำนวนครั้งที่ต้องเรียกจริงสำหรับรายการจุดที่ให้มา (ตัวที่ซ้ำ/แคชแล้วไม่นับ) */
  plan(spots) {
    const unique = new Set();
    let cached = 0;
    for (const spot of spots) {
      if (this.cache.has(spot)) cached += 1;
      else unique.add(spot);
    }
    return { calls: unique.size, cached, total: spots.length };
  }

  /**
   * ขอให้ AI แก้ข้อความช่วงหนึ่ง (มีแคชและ retry ในตัว)
   * @returns {Promise<{text:string, cached:boolean, latencyMs?:number, attempts?:number}>}
   */
  async fixSpot(spot, context, options = {}) {
    if (this.cache.has(spot)) {
      return { text: this.cache.get(spot), cached: true };
    }
    if (this.inflight.has(spot)) {
      const text = await this.inflight.get(spot);
      return { text, cached: true };
    }

    const run = (async () => {
      await this.acquire();
      try {
        const body = { spot, context, model: options.model || undefined };
        let attempt = 0;
        for (;;) {
          attempt += 1;
          try {
            const res = await request('/api/ai/fix', { method: 'POST', body });
            this.calls += 1;
            this.lastMeta = { latencyMs: res.latencyMs, attempts: res.attempts, usage: res.usage, model: res.model };
            return res.text;
          } catch (err) {
            const canRetry = err.status === 429 || err.status === 503 || err.status === 504;
            if (!canRetry || attempt >= 2) throw err;
            const wait = (err.retryAfter ? err.retryAfter * 1000 : 4000) + Math.random() * 500;
            this.onLog('warn', 'โดนจำกัดอัตราการเรียก (429) รออีก ' + Math.round(wait / 1000) + ' วินาทีแล้วลองใหม่');
            await new Promise((r) => setTimeout(r, wait));
          }
        }
      } finally {
        this.release();
      }
    })();

    this.inflight.set(spot, run);
    try {
      const text = await run;
      return { text, cached: false, ...(this.lastMeta || {}) };
    } finally {
      this.inflight.delete(spot);
    }
  }

  /**
   * ขอให้ AI แก้หลายจุดในคำขอเดียว (ประหยัดโทเคนกว่าเรียกทีละจุดมาก)
   *
   * @param {Array<{id:string, spot:string, context:string}>} items
   * @returns {Promise<Map<string, {text:string, cached:boolean}>>} map จาก id -> ผลลัพธ์
   */
  async fixBatch(items, options = {}) {
    const out = new Map();
    const need = [];
    for (const item of items) {
      if (this.cache.has(item.spot)) out.set(item.id, { text: this.cache.get(item.spot), cached: true });
      else need.push(item);
    }
    if (!need.length) return out;

    await this.acquire();
    try {
      let attempt = 0;
      for (;;) {
        attempt += 1;
        try {
          const res = await request('/api/ai/fix-batch', {
            method: 'POST',
            body: {
              items: need.map((i) => ({ id: i.id, spot: i.spot, context: i.context })),
              model: options.model || undefined,
            },
          });
          this.calls += 1;
          this.lastMeta = { latencyMs: res.latencyMs, attempts: res.attempts, usage: res.usage, model: res.model };
          const byId = new Map((res.results || []).map((r) => [String(r.id), r.text]));
          for (const item of need) {
            const text = byId.get(String(item.id));
            if (typeof text === 'string') out.set(item.id, { text, cached: false });
          }
          return out;
        } catch (err) {
          const canRetry = err.status === 429 || err.status === 503 || err.status === 504;
          if (!canRetry || attempt >= 2) throw err;
          const wait = (err.retryAfter ? err.retryAfter * 1000 : 4000) + Math.random() * 500;
          this.onLog('warn', 'โดนจำกัดอัตราการเรียก (429) รออีก ' + Math.round(wait / 1000) + ' วินาทีแล้วลองใหม่');
          await new Promise((r) => setTimeout(r, wait));
        }
      }
    } finally {
      this.release();
    }
  }

  /** เก็บผลที่ผ่านการตรวจแล้วลงแคช */
  remember(spot, text) {
    this.cache.set(spot, text);
  }

  clearCache() {
    this.cache.clear();
  }
}
