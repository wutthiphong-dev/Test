#!/usr/bin/env node
/**
 * เซิร์ฟเวอร์เล็ก ๆ (ไม่มี dependency) สำหรับเปิดเว็บแอปในเครื่องตัวเอง
 *
 *   npm start           -> http://127.0.0.1:8080
 *   node server.js 9000 -> กำหนดพอร์ตเอง
 *
 * นอกจากเสิร์ฟไฟล์หน้าเว็บแล้ว ยังทำหน้าที่เป็น proxy ไปยัง Google Gemini API
 * สำหรับฟีเจอร์ "แก้ข้อความด้วย AI" โดย API key ถูกเก็บไว้ฝั่งเซิร์ฟเวอร์เท่านั้น
 * (อ่านจากไฟล์ .env ในโฟลเดอร์นี้ หรือจาก environment variable) ไม่เคยส่งกลับไปให้หน้าเว็บ
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { exec } = require('node:child_process');

const ROOT = __dirname;
const ENV_PATH = path.join(ROOT, '.env');
const DEFAULT_PORT = 8080;
const DEFAULT_MODEL = 'gemini-2.5-flash-lite';
const DEFAULT_API_BASE = 'https://generativelanguage.googleapis.com';
const REQUEST_TIMEOUT = 30000;
const MAX_ATTEMPTS = 4; // เรียกครั้งแรก + retry อีก 3 ครั้ง

const SYSTEM_INSTRUCTION = [
  'คุณคือผู้ช่วยซ่อมข้อความภาษาไทยที่ถูกสกัดออกมาจากไฟล์ PDF',
  'ข้อความนี้เสียหายเพราะปัญหา font encoding ทำให้สระหรือวรรณยุกต์บางตัวหายไป ' +
    'หรือกลายเป็นอักขระแปลก ๆ เช่น "ฝˡาย" ที่จริงคือ "ฝ่าย", "ทัˣง" คือ "ทั้ง", "ป˱ด" คือ "ปิด"',
  'หน้าที่ของคุณคือเดาคำที่ถูกต้องจากบริบท แล้วคืนเฉพาะช่วงข้อความที่ระบุในรูปแบบที่ถูกต้อง',
  'กฎที่ต้องทำตามอย่างเคร่งครัด:',
  '1. ห้ามแต่งเนื้อหาเพิ่ม ห้ามตัดเนื้อหาออก และห้ามเปลี่ยนความหมายเดิม',
  '2. แก้เฉพาะสระ วรรณยุกต์ และอักขระที่เสียหายเท่านั้น คำอื่นให้คงไว้เหมือนเดิมทุกตัวอักษร',
  '3. รักษาช่องว่าง เครื่องหมายวรรคตอน ตัวเลข และคำภาษาอังกฤษไว้ตามเดิม',
  '4. ตอบกลับเป็นข้อความที่แก้ไขแล้วของ "ช่วงที่ต้องแก้" เพียงอย่างเดียว ' +
    'ห้ามใส่คำอธิบาย ห้ามใส่เครื่องหมายคำพูดครอบ ห้ามขึ้นบรรทัดใหม่',
  '5. ถ้าเดาไม่ได้จริง ๆ ให้ตอบข้อความเดิมกลับมาโดยไม่เปลี่ยนแปลง',
].join('\n');

/* ------------------------------------------------------------------ config */

function readEnvFile() {
  const values = {};
  if (!fs.existsSync(ENV_PATH)) return values;
  try {
    for (const rawLine of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#') || !line.includes('=')) continue;
      const idx = line.indexOf('=');
      values[line.slice(0, idx).trim()] = line.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
    }
  } catch (err) {
    console.error('อ่านไฟล์ .env ไม่ได้:', err.message);
  }
  return values;
}

function writeEnvFile(updates) {
  const existing = readEnvFile();
  for (const [k, v] of Object.entries(updates)) {
    if (v !== null && v !== undefined) existing[k] = v;
  }
  const lines = [
    '# ไฟล์นี้เก็บความลับของเครื่องคุณเอง — อยู่ใน .gitignore แล้ว ห้าม commit',
    '# ขอ Gemini API key ฟรีได้ที่ https://aistudio.google.com/apikey',
  ];
  for (const [k, v] of Object.entries(existing)) {
    if (v !== '') lines.push(k + '=' + v);
  }
  fs.writeFileSync(ENV_PATH + '.tmp', lines.join('\n') + '\n', { mode: 0o600 });
  fs.renameSync(ENV_PATH + '.tmp', ENV_PATH);
  try {
    fs.chmodSync(ENV_PATH, 0o600);
  } catch {
    /* บางระบบไฟล์ตั้ง permission ไม่ได้ */
  }
}

