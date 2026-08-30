#!/usr/bin/env python3
"""เซิร์ฟเวอร์เล็ก ๆ สำหรับเปิดเว็บแอปแปลง PDF เป็น Markdown ในเครื่องตัวเอง

ใช้งาน:
    python3 server.py            # เปิดที่ http://127.0.0.1:8080
    python3 server.py 9000       # กำหนดพอร์ตเอง

นอกจากเสิร์ฟไฟล์หน้าเว็บแล้ว ยังทำหน้าที่เป็น proxy ไปยัง Google Gemini API
สำหรับฟีเจอร์ "แก้ข้อความด้วย AI" โดย **API key ถูกเก็บไว้ฝั่งเซิร์ฟเวอร์เท่านั้น**
(อ่านจากไฟล์ .env ในโฟลเดอร์นี้ หรือจาก environment variable) ไม่เคยส่งกลับไปให้หน้าเว็บ

หมายเหตุ: ผูกกับ 127.0.0.1 เท่านั้น เครื่องอื่นในเครือข่ายจึงเข้าไม่ได้
"""
import http.server
import json
import os
import random
import socketserver
import sys
import time
import urllib.error
import urllib.request
import webbrowser

ROOT = os.path.dirname(os.path.abspath(__file__))
ENV_PATH = os.path.join(ROOT, '.env')
DEFAULT_PORT = 8080
DEFAULT_MODEL = 'gemini-2.5-flash-lite'
DEFAULT_API_BASE = 'https://generativelanguage.googleapis.com'
REQUEST_TIMEOUT = 30
MAX_ATTEMPTS = 4  # เรียกครั้งแรก + retry อีก 3 ครั้ง

SYSTEM_INSTRUCTION = (
    'คุณคือผู้ช่วยซ่อมข้อความภาษาไทยที่ถูกสกัดออกมาจากไฟล์ PDF\n'
    'ข้อความนี้เสียหายเพราะปัญหา font encoding ทำให้สระหรือวรรณยุกต์บางตัวหายไป '
    'หรือกลายเป็นอักขระแปลก ๆ เช่น "ฝˡาย" ที่จริงคือ "ฝ่าย", "ทัˣง" คือ "ทั้ง", '
    '"ป˱ด" คือ "ปิด"\n'
    'หน้าที่ของคุณคือเดาคำที่ถูกต้องจากบริบท แล้วคืนเฉพาะช่วงข้อความที่ระบุในรูปแบบที่ถูกต้อง\n'
    'กฎที่ต้องทำตามอย่างเคร่งครัด:\n'
    '1. ห้ามแต่งเนื้อหาเพิ่ม ห้ามตัดเนื้อหาออก และห้ามเปลี่ยนความหมายเดิม\n'
    '2. แก้เฉพาะสระ วรรณยุกต์ และอักขระที่เสียหายเท่านั้น คำอื่นให้คงไว้เหมือนเดิมทุกตัวอักษร\n'
    '3. รักษาช่องว่าง เครื่องหมายวรรคตอน ตัวเลข และคำภาษาอังกฤษไว้ตามเดิม\n'
    '4. ตอบกลับเป็นข้อความที่แก้ไขแล้วของ "ช่วงที่ต้องแก้" เพียงอย่างเดียว '
    'ห้ามใส่คำอธิบาย ห้ามใส่เครื่องหมายคำพูดครอบ ห้ามขึ้นบรรทัดใหม่\n'
    '5. ถ้าเดาไม่ได้จริง ๆ ให้ตอบข้อความเดิมกลับมาโดยไม่เปลี่ยนแปลง'
)


# ------------------------------------------------------------------ config

