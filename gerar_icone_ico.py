#!/usr/bin/env python
"""
Gera static/Logo.ico a partir de static/Logo.png para uso em atalhos do Windows.
Execute na raiz do projeto: python gerar_icone_ico.py
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent
PNG = ROOT / "static" / "Logo.png"
ICO = ROOT / "static" / "Logo.ico"

def main():
    if not PNG.exists():
        print("Arquivo não encontrado:", PNG)
        return 1
    try:
        from PIL import Image
    except ImportError:
        print("Instale o Pillow: pip install Pillow")
        return 1
    img = Image.open(PNG)
    if img.mode in ("RGBA", "P"):
        img = img.convert("RGBA")
    else:
        img = img.convert("RGB")
    sizes = [(256, 256), (48, 48), (32, 32), (16, 16)]
    img.save(ICO, format="ICO", sizes=sizes)
    print("Gerado:", ICO)
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