function getConfig() {
  const env = readEnvFile();
  return {
    apiKey: process.env.GEMINI_API_KEY || env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_MODEL || env.GEMINI_MODEL || DEFAULT_MODEL,
    apiBase: (process.env.GEMINI_API_BASE || env.GEMINI_API_BASE || DEFAULT_API_BASE).replace(/\/+$/, ''),
    source: process.env.GEMINI_API_KEY ? 'environment' : 'env-file',
  };
}

function keyHint(apiKey) {
  if (!apiKey) return '';
  if (apiKey.length <= 10) return apiKey.slice(0, 2) + '…';
  return apiKey.slice(0, 6) + '…' + apiKey.slice(-4);
}

/* ------------------------------------------------------------------ gemini */

class GeminiError extends Error {
  constructor(message, status = 502, retryAfter = null) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function extractApiError(body) {
  try {
    const parsed = JSON.parse(body);
    return (parsed.error && parsed.error.message) || null;
  } catch {
    return (body || '').trim().slice(0, 300) || null;
  }
}

/** เรียก Gemini REST API พร้อม retry/backoff เมื่อเจอ 429 หรือเซิร์ฟเวอร์ขัดข้อง */
async function geminiRequest(routePath, payload, config, method = 'POST') {
  if (!config.apiKey) throw new GeminiError('ยังไม่ได้ตั้งค่า Gemini API key', 428);

  const url = config.apiBase + routePath;
  let delay = 800;
  let lastError = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(url, {
        method,
        headers: {
          'x-goog-api-key': config.apiKey,
          'Content-Type': 'application/json; charset=utf-8',
          'User-Agent': 'pdf2md-local/1.0',
        },
        body: payload === null || payload === undefined ? undefined : JSON.stringify(payload),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT),
      });

      if (res.ok) return { data: await res.json(), attempts: attempt };

      const body = await res.text();
      const message = extractApiError(body) || 'HTTP ' + res.status;
      if ([429, 500, 502, 503, 504].includes(res.status) && attempt < MAX_ATTEMPTS) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const wait = Number.isFinite(retryAfter) && retryAfter > 0 ? Math.min(retryAfter * 1000, 20000) : delay;
        await sleep(wait + Math.random() * 300);
        delay *= 2;
        lastError = new GeminiError(message, res.status);
        continue;
      }
      const status = [400, 401, 403, 404, 429].includes(res.status) ? res.status : 502;
      throw new GeminiError(message, status, res.headers.get('retry-after'));
    } catch (err) {
      if (err instanceof GeminiError) throw err;
      const message = err.name === 'TimeoutError' ? 'เรียก Gemini แล้วหมดเวลา' : 'ต่อ Google ไม่ได้: ' + err.message;
      lastError = new GeminiError(message, err.name === 'TimeoutError' ? 504 : 503);
      if (attempt < MAX_ATTEMPTS) {
        await sleep(delay + Math.random() * 300);
        delay *= 2;
        continue;
      }
      throw lastError;
    }
  }
  throw lastError || new GeminiError('เรียก Gemini ไม่สำเร็จ');
}