def read_env_file():
    """อ่านไฟล์ .env แบบง่าย ๆ (KEY=VALUE บรรทัดละคู่)"""
    values = {}
    if not os.path.exists(ENV_PATH):
        return values
    try:
        with open(ENV_PATH, 'r', encoding='utf-8') as fh:
            for line in fh:
                line = line.strip()
                if not line or line.startswith('#') or '=' not in line:
                    continue
                key, _, val = line.partition('=')
                val = val.strip().strip('"').strip("'")
                values[key.strip()] = val
    except OSError as exc:
        sys.stderr.write('อ่านไฟล์ .env ไม่ได้: %s\n' % exc)
    return values


def write_env_file(updates):
    """เขียนค่าลง .env โดยรักษาค่าอื่นที่มีอยู่เดิมไว้"""
    existing = read_env_file()
    existing.update({k: v for k, v in updates.items() if v is not None})
    existing = {k: v for k, v in existing.items() if v != ''}
    lines = [
        '# ไฟล์นี้เก็บความลับของเครื่องคุณเอง — อยู่ใน .gitignore แล้ว ห้าม commit',
        '# ขอ Gemini API key ฟรีได้ที่ https://aistudio.google.com/apikey',
    ]
    for key, val in existing.items():
        lines.append('%s=%s' % (key, val))
    tmp = ENV_PATH + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines) + '\n')
    os.replace(tmp, ENV_PATH)
    try:
        os.chmod(ENV_PATH, 0o600)
    except OSError:
        pass


def get_config():
    env = read_env_file()
    return {
        'apiKey': os.environ.get('GEMINI_API_KEY') or env.get('GEMINI_API_KEY', ''),
        'model': os.environ.get('GEMINI_MODEL') or env.get('GEMINI_MODEL', '') or DEFAULT_MODEL,
        'apiBase': (os.environ.get('GEMINI_API_BASE') or env.get('GEMINI_API_BASE', '')
                    or DEFAULT_API_BASE).rstrip('/'),
        'source': 'environment' if os.environ.get('GEMINI_API_KEY') else 'env-file',
    }


def key_hint(api_key):
    if not api_key:
        return ''
    if len(api_key) <= 10:
        return api_key[:2] + '…'
    return api_key[:6] + '…' + api_key[-4:]


# ------------------------------------------------------------------ gemini

class GeminiError(Exception):
    def __init__(self, message, status=502, retry_after=None):
        super().__init__(message)
        self.message = message
        self.status = status
        self.retry_after = retry_after


def gemini_request(path, payload, config, method='POST'):
    """เรียก Gemini REST API พร้อม retry/backoff เมื่อเจอ 429 หรือเซิร์ฟเวอร์ขัดข้อง"""
    if not config['apiKey']:
        raise GeminiError('ยังไม่ได้ตั้งค่า Gemini API key', status=428)

    url = config['apiBase'] + path
    data = json.dumps(payload).encode('utf-8') if payload is not None else None
    delay = 0.8
    last_error = None

    for attempt in range(1, MAX_ATTEMPTS + 1):
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header('x-goog-api-key', config['apiKey'])
        req.add_header('Content-Type', 'application/json; charset=utf-8')
        req.add_header('User-Agent', 'pdf2md-local/1.0')
        try:
            with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
                return json.loads(resp.read().decode('utf-8')), attempt
        except urllib.error.HTTPError as exc:
            body = ''
            try:
                body = exc.read().decode('utf-8', 'replace')
            except Exception:
                pass
            message = extract_api_error(body) or ('HTTP %d' % exc.code)
            if exc.code in (429, 500, 502, 503, 504) and attempt < MAX_ATTEMPTS:
                retry_after = exc.headers.get('Retry-After') if exc.headers else None
                wait = float(retry_after) if retry_after and str(retry_after).isdigit() else delay
                time.sleep(min(wait, 20) + random.random() * 0.3)
                delay *= 2
                last_error = GeminiError(message, status=exc.code)
                continue
            status = exc.code if exc.code in (400, 401, 403, 404, 429) else 502
            raise GeminiError(message, status=status,
                              retry_after=exc.headers.get('Retry-After') if exc.headers else None)
        except urllib.error.URLError as exc:
            last_error = GeminiError('ต่อ Google ไม่ได้: %s' % exc.reason, status=503)
            if attempt < MAX_ATTEMPTS:
                time.sleep(delay + random.random() * 0.3)
                delay *= 2
                continue
            raise last_error
        except TimeoutError:
            last_error = GeminiError('เรียก Gemini แล้วหมดเวลา', status=504)
            if attempt < MAX_ATTEMPTS:
                time.sleep(delay)
                delay *= 2
                continue
            raise last_error

    raise last_error or GeminiError('เรียก Gemini ไม่สำเร็จ')


