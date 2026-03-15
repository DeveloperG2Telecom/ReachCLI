# ReachCLI - Frontend React

Frontend React reativo do sistema ReachCLI.

## Desenvolvimento

```bash
cd frontend
npm install
npm run dev
```

Acesse http://localhost:5173. O Vite faz proxy de `/api`, `/login`, `/logout` e `/static` para o Django em http://127.0.0.1:8000.

**Importante:** Faça login primeiro em http://localhost:8000/login/ para obter a sessão, depois acesse o React.

## Produção

```bash
cd frontend
npm install
npm run build
```

O build gera os arquivos em `frontend/dist/`. O Django serve esses arquivos automaticamente quando a pasta existe.

## Estrutura

- `src/api/` - Cliente API e endpoints
- `src/components/` - Componentes compartilhados (Layout, Navbar, LoadingOverlay)
- `src/context/` - Contextos globais (Auth, Theme, Equipments)
- `src/pages/` - Páginas da aplicação
