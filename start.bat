@echo off
REM Porneste backend-ul (FastAPI, cu GPU din backend\.venv) si frontend-ul (Next.js :3000)
REM Portul backend-ului: 8000; daca e ocupat de alt program, se foloseste automat 8001.
cd /d "%~dp0"

REM Baza de date a indexului (ChromaDB) are nevoie de Microsoft Visual C++ Runtime
if exist "%SystemRoot%\System32\msvcp140.dll" goto vc_ok
echo Lipseste Microsoft Visual C++ Runtime. Il instalez - confirmati in fereastra Windows care apare.
winget install --id Microsoft.VCRedist.2015+.x64 --exact --silent --accept-source-agreements --accept-package-agreements
if not exist "%SystemRoot%\System32\msvcp140.dll" goto no_vc
:vc_ok

REM Mediul Python al backend-ului. Serverul Ollama NU trebuie instalat aici: se poate conecta unul din retea
REM (Administrare - Modele AI - Servere AI).
set VENV=%~dp0backend\.venv
set PY=%VENV%\Scripts\python.exe
set PIP="%PY%" -m pip install --disable-pip-version-check --timeout 120 --retries 10 --prefer-binary
if exist "%PY%" goto venv_ok
echo Prima pornire: creez mediul Python in backend\.venv
python -c "import sys; sys.exit(sys.version_info < (3, 12))"
if errorlevel 1 goto no_python
python -m venv "%VENV%"
if errorlevel 1 goto no_python
:venv_ok
fc /b backend\requirements.txt "%VENV%\instalat-baza.txt" >nul 2>&1 && goto base_ok
echo Instalez pachetele backend-ului. Prima data poate dura cateva minute...
findstr /V /B "easyocr transformers" backend\requirements.txt > "%VENV%\requirements-baza.txt"
REM pip nou: reia descarcarile intrerupte. Pe o retea instabila se reincearca; ce s-a descarcat ramane in cache.
"%PY%" -m pip install -q --disable-pip-version-check --upgrade pip
set TRY=0
:pip_try
%PIP% -r "%VENV%\requirements-baza.txt" && goto pip_done
set /a TRY+=1
if %TRY% GEQ 5 goto pip_failed
echo Conexiune intrerupta - reincerc (%TRY% din 4)...
goto pip_try
:pip_done
copy /y backend\requirements.txt "%VENV%\instalat-baza.txt" >nul
:base_ok
REM OCR si reranker: pachete mari si optionale, instalate separat, fara sa intarzie pornirea
fc /b backend\requirements.txt "%VENV%\instalat-tot.txt" >nul 2>&1 && goto extra_ok
echo OCR-ul si reranker-ul se instaleaza intr-o fereastra separata; aplicatia porneste fara ele.
start "RAG - instalare OCR si reranker" /min cmd /c "%PIP% -r backend\requirements.txt && copy /y backend\requirements.txt "%VENV%\instalat-tot.txt""
:extra_ok

set BACKEND_PORT=8000
netstat -ano | findstr /R /C:":8000 .*LISTENING" >nul && set BACKEND_PORT=8001
if not "%BACKEND_PORT%"=="8000" echo Portul 8000 este ocupat de alt program - backend-ul porneste pe %BACKEND_PORT%.

start "RAG Backend" cmd /k "cd backend && set RAG_PORT=%BACKEND_PORT% && "%PY%" main.py"
cd frontend
set TRY=0
:npm_try
if exist node_modules\.bin\next.cmd goto npm_done
if %TRY% GEQ 5 goto npm_failed
if not "%TRY%"=="0" echo Conexiune intrerupta - reincerc (%TRY% din 4)...
set /a TRY+=1
call npm install --no-audit --no-fund --fetch-retries=5 --fetch-timeout=600000
goto npm_try
:npm_done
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
exit /b 0

:no_vc
echo.
echo EROARE: instalati manual Microsoft Visual C++ Runtime, apoi porniti din nou start.bat:
echo   https://aka.ms/vs/17/release/vc_redist.x64.exe
pause
exit /b 1
:no_python
echo.
echo EROARE: este nevoie de Python 3.12 sau mai nou (python.org), adaugat in PATH.
pause
exit /b 1
:npm_failed
echo.
echo EROARE: instalarea interfetei (npm) nu a reusit. Verificati conexiunea la internet si porniti din nou start.bat.
pause
exit /b 1
:pip_failed
echo.
echo EROARE: instalarea pachetelor nu a reusit. Verificati conexiunea la internet si porniti din nou start.bat.
pause
exit /b 1
