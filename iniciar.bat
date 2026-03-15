@echo off
title ReachCLI
cd /d "%~dp0"

if not "%1"=="--hidden" (
  start "" wscript "%~dp0iniciar.vbs"
  exit /b
)

REM Garante PATH com Node e Python quando iniciado pelo VBS (ambiente limitado)
set "PATH=C:\Program Files\nodejs;C:\Program Files (x86)\nodejs;%APPDATA%\npm;%APPDATA%\nvm\current;%LOCALAPPDATA%\Programs\nodejs;%USERPROFILE%\.volta\bin;%PATH%"

if not exist "frontend\node_modules" (
    cd frontend
    call npm install
    cd ..
)

set PY=
REM python, py, py -3.12, py -3.11, py -3.10, py -3.9, py -3
if not defined PY python --version >nul 2>&1 && set PY=python
if not defined PY py -3.12 --version >nul 2>&1 && set PY=py -3.12
if not defined PY py -3.11 --version >nul 2>&1 && set PY=py -3.11
if not defined PY py -3.10 --version >nul 2>&1 && set PY=py -3.10
if not defined PY py -3.9 --version >nul 2>&1 && set PY=py -3.9
if not defined PY py -3 --version >nul 2>&1 && set PY=py -3
if not defined PY py --version >nul 2>&1 && set PY=py
if not defined PY (wscript "%~dp0erro_python.vbs" & exit /b 1)

cscript //nologo "%~dp0run_hidden.vbs" "%~dp0" "%PY% manage.py runserver 0.0.0.0:8000"
cscript //nologo "%~dp0run_hidden.vbs" "%~dp0frontend" "npm run dev"

timeout /t 3 /nobreak >nul
node wait-ports.js >nul 2>&1

cd frontend
npx electron . --dev --no-spawn
cd ..
exit