async function generateContent(model, systemInstruction, userText, config, maxTokens = 256, schema = null) {
  const payload = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: 'user', parts: [{ text: userText }] }],
    generationConfig: {
      temperature: 0,
      candidateCount: 1,
      maxOutputTokens: maxTokens,
      responseMimeType: schema ? 'application/json' : 'text/plain',
      ...(schema ? { responseSchema: schema } : {}),
      // โมเดลตระกูล 2.5 ขึ้นไปคิดก่อนตอบได้ ปิดไว้เพื่อความเร็วและประหยัด
      thinkingConfig: { thinkingBudget: 0 },
    },
  };
  const routePath = '/v1beta/models/' + encodeURIComponent(model) + ':generateContent';

  let result;
  try {
    result = await geminiRequest(routePath, payload, config);
  } catch (err) {
    // บางรุ่นไม่รองรับ thinkingConfig — ลองใหม่แบบไม่ส่งพารามิเตอร์นี้
    if (err instanceof GeminiError && err.status === 400 && /thinking/i.test(err.message)) {
      delete payload.generationConfig.thinkingConfig;
      result = await geminiRequest(routePath, payload, config);
    } else {
      throw err;
    }
  }

  const data = result.data;
  if (data.promptFeedback && data.promptFeedback.blockReason) {
    throw new GeminiError('Gemini ปฏิเสธคำขอ (' + data.promptFeedback.blockReason + ')', 422);
  }
  const candidate = (data.candidates || [])[0];
  if (!candidate) throw new GeminiError('Gemini ไม่ได้ตอบข้อความกลับมา', 502);
  const text = ((candidate.content && candidate.content.parts) || []).map((p) => p.text || '').join('');
  if (!text.trim()) {
    throw new GeminiError('Gemini ตอบข้อความว่าง (finishReason=' + (candidate.finishReason || 'ไม่ทราบสาเหตุ') + ')', 502);
  }
  const usage = data.usageMetadata || {};
  return {
    text,
    attempts: result.attempts,
    usage: {
      promptTokens: usage.promptTokenCount,
      outputTokens: usage.candidatesTokenCount,
      totalTokens: usage.totalTokenCount,
    },
  };
}

const BATCH_SCHEMA = {
  type: 'ARRAY',
  items: {
    type: 'OBJECT',
    properties: { id: { type: 'STRING' }, fixed_text: { type: 'STRING' } },
    required: ['id', 'fixed_text'],
  },
};

/** ตัดบริบทให้สั้นลงรอบ ๆ จุดที่ต้องแก้ (ประหยัดโทเคนตอนส่งเป็นชุด) */
function trimContext(context, spot, limit = 600) {
  if (context.length <= limit) return context;
  const pos = context.indexOf(spot);
  if (pos < 0) return context.slice(0, limit);
  const half = Math.floor(limit / 2);
  const start = Math.max(0, pos - half);
  const end = Math.min(context.length, pos + spot.length + half);
  return (start > 0 ? '…' : '') + context.slice(start, end) + (end < context.length ? '…' : '');
}

function buildBatchPrompt(items) {
  const quote = '"'.repeat(3);
  const parts = [
    'ด้านล่างคือช่วงข้อความที่เสียหายหลายจุด แต่ละจุดมี id กำกับ',
    'ให้แก้ทีละจุดโดยใช้ย่อหน้าที่ให้มาเป็นบริบท แล้วตอบกลับเป็น JSON array',
    'ที่มีสมาชิกละหนึ่งจุด รูปแบบ {"id": "<id เดิม>", "fixed_text": "<ข้อความที่แก้แล้ว>"}',
    'ต้องตอบให้ครบทุก id ที่ให้มา และห้ามใส่ข้อความอื่นนอกเหนือจาก JSON',
    '',
  ];
  items.forEach((item, index) => {
    parts.push('[' + (index + 1) + '] id: ' + item.id);
    parts.push('ย่อหน้า: ' + quote + trimContext(item.context || item.spot, item.spot) + quote);
    parts.push('ช่วงที่ต้องแก้: «' + item.spot + '»');
    parts.push('');
  });
  return parts.join('\n');
}

function buildFixPrompt(spot, context) {
  return (
    'ย่อหน้าเต็มสำหรับใช้เป็นบริบท:\n"""\n' + context + '\n"""\n\n' +
    'ช่วงที่ต้องแก้ (คัดมาจากย่อหน้าข้างบน):\n«' + spot + '»\n\n' +
    'ตอบกลับเฉพาะข้อความของช่วงนี้ที่แก้ไขแล้ว โดยความยาวควรใกล้เคียงของเดิม'
  );
}

/* ------------------------------------------------------------------ http */

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.ttf': 'font/ttf',
  // .gz ต้องส่งเป็นไบต์ดิบ (tesseract.js คลายไฟล์เอง) จึงไม่ใส่ Content-Encoding
  '.gz': 'application/octet-stream',
  '.traineddata': 'application/octet-stream',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
};

const BASE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

function send(res, code, body, headers = {}) {
  res.writeHead(code, { ...BASE_HEADERS, ...headers });
  res.end(body);
}

function sendJson(res, code, payload, headers = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  send(res, code, body, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length, ...headers });
}

