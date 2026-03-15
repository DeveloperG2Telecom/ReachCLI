# Relatório do Sistema ReachCLI

## Como o sistema funciona (resumo)

- **Aplicação:** painel web Django para monitoramento de rede e equipamentos.
- **Acesso:** login obrigatório; usuários staff têm acesso a Configurações.
- **Fluxo:** equipamentos são listados (do SQLite ou sincronizados do Supabase); o sistema faz ping, HTTP/HTTPS, DNS e coleta SNMP/telemetria; resultados e alertas são gravados no banco local.
- **Comando em background:** `python manage.py monitorar_pings` faz ping periódico e grava histórico + alertas de offline no SQLite.

---

## Banco local (SQLite – `db.sqlite3`)

| Tabela | O que é salvo |
|--------|----------------|
| **equipamentos** | Cadastro: nome, ip, categoria, status_equipamento, monitorar, modo_acesso, latitude, longitude, mac, numero_serie, versao_software, marca, modelo, data_aquisicao, operacao, created_at, updated_at. |
| **telemetria** | Por equipamento: cpu, temperatura, memoria, uptime, latencia, jitter, perda_pacote, dados_central (JSON), status_snmp, coletado_em. |
| **monitoramento_historico** | Por equipamento: status (Online/Offline/Desconhecido), latencia, http_status, https_status, verificado_em. |
| **configuracao_sistema** | Tema: chave, cor_cabecalho, cor_fonte, cor_fundo, desconto_latencia_ms, atualizado_em. |
| **criterio_alerta** | Por tipo (latencia, cpu, temperatura, memoria, offline): limite_laranja, limite_vermelho, valor_minimo, valor_maximo, ativo, atualizado_em. |
| **alerta** | Registro de alarme: equipamento (FK), tipo_metrica, severidade, mensagem, valor_atual, criado_em. |
| **auth_user** | Usuários (login/senha). |
| **Outras** | Tabelas padrão Django (sessões em arquivo, admin, etc.). |

---

## Supabase (PostgreSQL – opcional)

| Tabela | O que é lido/gravado |
|--------|----------------------|
| **equipamentos** | **Leitura:** lista de equipamentos para sincronizar com o SQLite. **Escrita:** ao criar ou editar equipamento no app (se Supabase configurado), os mesmos campos do cadastro são enviados (create/update). |

- Supabase é opcional; sem configuração (.env), só o SQLite é usado.
- Sincronização: Supabase → SQLite (cópia/atualização local). Criação/edição no app pode gravar nos dois (local + Supabase).

---

## Resumo dos dados por tabela

| Onde | Tabela | Dados salvos |
|------|--------|--------------|
| **Só local** | telemetria | SNMP + ping + dados_central (JSON) + data coleta. |
| **Só local** | monitoramento_historico | Status (Online/Offline), latência, http/https, data verificação. |
| **Só local** | configuracao_sistema | Cores do tema + desconto de latência. |
| **Só local** | criterio_alerta | Limites de alerta (laranja/vermelho) por métrica. |
| **Só local** | alerta | Histórico de alertas (equipamento, tipo, severidade, mensagem, valor, data). |
| **Local + Supabase** | equipamentos | Cadastro completo do equipamento (nome, ip, categoria, coordenadas, mac, marca, modelo, etc.). |
