@echo off
title ReachCLI - Core
cd /d "%~dp0"

set PY=
if not defined PY python --version >nul 2>&1 && set PY=python
if not defined PY py -3.12 --version >nul 2>&1 && set PY=py -3.12
if not defined PY py -3.11 --version >nul 2>&1 && set PY=py -3.11
if not defined PY py -3.10 --version >nul 2>&1 && set PY=py -3.10
if not defined PY py -3.9 --version >nul 2>&1 && set PY=py -3.9
if not defined PY py -3 --version >nul 2>&1 && set PY=py -3
if not defined PY py --version >nul 2>&1 && set PY=py
if not defined PY (
  wscript "%~dp0erro_python.vbs"
  exit /b 1
)

if not exist "frontend\node_modules" (
  echo Instalando dependencias do frontend...
  cd frontend
  call npm install
  cd ..
)

echo Iniciando Backend (Django)...
start "ReachCLI Backend" cmd /k "%PY% manage.py runserver 0.0.0.0:8000"
echo Iniciando Frontend (Vite)...
start "ReachCLI Frontend" cmd /k "cd /d ""%~dp0frontend"" && npm run dev"

echo Aguardando servicos...
timeout /t 5 /nobreak >nul
node wait-ports.js
if errorlevel 1 (
  echo ERRO: Portas nao respondem. Verifique os processos Backend e Frontend.
  pause
  exit /b 1
)

echo Iniciando Electron...
cd frontend
npx electron . --dev --no-spawn
cd ..
exit /b 0