function readBody(req, limit = 2_000_000) {
  return new Promise((resolve) => {
    let data = '';
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        data = '';
        req.destroy();
        return;
      }
      data += chunk;
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(data || '{}'));
      } catch {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

/** กันหน้าเว็บอื่นในเครื่องยิงเข้ามาใช้ API key ของเรา */
function localRequestOk(req, port) {
  if (req.headers['x-requested-with'] !== 'pdf2md') return false;
  const origin = req.headers.origin;
  if (origin && origin !== 'http://127.0.0.1:' + port && origin !== 'http://localhost:' + port) return false;
  return true;
}

function statusPayload() {
  const config = getConfig();
  return {
    configured: !!config.apiKey,
    model: config.model,
    defaultModel: DEFAULT_MODEL,
    keyHint: keyHint(config.apiKey),
    source: config.source,
    envFile: path.basename(ENV_PATH),
    apiBase: config.apiBase,
  };
}

async function handleApi(req, res, route, port) {
  if (!localRequestOk(req, port)) {
    return sendJson(res, 403, { error: 'อนุญาตเฉพาะคำขอจากหน้าเว็บของแอปนี้เท่านั้น' });
  }

  try {
    if (route === '/api/ai/status' && req.method === 'GET') {
      return sendJson(res, 200, statusPayload());
    }

    if (route === '/api/ai/key' && req.method === 'POST') {
      const body = await readBody(req);
      const updates = {};
      if ('apiKey' in body) updates.GEMINI_API_KEY = String(body.apiKey || '').trim();
      if (body.model) updates.GEMINI_MODEL = String(body.model).trim();
      writeEnvFile(updates);
      return sendJson(res, 200, { ...statusPayload(), saved: true, envPath: ENV_PATH });
    }

    if (route === '/api/ai/models' && req.method === 'GET') {
      const { data } = await geminiRequest('/v1beta/models', null, getConfig(), 'GET');
      const models = (data.models || [])
        .filter((m) => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => ({ name: String(m.name || '').replace('models/', ''), displayName: m.displayName || m.name }))
        .filter((m) => m.name);
      return sendJson(res, 200, { models });
    }

    if (route === '/api/ai/test' && req.method === 'POST') {
      const body = await readBody(req);
      const config = getConfig();
      const model = (body.model || '').trim() || config.model;
      const started = Date.now();
      const result = await generateContent(
        model,
        'ตอบสั้น ๆ เป็นภาษาไทยตามที่ผู้ใช้ขอ',
        'ตอบกลับด้วยคำว่า "พร้อมใช้งาน" เพียงคำเดียว',
        config,
        32
      );
      return sendJson(res, 200, {
        ok: true,
        model,
        latencyMs: Date.now() - started,
        reply: result.text.trim().slice(0, 120),
        usage: result.usage,
      });
    }

    if (route === '/api/ai/fix-batch' && req.method === 'POST') {
      const body = await readBody(req);
      const items = Array.isArray(body.items) ? body.items : [];
      if (!items.length) return sendJson(res, 400, { error: 'ไม่ได้ส่งรายการที่ต้องแก้มา' });
      if (items.length > 60) return sendJson(res, 400, { error: 'ส่งได้ครั้งละไม่เกิน 60 จุด' });

      const cleanItems = [];
      for (const item of items) {
        const spot = String(item.spot || '').trim();
        if (!spot || spot.length > 400) continue;
        cleanItems.push({
          id: String(item.id || 'item-' + cleanItems.length),
          spot,
          context: String(item.context || '').trim().slice(0, 4000),
        });
      }
      if (!cleanItems.length) return sendJson(res, 400, { error: 'ไม่มีรายการที่ใช้งานได้' });

      const config = getConfig();
      const model = (body.model || '').trim() || config.model;
      const started = Date.now();
      const result = await generateContent(
        model,
        SYSTEM_INSTRUCTION,
        buildBatchPrompt(cleanItems),
        config,
        Math.min(8192, 220 * cleanItems.length + 256),
        BATCH_SCHEMA
      );
      let parsed;
      try {
        parsed = JSON.parse(result.text);
      } catch {
        return sendJson(res, 502, { error: 'Gemini ตอบกลับมาไม่ใช่ JSON ที่อ่านได้' });
      }
      if (!Array.isArray(parsed)) return sendJson(res, 502, { error: 'Gemini ตอบกลับมาไม่ใช่รายการ' });
      const results = parsed
        .filter((row) => row && row.id !== undefined)
        .map((row) => ({ id: String(row.id), text: row.fixed_text }));
      return sendJson(res, 200, {
        results,
        model,
        requested: cleanItems.length,
        attempts: result.attempts,
        latencyMs: Date.now() - started,
        usage: result.usage,
      });
    }

    if (route === '/api/ai/fix' && req.method === 'POST') {
      const body = await readBody(req);
      const spot = String(body.spot || '').trim();
      const context = String(body.context || '').trim();
      if (!spot) return sendJson(res, 400, { error: 'ไม่ได้ส่งข้อความที่ต้องแก้มา' });
      if (spot.length > 400 || context.length > 4000) {
        return sendJson(res, 400, { error: 'ข้อความยาวเกินกำหนด' });
      }
      const config = getConfig();
      const model = (body.model || '').trim() || config.model;
      const started = Date.now();
      const result = await generateContent(model, SYSTEM_INSTRUCTION, buildFixPrompt(spot, context || spot), config);
      return sendJson(res, 200, {
        text: result.text,
        model,
        attempts: result.attempts,
        latencyMs: Date.now() - started,
        usage: result.usage,
      });
    }

    return sendJson(res, 404, { error: 'ไม่พบปลายทาง ' + route });
  } catch (err) {
    if (err instanceof GeminiError) {
      const headers = err.retryAfter ? { 'Retry-After': String(err.retryAfter) } : {};
      return sendJson(res, err.status, { error: err.message }, headers);
    }
    console.error('API error:', err);
    return sendJson(res, 500, { error: 'เกิดข้อผิดพลาดในเซิร์ฟเวอร์: ' + err.message });
  }
}

function createServer(port) {
  return http.createServer((req, res) => {
    let urlPath;
    try {
      urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      return send(res, 400, 'คำขอไม่ถูกต้อง');
    }

    if (urlPath.startsWith('/api/')) {
      handleApi(req, res, urlPath, port).catch((err) => {
        console.error(err);
        sendJson(res, 500, { error: 'เกิดข้อผิดพลาดในเซิร์ฟเวอร์' });
      });
      return;
    }

    if (urlPath.endsWith('/')) urlPath += 'index.html';
    const filePath = path.join(ROOT, urlPath);
    // กันการอ่านไฟล์นอกโฟลเดอร์โปรเจกต์ และกันไม่ให้ดึงไฟล์ความลับผ่านเว็บ
    if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) return send(res, 403, 'ไม่อนุญาต');
    if (path.basename(filePath) === '.env') return send(res, 403, 'ไม่อนุญาต');

    fs.stat(filePath, (err, stat) => {
      if (err || !stat.isFile()) return send(res, 404, 'ไม่พบไฟล์: ' + urlPath);
      res.writeHead(200, {
        ...BASE_HEADERS,
        'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
        'Content-Length': stat.size,
      });
      fs.createReadStream(filePath).pipe(res);
    });
  });
}

