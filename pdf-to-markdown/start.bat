@echo off
REM เปิดเว็บแอปแปลง PDF เป็น Markdown ในเครื่อง (Windows)
cd /d "%~dp0"
set PORT=%1
if "%PORT%"=="" set PORT=8080

where python >nul 2>nul
if %ERRORLEVEL%==0 (
  python server.py %PORT%
  goto :eof
)

where py >nul 2>nul
if %ERRORLEVEL%==0 (
  py -3 server.py %PORT%
  goto :eof
)

where node >nul 2>nul
if %ERRORLEVEL%==0 (
  node server.js %PORT%
  goto :eof
)

echo ไม่พบ Python หรือ Node.js ในเครื่อง กรุณาติดตั้งอย่างใดอย่างหนึ่งก่อน
pause
