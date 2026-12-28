@echo off
REM Porneste backend-ul (FastAPI, cu GPU din backend\.venv) si frontend-ul (Next.js :3000)
REM Portul backend-ului: 8000; daca e ocupat de alt program, se foloseste automat 8001.
cd /d "%~dp0"
set PY=python
if exist backend\.venv\Scripts\python.exe set PY=%~dp0backend\.venv\Scripts\python.exe

set BACKEND_PORT=8000
netstat -ano | findstr /R /C:":8000 .*LISTENING" >nul && set BACKEND_PORT=8001
if not "%BACKEND_PORT%"=="8000" echo Portul 8000 este ocupat de alt program - backend-ul porneste pe %BACKEND_PORT%.

start "RAG Backend" cmd /k "cd backend && set RAG_PORT=%BACKEND_PORT% && "%PY%" main.py"
cd frontend
if not exist node_modules call npm install
REM portul backend-ului intra in build: reconstruieste cand se schimba
set NEXT_PUBLIC_API_PORT=%BACKEND_PORT%
set BUILT_PORT=
if exist .next\API_PORT set /p BUILT_PORT=<.next\API_PORT
if not exist .next\BUILD_ID goto build
if not "%BUILT_PORT%"=="%BACKEND_PORT%" goto build
REM cod frontend modificat dupa ultimul build -> reconstruieste
set STALE=no
for /f %%i in ('powershell -NoProfile -Command "if ((Get-ChildItem src,public,next.config.ts,package.json -Recurse -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1).LastWriteTime -gt (Get-Item .next\BUILD_ID).LastWriteTime) { 'yes' } else { 'no' }"') do set STALE=%%i
if "%STALE%"=="yes" goto build
goto run
:build
call npm run build
> .next\API_PORT echo %BACKEND_PORT%
:run
start "RAG Frontend" cmd /k "npx next start -p 3000"
timeout /t 4 >nul
start http://localhost:3000
