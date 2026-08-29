#!/usr/bin/env bash
# เปิดเว็บแอปแปลง PDF เป็น Markdown ในเครื่อง (macOS / Linux)
set -euo pipefail
cd "$(dirname "$0")"
PORT="${1:-8080}"

if command -v python3 >/dev/null 2>&1; then
  exec python3 server.py "$PORT"
elif command -v node >/dev/null 2>&1; then
  exec node server.js "$PORT"
elif command -v python >/dev/null 2>&1; then
  exec python server.py "$PORT"
else
  echo "ไม่พบ python3 หรือ node ในเครื่อง — กรุณาติดตั้งอย่างใดอย่างหนึ่งก่อน" >&2
  exit 1
fi
