# Estrutura do projeto e limpeza

## Resumo da organização

- **Logo:** Mantida em `static/Logo.png`. Para atalhos no Windows use `static/Logo.ico` (gerado por `gerar_icone_ico.py`).
- **Atalho com ícone:** Gere o ícone com `python gerar_icone_ico.py` (se não existir `static/Logo.ico`). Depois execute `Criar_atalho_Iniciar.vbs` para criar o atalho *Iniciar ReachCLI.lnk* com o ícone da logo.
- **Arquivos removidos:** `Logo.png` (raiz), `package-lock.json` (raiz, sem `package.json` correspondente).

## O que NÃO versionar / ignorar

- `*.lnk` – atalhos (criados localmente por `Criar_atalho_Iniciar.vbs`)
- `build/`, `dist/` – saída de empacotamento (ex.: PyInstaller)
- `__pycache__/`, `*.pyc`, `venv/`, `.env` – já cobertos pelo `.gitignore`

## Estrutura de pastas

| Pasta | Uso |
|-------|-----|
| `frontend/` | React + Vite + Electron; `electron/` = main process e splash |
| `monitoramento/` | App Django: models, views, APIs, migrations, templates |
| `reachcli_web/` | Settings, urls, ASGI/WSGI do projeto Django |
| `services/` | database, http_tester, snmp_collector, olt_telnet_collector |
| `static/` | Logo.png, CSS, áudios (assets servidos pelo Django) |
| `templates/` | `react_app.html` (carrega o frontend React) |
| `docs/` | Documentação e MIB |
| `sql/` | Scripts SQL (ex.: Supabase) |

## Scripts de início (raiz)

| Arquivo | Função |
|---------|--------|
| `iniciar.vbs` | Launcher sem console; inicia backend + Vite + Electron |
| `iniciar.bat` | Chamado pelo VBS com `--hidden` ou usado manualmente |
| `iniciar_core.bat` | Inicia com janelas CMD visíveis (debug) |
| `iniciar_debug.bat` | Atalho para `iniciar_core.bat` |
| `iniciar_sistema.py` | Inicia backend + Vite e abre no navegador (sem Electron) |
| `gerar_icone_ico.py` | Gera `static/Logo.ico` a partir do PNG (necessário para o ícone do atalho) |
| `Criar_atalho_Iniciar.vbs` | Cria atalho *Iniciar ReachCLI.lnk* com ícone da logo (usa `static/Logo.ico`) |
