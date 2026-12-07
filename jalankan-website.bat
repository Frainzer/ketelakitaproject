@echo off
setlocal
cd /d "%~dp0"

echo ==================================================
echo   KETELA KITA - Menjalankan Server Website Lokal
echo ==================================================
echo.

node -v >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js tidak ditemukan di PATH.
  echo Silakan install Node.js terlebih dahulu dari https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/3] Menginstall dependensi npm...
  call npm install
  if errorlevel 1 (
    echo [ERROR] Gagal menjalankan npm install.
    pause
    exit /b 1
  )
)

echo [2/3] Memastikan database siap...
node src/initDb.js
if errorlevel 1 (
  echo [ERROR] Gagal inisialisasi database.
  pause
  exit /b 1
)

echo [3/3] Menjalankan server di http://localhost:3000 ...
echo Tekan Ctrl+C untuk menghentikan server.
echo.
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:3000'"

node server.js
if errorlevel 1 (
  echo.
  echo Server berhenti dengan error.
  pause
)
