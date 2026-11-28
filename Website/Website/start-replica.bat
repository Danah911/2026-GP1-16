@echo off
setlocal
cd /d "%~dp0"
if not exist "ml_backend\.venv\Scripts\python.exe" (
  echo Python environment missing. Follow RUN-LOCALLY.txt first.
  pause
  exit /b 1
)
if not exist "website\REPLICA\node_modules\pg" (
  echo Website dependencies missing. Follow RUN-LOCALLY.txt first.
  pause
  exit /b 1
)
if not exist "website\REPLICA\.env" (
  echo Private database settings missing. Follow RUN-LOCALLY.txt first.
  pause
  exit /b 1
)
rem Both child processes inherit these local-only settings.
set "PORT=8792"
set "BIND_HOST=127.0.0.1"
set "MODEL_API_URL=http://127.0.0.1:8000"
set "NODE_ENV=development"
start "REPLICA Prediction API" /D "%~dp0ml_backend" cmd /k ".venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000"
start "REPLICA Website" /D "%~dp0website\REPLICA" cmd /k "npm.cmd start"
echo Open http://127.0.0.1:8792 after both windows report successful startup.
echo Stop each service with Ctrl+C in its window.
pause