function listen(port, attempt = 0) {
  const server = createServer(port);
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && attempt < 20) {
      console.log('พอร์ต ' + port + ' ถูกใช้อยู่ ลองพอร์ต ' + (port + 1) + ' แทน');
      listen(port + 1, attempt + 1);
    } else {
      console.error('เปิดเซิร์ฟเวอร์ไม่สำเร็จ:', err.message);
      process.exit(1);
    }
  });
  server.listen(port, '127.0.0.1', () => {
    const url = 'http://127.0.0.1:' + port + '/';
    const config = getConfig();
    console.log('='.repeat(58));
    console.log(' แปลง PDF เป็น Markdown — ทำงานในเครื่องทั้งหมด');
    console.log(' เปิดเบราว์เซอร์ที่: ' + url);
    console.log(
      config.apiKey
        ? ' Gemini API: ตั้งค่าแล้ว (' + keyHint(config.apiKey) + ', โมเดล ' + config.model + ')'
        : ' Gemini API: ยังไม่ได้ตั้งค่า (ใส่คีย์ได้ในหน้าตั้งค่าของเว็บ)'
    );
    console.log(' กด Ctrl+C เพื่อหยุดเซิร์ฟเวอร์');
    console.log('='.repeat(58));
    if (process.env.NO_BROWSER !== '1') openBrowser(url);
  });
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? 'start ""' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  exec(cmd + ' "' + url + '"', () => {});
}

listen(parseInt(process.argv[2], 10) || DEFAULT_PORT);
