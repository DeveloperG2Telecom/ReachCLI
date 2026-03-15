# Documentação ReachCLI

- **REACT_MIGRATION.md** – Migração para React
- **RELATORIO_SISTEMA_E_DADOS.md** – Relatório do sistema e dados
- **CRUD_EQUIPAMENTOS_CONFERENCIA.md** – Conferência do CRUD de equipamentos
- **CONFIGURACAO_SUPABASE.md** – Configuração do Supabase
- **mib/** – Arquivos MIB para SNMP (ex.: 296_Central_Monitoramento_4_1_0.mib.txt)

## Como iniciar o sistema

| Forma | Uso |
|-------|-----|
| **Iniciar ReachCLI** (atalho) | Duplo clique no atalho na pasta do projeto. Usa o ícone da logo. Crie o atalho uma vez executando **Criar_atalho_Iniciar.vbs**. |
| **iniciar.vbs** | Launcher sem janela CMD; inicia backend + frontend + Electron. |
| **iniciar.bat** | Mesmo que o atalho; se executado com console visível, use **iniciar_debug.bat**. |
| **iniciar_sistema.py** | Inicia backend + Vite e abre no **navegador** (sem Electron). |

**Ícone da logo no iniciar:** O atalho usa `static/Logo.ico` (o Windows exibe ícones em atalhos apenas com .ico). Se ainda não existir `static/Logo.ico`, execute **gerar_icone_ico.py** (gera o .ico a partir de `static/Logo.png`). Depois execute **Criar_atalho_Iniciar.vbs** para criar o atalho *Iniciar ReachCLI.lnk* com o ícone. Se o atalho já existir e estiver sem ícone, apague-o e execute o VBS de novo.

## Estrutura do Projeto

```
ReachCLI/
├── docs/                  # Documentação (este diretório)
├── frontend/              # React + Vite + Electron
│   ├── electron/          # Main process, splash
│   └── src/               # App, páginas, contextos, API
├── monitoramento/         # App Django (models, views, APIs, migrations)
├── reachcli_web/          # Projeto Django (settings, urls)
├── services/              # Serviços (database, SNMP, OLT, HTTP)
├── sql/                   # Scripts SQL (Supabase)
├── static/                # Logo.png, CSS, áudios (assets estáticos)
├── templates/             # react_app.html
├── iniciar.vbs            # Launcher principal (sem console)
├── iniciar.bat            # Script de inicialização
├── iniciar_core.bat       # Iniciar com janelas CMD visíveis (debug)
├── iniciar_debug.bat      # Atalho para iniciar_core.bat
├── Criar_atalho_Iniciar.vbs  # Cria atalho com ícone da logo
├── run_hidden.vbs         # Executa comando em janela oculta
├── wait-ports.js          # Espera portas 8000 e 5173
├── manage.py              # Django manage
└── requirements.txt       # Dependências Python
```
