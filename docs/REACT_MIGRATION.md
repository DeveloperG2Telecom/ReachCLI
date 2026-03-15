# Migração para React - ReachCLI

Todas as telas estáticas HTML foram migradas para React.

## O que foi feito

- **Frontend React** em `frontend/` com Vite
- **Contextos globais**: AuthContext, ThemeContext, EquipmentsContext, LoadingProvider
- **Componentes compartilhados**: Layout, Navbar, LoadingOverlay
- **Páginas**: Dashboard, Monitoramento, Equipamentos, Alertas, Mapa, Relatórios, Configurações, Teste SNMP, HTTP/HTTPS, DNS
- **API** `/api/auth/me/` para obter usuário atual
- **Login** permanece em Django (`/login/`) - formulário HTML
- **Templates antigos** removidos (base, dashboard, monitoramento, equipamentos, alertas, configuracoes, relatorios, mapa, teste_snmp, http_https, dns, telemetria)

## Como rodar

### Desenvolvimento
1. Django: `python manage.py runserver`
2. React: `cd frontend && npm run dev`
3. Login em http://localhost:8000/login/
4. App React em http://localhost:5173 (proxy para APIs em 8000)

### Produção
1. `cd frontend && npm run build`
2. `python manage.py runserver` (ou gunicorn etc.)
3. Acesse http://localhost:8000/ - faz login e entra no React

## Estrutura do Frontend

```
frontend/
├── src/
│   ├── api/          # client.js, endpoints.js
│   ├── components/   # Layout, Navbar, LoadingOverlay
│   ├── context/      # AuthContext, ThemeContext, EquipmentsContext
│   ├── pages/        # Uma pasta por tela
│   ├── App.jsx
│   └── main.jsx
├── package.json
└── vite.config.js
```