def extract_api_error(body):
    try:
        parsed = json.loads(body)
        err = parsed.get('error') or {}
        return err.get('message') or None
    except Exception:
        return (body or '').strip()[:300] or None


def generate_content(model, system_instruction, user_text, config, max_tokens=256, schema=None):
    payload = {
        'systemInstruction': {'parts': [{'text': system_instruction}]},
        'contents': [{'role': 'user', 'parts': [{'text': user_text}]}],
        'generationConfig': {
            'temperature': 0,
            'candidateCount': 1,
            'maxOutputTokens': max_tokens,
            'responseMimeType': 'application/json' if schema else 'text/plain',
        },
    }
    if schema:
        payload['generationConfig']['responseSchema'] = schema
    # โมเดลตระกูล 2.5 ขึ้นไปคิดก่อนตอบได้ ปิดไว้เพื่อความเร็วและประหยัด
    thinking = {'thinkingConfig': {'thinkingBudget': 0}}
    payload['generationConfig'].update(thinking)

    path = '/v1beta/models/%s:generateContent' % model
    try:
        data, attempts = gemini_request(path, payload, config)
    except GeminiError as exc:
        # บางรุ่นไม่รองรับ thinkingConfig — ลองใหม่แบบไม่ส่งพารามิเตอร์นี้
        if exc.status == 400 and 'thinking' in str(exc.message).lower():
            payload['generationConfig'].pop('thinkingConfig', None)
            data, attempts = gemini_request(path, payload, config)
        else:
            raise

    feedback = data.get('promptFeedback') or {}
    if feedback.get('blockReason'):
        raise GeminiError('Gemini ปฏิเสธคำขอ (%s)' % feedback['blockReason'], status=422)

    candidates = data.get('candidates') or []
    if not candidates:
        raise GeminiError('Gemini ไม่ได้ตอบข้อความกลับมา', status=502)
    parts = (candidates[0].get('content') or {}).get('parts') or []
    text = ''.join(p.get('text', '') for p in parts)
    if not text.strip():
        reason = candidates[0].get('finishReason') or 'ไม่ทราบสาเหตุ'
        raise GeminiError('Gemini ตอบข้อความว่าง (finishReason=%s)' % reason, status=502)
    usage = data.get('usageMetadata') or {}
    return {
        'text': text,
        'attempts': attempts,
        'usage': {
            'promptTokens': usage.get('promptTokenCount'),
            'outputTokens': usage.get('candidatesTokenCount'),
            'totalTokens': usage.get('totalTokenCount'),
        },
    }


BATCH_SCHEMA = {
    'type': 'ARRAY',
    'items': {
        'type': 'OBJECT',
        'properties': {
            'id': {'type': 'STRING'},
            'fixed_text': {'type': 'STRING'},
        },
        'required': ['id', 'fixed_text'],
    },
}


def trim_context(context, spot, limit=600):
    """ตัดบริบทให้สั้นลงรอบ ๆ จุดที่ต้องแก้ (ประหยัดโทเคนตอนส่งเป็นชุด)"""
    if len(context) <= limit:
        return context
    pos = context.find(spot)
    if pos < 0:
        return context[:limit]
    half = limit // 2
    start = max(0, pos - half)
    end = min(len(context), pos + len(spot) + half)
    prefix = '…' if start > 0 else ''
    suffix = '…' if end < len(context) else ''
    return prefix + context[start:end] + suffix


