#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
ReachCLI - Iniciar sistema
Um único console. Execute: python iniciar_sistema.py
"""

import os
import sys
import time
import socket
import subprocess
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
os.chdir(BASE_DIR)

FRONTEND_URL = "http://localhost:5173"
CREATE_NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0


def porta_pronta(porta, timeout=60):
    fim = time.time() + timeout
    while time.time() < fim:
        try:
            s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            s.settimeout(0.5)
            if s.connect_ex(("127.0.0.1", porta)) == 0:
                s.close()
                return True
        except Exception:
            pass
        time.sleep(0.15)
    return False


print("=" * 45)
print("       ReachCLI - Iniciando")
print("=" * 45)

print("\n[1/3] Backend...")
subprocess.Popen(
    [sys.executable, "manage.py", "runserver", "0.0.0.0:8000"],
    cwd=BASE_DIR,
    stdout=subprocess.DEVNULL,
    stderr=subprocess.DEVNULL,
    creationflags=CREATE_NO_WINDOW,
)

if not porta_pronta(8000):
    print("     ERRO: Backend nao iniciou")
    input("\nPressione Enter para sair...")
    sys.exit(1)
print("     OK")

print("[2/3] Frontend...")
fd = BASE_DIR / "frontend"
if not (fd / "node_modules").exists():
    print("     Instalando dependencias (npm install)...")
    r = subprocess.run(["npm", "install"], cwd=fd, shell=True, capture_output=True, env=os.environ)
    if r.returncode != 0:
        print("     ERRO: npm install falhou. Instale Node.js: https://nodejs.org")
        input("\nPressione Enter para sair...")
        sys.exit(1)

# .bat com PATH do registro + locais do Node (ambiente do script pode nao ter Node)
bat = fd / "_iniciar_dev.bat"
paths_node = (
    r"C:\Program Files\nodejs",
    r"C:\Program Files (x86)\nodejs",
    os.path.expandvars(r"%APPDATA%\npm"),
    os.path.expandvars(r"%APPDATA%\nvm\current"),
    os.path.expandvars(r"%LOCALAPPDATA%\Programs\nodejs"),
    os.path.expandvars(r"%USERPROFILE%\.volta\bin"),
)
path_extra = ";".join(p for p in paths_node if p and os.path.exists(p))
# PATH do registro do Windows (igual ao do terminal do usuario)
try:
    import winreg
    for hkey, subkey in [(winreg.HKEY_CURRENT_USER, r"Environment"), (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment")]:
        try:
            k = winreg.OpenKey(hkey, subkey)
            path_reg, _ = winreg.QueryValueEx(k, "Path")
            winreg.CloseKey(k)
            if path_reg:
                path_extra = (path_extra + ";" + path_reg) if path_extra else path_reg
        except Exception:
            pass
except ImportError:
    pass
bat.write_text(
    f'@echo off\ncd /d "%~dp0"\n'
    f'set "PATH={path_extra};%PATH%"\n'
    'npm run dev\n',
    encoding='utf-8',
)
try:
    proc = subprocess.Popen(
        [str(bat)],
        cwd=fd,
        shell=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
finally:
    try:
        bat.unlink()
    except Exception:
        pass

if not porta_pronta(5173, timeout=30):
    print("     ERRO: Frontend nao iniciou")
    print("     Verifique: Node.js instalado? Execute 'npm run dev' na pasta frontend")
    input("\nPressione Enter para sair...")
    sys.exit(1)
print("     OK")

print("[3/3] Navegador...")
try:
    import webbrowser
    webbrowser.open(FRONTEND_URL)
except Exception:
    os.system(f'start "" "{FRONTEND_URL}"' if sys.platform == "win32" else f"xdg-open {FRONTEND_URL}")
print("     OK")

print("\n" + "=" * 45)
print(f"  Pronto! {FRONTEND_URL}")
print("=" * 45)
print("\nFeche esta janela para encerrar o sistema.\n")
input("Pressione Enter para fechar...")
