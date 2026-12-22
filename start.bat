@echo off
REM Porneste backend-ul (FastAPI :8000, cu GPU din backend\.venv) si frontend-ul (Next.js :3000)
cd /d "%~dp0"
set PY=python
if exist backend\.venv\Scripts\python.exe set PY=%~dp0backend\.venv\Scripts\python.exe
start "RAG Backend" cmd /k "cd backend && "%PY%" main.py"
cd frontend
if not exist node_modules call npm install
if not exist .next\BUILD_ID call npm run build
start "RAG Frontend" cmd /k "npx next start -p 3000"
timeout /t 4 >nul
start http://localhost:3000
