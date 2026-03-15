# Configuração do Supabase (banco principal)

## Problema: equipamentos só aparecem localmente

Se os equipamentos **atualizam na tela mas não vão para o Supabase**, o backend está usando o **fallback SQLite** porque as credenciais do Supabase não estão configuradas.

## Solução: configurar variáveis de ambiente

1. **Crie o arquivo `.env`** na raiz do projeto (ao lado de `manage.py`):
   ```
   ReachCLI/
   ├── .env          ← crie este arquivo
   ├── .env.example  ← use como modelo
   ├── manage.py
   └── ...
   ```

2. **Copie o `.env.example`** e preencha com os dados do Supabase:
   ```bash
   copy .env.example .env
   ```

3. **Obtenha as credenciais** no Supabase:
   - Acesse [supabase.com](https://supabase.com) → seu projeto
   - **Project Settings** → **Database**
   - Em **Connection string**, use a opção **Connection pooler** (Session mode)
   - Extraia: Host, Database, Port, User, Password

4. **Preencha o `.env`** com estes nomes **exatos**:
   ```
   user=postgres.XXXXXXXX
   password=sua_senha_aqui
   host=aws-0-xx-xx-x.pooler.supabase.com
   port=6543
   dbname=postgres
   ```

   > O `user` no pooler geralmente é `postgres.` + o **project reference** (ex.: `postgres.abcdefghijklmnop`).

5. **Reinicie o sistema** (Django) para carregar o novo `.env`.

## Verificar se está funcionando

- No **console do Django** (onde roda `manage runserver`), ao iniciar ou carregar equipamentos, deve aparecer:
  - `[SUPABASE] OK! Carregados X equipamentos do banco principal`
  - `[EQUIPAMENTO] Salvo no Supabase com ID: ...`

- Se aparecer:
  - `[DATABASE] Configurações do banco de dados incompletas`
  - `[EQUIPAMENTO] Salvando no SQLite local (fallback)...`

  → O Supabase **não está configurado**. Verifique o `.env`.

## Variáveis esperadas

| Variável | Descrição |
|----------|-----------|
| `user` | Usuário PostgreSQL (pooler: `postgres.XXXXX`) |
| `password` | Senha do banco |
| `host` | Host do pooler (ex.: `aws-0-sa-east-1.pooler.supabase.com`) |
| `port` | 6543 (pooler) ou 5432 (conexão direta) |
| `dbname` | Geralmente `postgres` |
