@echo off
title ReachCLI - Modo Debug
color 0A
echo ============================================
echo        ReachCLI - Iniciando (com console)
echo ============================================
echo.
cd /d "%~dp0"
call iniciar_core.bat
if errorlevel 1 (
    echo.
    echo [ERRO] Verifique: Python 3.10+ e Node.js instalados.
    pause
)
