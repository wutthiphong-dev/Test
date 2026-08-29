#!/usr/bin/env python3
"""เซิร์ฟเวอร์เล็ก ๆ สำหรับเปิดเว็บแอปแปลง PDF เป็น Markdown ในเครื่องตัวเอง

ใช้งาน:
    python3 server.py            # เปิดที่ http://127.0.0.1:8080
    python3 server.py 9000       # กำหนดพอร์ตเอง

หมายเหตุ: ผูกกับ 127.0.0.1 เท่านั้น เครื่องอื่นในเครือข่ายจึงเข้าไม่ได้
"""
import http.server
import os
import socketserver
import sys
import webbrowser

ROOT = os.path.dirname(os.path.abspath(__file__))
DEFAULT_PORT = 8080


class Handler(http.server.SimpleHTTPRequestHandler):
    """เสิร์ฟไฟล์จากโฟลเดอร์โปรเจกต์ พร้อม MIME type ที่ถูกต้อง"""

    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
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

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        # ปิด cache ระหว่างพัฒนา และกันไม่ให้ฝังในหน้าเว็บอื่น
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

    url = 'http://127.0.0.1:%d/' % port
    print('=' * 58)
    print(' แปลง PDF เป็น Markdown — ทำงานในเครื่องทั้งหมด')
    print(' เปิดเบราว์เซอร์ที่: %s' % url)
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
