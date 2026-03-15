@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0"
set "RESULTADO=%TEMP%\reachcli_verificacao.txt"
set "PASTA_ERROS=%~dp0erros"
set "LOG_ERRO=%PASTA_ERROS%\erro_%RANDOM%_%RANDOM%.txt"

set PY=
set ERRO=
set DETALHES=

REM Testa Python: python, py, py -3.12, py -3.11, py -3.10, py -3.9, py -3
python --version >nul 2>&1 && set PY=python && goto :found_py
py -3.12 --version >nul 2>&1 && set PY=py -3.12 && goto :found_py
py -3.11 --version >nul 2>&1 && set PY=py -3.11 && goto :found_py
py -3.10 --version >nul 2>&1 && set PY=py -3.10 && goto :found_py
py -3.9 --version >nul 2>&1 && set PY=py -3.9 && goto :found_py
py -3 --version >nul 2>&1 && set PY=py -3 && goto :found_py
py --version >nul 2>&1 && set PY=py && goto :found_py

set ERRO=PYTHON
set "DETALHES=Python nao encontrado. Testados: python, py, py -3.12, py -3.11, py -3.10, py -3.9, py -3. Instale Python 3.9+ ou o Python Launcher (py) e adicione ao PATH."
goto :salvar_erro

:found_py
REM Testa se manage.py funciona com o Python encontrado
"%PY%" -c "import django" >nul 2>&1
if errorlevel 1 (
  set ERRO=DJANGO
  set "DETALHES=Python encontrado mas Django nao instalado. Execute: %PY% -m pip install -r requirements.txt"
  goto :salvar_erro
)

REM Testa Node.js
node --version >nul 2>&1
if errorlevel 1 (
  set ERRO=NODE
  set "DETALHES=Node.js nao encontrado. Instale em https://nodejs.org e reinicie o computador."
  goto :salvar_erro
)

REM Testa npm
npm --version >nul 2>&1
if errorlevel 1 (
  set ERRO=NPM
  set "DETALHES=npm nao encontrado. Reinstale o Node.js em https://nodejs.org"
  goto :salvar_erro
)

REM Sucesso - salva em resultado e em python_cmd.txt para o batch usar
echo OK> "%RESULTADO%"
echo PY=%PY%>> "%RESULTADO%"
echo PY=%PY%> "%~dp0python_cmd.txt"
exit /b 0

:salvar_erro
if not exist "%PASTA_ERROS%" mkdir "%PASTA_ERROS%"
(
  echo ReachCLI - Log de Erro de Verificacao
  echo ====================================
  echo Data: %date% %time%
  echo.
  echo ERRO: !ERRO!
  echo.
  echo Detalhes: !DETALHES!
  echo.
  echo Comandos testados:
  echo - python --version
  echo - py --version
  echo - py -3.12 --version
  echo - py -3.11 --version
  echo - py -3.10 --version
  echo - py -3.9 --version
  echo - py -3 --version
  echo - node --version
  echo - npm --version
) > "%LOG_ERRO%"
echo ERRO> "%RESULTADO%"
echo LOG=%LOG_ERRO%>> "%RESULTADO%"
exit /b 1
