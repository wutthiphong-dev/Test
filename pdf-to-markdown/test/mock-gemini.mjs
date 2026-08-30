/**
 * mock-gemini.mjs — เซิร์ฟเวอร์จำลอง Google Gemini API สำหรับใช้ทดสอบ
 *
 * ใช้แทน generativelanguage.googleapis.com เพื่อให้ทดสอบ proxy, การ retry เมื่อโดน 429,
 * การจำกัด concurrent request และ flow ทั้งหมดในเบราว์เซอร์ได้โดยไม่ต้องใช้คีย์จริง
 *
 *   node test/mock-gemini.mjs 8790
 *
 * ควบคุมพฤติกรรมได้ด้วย environment variable:
 *   MOCK_FAIL_FIRST=2   ให้ตอบ 429 สองครั้งแรก (ทดสอบ retry/backoff)
 *   MOCK_DELAY_MS=200   หน่วงเวลาต่อคำขอ (ทดสอบ progress / concurrency)
 */
import http from 'node:http';

const PORT = parseInt(process.argv[2], 10) || 8790;
const FAIL_FIRST = parseInt(process.env.MOCK_FAIL_FIRST || '0', 10);
const DELAY_MS = parseInt(process.env.MOCK_DELAY_MS || '0', 10);

/** ตารางแปลง glyph ที่เพี้ยนกลับเป็นสระ/วรรณยุกต์ที่ถูกต้อง (จำลองการเดาของ AI) */
const REPAIR = { 'ˠ': '่', 'ˡ': '่', 'ˣ': '้', '˫': '์', '˱': 'ิ', '+': '่', 'ˢ': '้' };

const stats = { total: 0, concurrent: 0, maxConcurrent: 0, rateLimited: 0, byRoute: {} };

const send = (res, code, obj) => {
  const body = Buffer.from(JSON.stringify(obj), 'utf8');
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': body.length });
  res.end(body);
};

function repairSpot(spot) {
  let out = '';
  for (const ch of spot) out += REPAIR[ch] !== undefined ? REPAIR[ch] : ch;
  return out;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  stats.byRoute[url.pathname] = (stats.byRoute[url.pathname] || 0) + 1;

  if (url.pathname === '/__stats') return send(res, 200, stats);

  const apiKey = req.headers['x-goog-api-key'];
  if (!apiKey) return send(res, 401, { error: { message: 'API key missing' } });
  if (apiKey === 'BADKEY') {
    return send(res, 400, { error: { message: 'API key not valid. Please pass a valid API key.' } });
  }

  if (url.pathname === '/v1beta/models' && req.method === 'GET') {
    return send(res, 200, {
      models: [
        { name: 'models/gemini-2.5-flash-lite', displayName: 'Gemini 2.5 Flash-Lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/text-embedding-004', displayName: 'Embedding', supportedGenerationMethods: ['embedContent'] },
      ],
    });
  }

  const gen = /^\/v1beta\/models\/(.+):generateContent$/.exec(url.pathname);
  if (gen && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    let payload = {};
    try {
      payload = JSON.parse(body);
    } catch {
      return send(res, 400, { error: { message: 'invalid json' } });
    }

    stats.total += 1;
    if (stats.total <= FAIL_FIRST) {
      stats.rateLimited += 1;
      res.setHeader('Retry-After', '1');
      return send(res, 429, { error: { message: 'Resource has been exhausted (e.g. check quota).' } });
    }

    stats.concurrent += 1;
    stats.maxConcurrent = Math.max(stats.maxConcurrent, stats.concurrent);
    if (DELAY_MS) await new Promise((r) => setTimeout(r, DELAY_MS));
    stats.concurrent -= 1;

    const text = (payload.contents || []).map((c) => (c.parts || []).map((p) => p.text || '').join('')).join('\n');
    const wantsJson = ((payload.generationConfig || {}).responseMimeType || '').includes('json');
    let reply;
    if (wantsJson) {
      // โหมด batch: ดึงคู่ (id, ช่วงข้อความ) ออกมาแล้วตอบเป็น JSON array ตาม schema
      const rows = [];
      const re = /id:\s*(\S+)[\s\S]*?«([\s\S]*?)»/g;
      let m;
      while ((m = re.exec(text))) rows.push({ id: m[1], fixed_text: repairSpot(m[2]) });
      stats.batchItems = (stats.batchItems || 0) + rows.length;
      reply = JSON.stringify(rows);
    } else {
      const spotMatch = /«([\s\S]*?)»/.exec(text);
      if (spotMatch) reply = repairSpot(spotMatch[1]);
      else if (/พร้อมใช้งาน/.test(text)) reply = 'พร้อมใช้งาน';
      else reply = 'ok';
    }

    return send(res, 200, {
      candidates: [{ content: { role: 'model', parts: [{ text: reply }] }, finishReason: 'STOP' }],
      usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 8, totalTokenCount: 128 },
      modelVersion: gen[1],
    });
  }

  return send(res, 404, { error: { message: 'not found: ' + url.pathname } });
});

server.on('error', (err) => {
  console.error('mock gemini เปิดพอร์ต ' + PORT + ' ไม่ได้: ' + err.message);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('mock gemini พร้อมที่ http://127.0.0.1:' + PORT + (FAIL_FIRST ? ' (จะตอบ 429 ' + FAIL_FIRST + ' ครั้งแรก)' : ''));
});