def build_batch_prompt(items):
    quote = '"' * 3
    parts = [
        'ด้านล่างคือช่วงข้อความที่เสียหายหลายจุด แต่ละจุดมี id กำกับ',
        'ให้แก้ทีละจุดโดยใช้ย่อหน้าที่ให้มาเป็นบริบท แล้วตอบกลับเป็น JSON array',
        'ที่มีสมาชิกละหนึ่งจุด รูปแบบ {"id": "<id เดิม>", "fixed_text": "<ข้อความที่แก้แล้ว>"}',
        'ต้องตอบให้ครบทุก id ที่ให้มา และห้ามใส่ข้อความอื่นนอกเหนือจาก JSON',
        '',
    ]
    for index, item in enumerate(items, start=1):
        context = trim_context(item.get('context') or item['spot'], item['spot'])
        parts.append('[%d] id: %s' % (index, item['id']))
        parts.append('ย่อหน้า: %s%s%s' % (quote, context, quote))
        parts.append('ช่วงที่ต้องแก้: «%s»' % item['spot'])
        parts.append('')
    return '\n'.join(parts)


def build_fix_prompt(spot, context):
    return (
        'ย่อหน้าเต็มสำหรับใช้เป็นบริบท:\n'
        '"""\n%s\n"""\n\n'
        'ช่วงที่ต้องแก้ (คัดมาจากย่อหน้าข้างบน):\n'
        '«%s»\n\n'
        'ตอบกลับเฉพาะข้อความของช่วงนี้ที่แก้ไขแล้ว โดยความยาวควรใกล้เคียงของเดิม'
    ) % (context, spot)


# ------------------------------------------------------------------ http

MIME = {
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.md': 'text/markdown; charset=utf-8',
    # ห้ามใส่ Content-Encoding ให้ .gz เพราะ tesseract.js จะคลายไฟล์เอง
    '.gz': 'application/octet-stream',
    '.traineddata': 'application/octet-stream',
    '.bcmap': 'application/octet-stream',
    '.pfb': 'application/octet-stream',
    '.ttf': 'font/ttf',
}


