#!/usr/bin/env node
/**
 * เซิร์ฟเวอร์เล็ก ๆ (ไม่มี dependency) สำหรับเปิดเว็บแอปในเครื่องตัวเอง
 *
 *   npm start           -> http://127.0.0.1:8080
 *   node server.js 9000 -> กำหนดพอร์ตเอง
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { exec } = require('node:child_process');

const ROOT = __dirname;
const DEFAULT_PORT = 8080;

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

function send(res, code, body, headers = {}) {
  res.writeHead(code, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    return send(res, 400, 'คำขอไม่ถูกต้อง');
  }
  if (urlPath.endsWith('/')) urlPath += 'index.html';

  const filePath = path.join(ROOT, urlPath);
  // กันการอ่านไฟล์นอกโฟลเดอร์โปรเจกต์
  if (!filePath.startsWith(ROOT + path.sep) && filePath !== ROOT) {
    return send(res, 403, 'ไม่อนุญาต');
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return send(res, 404, 'ไม่พบไฟล์: ' + urlPath);
    const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': stat.size,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    fs.createReadStream(filePath).pipe(res);
  });
});

function listen(port, attempt = 0) {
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
    console.log('='.repeat(58));
    console.log(' แปลง PDF เป็น Markdown — ทำงานในเครื่องทั้งหมด');
    console.log(' เปิดเบราว์เซอร์ที่: ' + url);
    console.log(' กด Ctrl+C เพื่อหยุดเซิร์ฟเวอร์');
    console.log('='.repeat(58));
    if (process.env.NO_BROWSER !== '1') openBrowser(url);
  });
}

function openBrowser(url) {
  const cmd = process.platform === 'win32' ? 'start ""' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  exec(cmd + ' "' + url + '"', () => {});
}

const port = parseInt(process.argv[2], 10) || DEFAULT_PORT;
listen(port);