class Handler(http.server.SimpleHTTPRequestHandler):
    """เสิร์ฟไฟล์จากโฟลเดอร์โปรเจกต์ + endpoint /api/ai/* สำหรับคุยกับ Gemini"""

    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, **MIME}
    server_version = 'pdf2md-local'

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    # ---------- ตัวช่วย ----------
    def send_json(self, code, payload, extra_headers=None):
        body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        for key, val in (extra_headers or {}).items():
            self.send_header(key, val)
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self):
        try:
            length = int(self.headers.get('Content-Length') or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > 2_000_000:
            return {}
        try:
            return json.loads(self.rfile.read(length).decode('utf-8'))
        except Exception:
            return {}

    def local_request_ok(self):
        """กันหน้าเว็บอื่นในเครื่องยิงเข้ามาใช้ API key ของเรา"""
        if self.headers.get('X-Requested-With') != 'pdf2md':
            return False
        origin = self.headers.get('Origin')
        if origin:
            allowed = ('http://127.0.0.1:%d' % self.server.server_address[1],
                       'http://localhost:%d' % self.server.server_address[1])
            if origin not in allowed:
                return False
        return True

    # ---------- routing ----------
    def do_GET(self):
        if self.path.startswith('/api/'):
            return self.handle_api('GET')
        if self.is_secret_path():
            return self.send_json(403, {'error': 'ไม่อนุญาต'})
        return super().do_GET()

    def do_HEAD(self):
        if self.is_secret_path():
            return self.send_json(403, {'error': 'ไม่อนุญาต'})
        return super().do_HEAD()

    def is_secret_path(self):
        """ห้ามเสิร์ฟไฟล์ความลับผ่านเว็บ (เช่น .env ที่เก็บ API key)"""
        name = os.path.basename(self.path.split('?')[0].rstrip('/'))
        return name in ('.env', '.env.tmp')

    def do_POST(self):
        if self.path.startswith('/api/'):
            return self.handle_api('POST')
        self.send_json(404, {'error': 'ไม่พบปลายทาง'})

    def handle_api(self, method):
        route = self.path.split('?')[0]
        if not self.local_request_ok():
            return self.send_json(403, {'error': 'อนุญาตเฉพาะคำขอจากหน้าเว็บของแอปนี้เท่านั้น'})

        try:
            if route == '/api/ai/status' and method == 'GET':
                return self.send_json(200, self.status_payload())

            if route == '/api/ai/key' and method == 'POST':
                body = self.read_json_body()
                api_key = (body.get('apiKey') or '').strip()
                model = (body.get('model') or '').strip()
                updates = {}
                if 'apiKey' in body:
                    updates['GEMINI_API_KEY'] = api_key
                if model:
                    updates['GEMINI_MODEL'] = model
                write_env_file(updates)
                payload = self.status_payload()
                payload['saved'] = True
                payload['envPath'] = ENV_PATH
                return self.send_json(200, payload)

            if route == '/api/ai/models' and method == 'GET':
                config = get_config()
                data, _ = gemini_request('/v1beta/models', None, config, method='GET')
                models = []
                for item in data.get('models', []):
                    methods = item.get('supportedGenerationMethods') or []
                    if methods and 'generateContent' not in methods:
                        continue
                    name = (item.get('name') or '').replace('models/', '')
                    if name:
                        models.append({'name': name, 'displayName': item.get('displayName') or name})
                return self.send_json(200, {'models': models})

            if route == '/api/ai/test' and method == 'POST':
                body = self.read_json_body()
                config = get_config()
                model = (body.get('model') or '').strip() or config['model']
                started = time.time()
                result = generate_content(
                    model,
                    'ตอบสั้น ๆ เป็นภาษาไทยตามที่ผู้ใช้ขอ',
                    'ตอบกลับด้วยคำว่า "พร้อมใช้งาน" เพียงคำเดียว',
                    config,
                    max_tokens=32,
                )
                return self.send_json(200, {
                    'ok': True,
                    'model': model,
                    'latencyMs': int((time.time() - started) * 1000),
                    'reply': result['text'].strip()[:120],
                    'usage': result['usage'],
                })

            if route == '/api/ai/fix-batch' and method == 'POST':
                body = self.read_json_body()
                items = body.get('items') or []
                if not isinstance(items, list) or not items:
                    return self.send_json(400, {'error': 'ไม่ได้ส่งรายการที่ต้องแก้มา'})
                if len(items) > 60:
                    return self.send_json(400, {'error': 'ส่งได้ครั้งละไม่เกิน 60 จุด'})
                clean_items = []
                for item in items:
                    spot = (item.get('spot') or '').strip()
                    if not spot or len(spot) > 400:
                        continue
                    clean_items.append({
                        'id': str(item.get('id') or ('item-%d' % len(clean_items))),
                        'spot': spot,
                        'context': (item.get('context') or '').strip()[:4000],
                    })
                if not clean_items:
                    return self.send_json(400, {'error': 'ไม่มีรายการที่ใช้งานได้'})

                config = get_config()
                model = (body.get('model') or '').strip() or config['model']
                started = time.time()
                result = generate_content(
                    model,
                    SYSTEM_INSTRUCTION,
                    build_batch_prompt(clean_items),
                    config,
                    max_tokens=min(8192, 220 * len(clean_items) + 256),
                    schema=BATCH_SCHEMA,
                )
                try:
                    parsed = json.loads(result['text'])
                except ValueError:
                    return self.send_json(502, {'error': 'Gemini ตอบกลับมาไม่ใช่ JSON ที่อ่านได้'})
                if not isinstance(parsed, list):
                    return self.send_json(502, {'error': 'Gemini ตอบกลับมาไม่ใช่รายการ'})
                results = [
                    {'id': str(row.get('id')), 'text': row.get('fixed_text')}
                    for row in parsed
                    if isinstance(row, dict) and row.get('id') is not None
                ]
                return self.send_json(200, {
                    'results': results,
                    'model': model,
                    'requested': len(clean_items),
                    'attempts': result['attempts'],
                    'latencyMs': int((time.time() - started) * 1000),
                    'usage': result['usage'],
                })

            if route == '/api/ai/fix' and method == 'POST':
                body = self.read_json_body()
                spot = (body.get('spot') or '').strip()
                context = (body.get('context') or '').strip()
                if not spot:
                    return self.send_json(400, {'error': 'ไม่ได้ส่งข้อความที่ต้องแก้มา'})
                if len(spot) > 400 or len(context) > 4000:
                    return self.send_json(400, {'error': 'ข้อความยาวเกินกำหนด'})
                config = get_config()
                model = (body.get('model') or '').strip() or config['model']
                started = time.time()
                result = generate_content(
                    model, SYSTEM_INSTRUCTION, build_fix_prompt(spot, context or spot), config
                )
                return self.send_json(200, {
                    'text': result['text'],
                    'model': model,
                    'attempts': result['attempts'],
                    'latencyMs': int((time.time() - started) * 1000),
                    'usage': result['usage'],
                })

            return self.send_json(404, {'error': 'ไม่พบปลายทาง ' + route})

        except GeminiError as exc:
            headers = {'Retry-After': str(exc.retry_after)} if exc.retry_after else None
            return self.send_json(exc.status, {'error': exc.message}, headers)
        except Exception as exc:  # กันเซิร์ฟเวอร์ล้มจากข้อผิดพลาดที่ไม่คาดคิด
            sys.stderr.write('API error: %r\n' % exc)
            return self.send_json(500, {'error': 'เกิดข้อผิดพลาดในเซิร์ฟเวอร์: %s' % exc})

    def status_payload(self):
        config = get_config()
        return {
            'configured': bool(config['apiKey']),
            'model': config['model'],
            'defaultModel': DEFAULT_MODEL,
            'keyHint': key_hint(config['apiKey']),
            'source': config['source'],
            'envFile': os.path.basename(ENV_PATH),
            'apiBase': config['apiBase'],
        }

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        super().end_headers()

    def log_message(self, fmt, *args):
        sys.stderr.write('  %s\n' % (fmt % args))


class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


def main():
    port = DEFAULT_PORT
    if len(sys.argv) > 1:
        try:
            port = int(sys.argv[1])
        except ValueError:
            print('พอร์ตต้องเป็นตัวเลข เช่น: python3 server.py 9000')
            return 1

    while True:
        try:
            httpd = Server(('127.0.0.1', port), Handler)
            break
        except OSError:
            print('พอร์ต %d ถูกใช้อยู่ ลองพอร์ต %d แทน' % (port, port + 1))
            port += 1
            if port > DEFAULT_PORT + 20:
                print('หาพอร์ตว่างไม่ได้')
                return 1

    config = get_config()
    url = 'http://127.0.0.1:%d/' % port
    print('=' * 58)
    print(' แปลง PDF เป็น Markdown — ทำงานในเครื่องทั้งหมด')
    print(' เปิดเบราว์เซอร์ที่: %s' % url)
    if config['apiKey']:
        print(' Gemini API: ตั้งค่าแล้ว (%s, โมเดล %s)' % (key_hint(config['apiKey']), config['model']))
    else:
        print(' Gemini API: ยังไม่ได้ตั้งค่า (ใส่คีย์ได้ในหน้าตั้งค่าของเว็บ)')
    print(' กด Ctrl+C เพื่อหยุดเซิร์ฟเวอร์')
    print('=' * 58)
    if os.environ.get('NO_BROWSER') != '1':
        try:
            webbrowser.open(url)
        except Exception:
            pass
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print('\nปิดเซิร์ฟเวอร์แล้ว')
    finally:
        httpd.server_close()
    return 0


if __name__ == '__main__':
    sys.exit(main())
