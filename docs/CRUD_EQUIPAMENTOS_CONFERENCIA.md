# Conferência CRUD – Tela de Equipamentos

## Fonte dos dados
- **Supabase** = banco principal (fonte da verdade).
- **SQLite** = cópia local para leitura rápida; sincronizado a partir do Supabase.
- Colunas garantidas no Supabase (criadas automaticamente se não existirem): `monitorar`, `modo_acesso`, `status_equipamento`.

---

## CREATE (Adicionar equipamento)

| Etapa | Onde | Verificado |
|-------|------|------------|
| Frontend envia | `POST /api/equipamentos/` com body: categoria, nome, ip, status_equipamento, operacao, modo_acesso, monitorar, latitude, longitude, marca, modelo, mac, numero_serie, versao_software, data_aquisicao | OK |
| Backend | `ensure_equipamentos_extra_columns()` antes de criar | OK |
| Backend | Cria no **Supabase** com `db.create("equipamentos", dados_supabase)` | OK |
| Backend | `invalidar_cache()` + `carregar_equipamentos_supabase()` (recarrega do Supabase) | OK |
| Backend | Sincroniza novo registro no SQLite; grava `monitorar` no SQLite se enviado | OK |
| Fallback (sem Supabase) | Cria no SQLite, invalida cache, `_carregar_equipamentos_orm()` | OK |

---

## READ (Listar / Detalhe)

| Etapa | Onde | Verificado |
|-------|------|------------|
| Listagem | `GET /api/equipamentos/` → `list()` → `get_equipamentos_cache()` | OK |
| Cache | Se Supabase configurado: carrega do **Supabase** e sincroniza SQLite | OK |
| Cache vazio/antigo | Sempre tenta Supabase primeiro; SQLite só se Supabase indisponível | OK |
| Resposta | Retorna lista (array ou `results`); frontend normaliza `data.results` ou `data` | OK |
| Detalhe | Frontend usa `verDetalhes(id)` sobre o array já carregado (sem GET :id/) | OK |
| Filtro monitoramento | `GET /api/equipamentos/?para_monitoramento=1` → só monitorar=true, operacao=ATIVO, com IP | OK |

---

## UPDATE (Editar equipamento)

| Etapa | Onde | Verificado |
|-------|------|------------|
| Frontend envia | `PATCH /api/equipamentos/:id/` com todos os campos (incl. status_equipamento, modo_acesso, monitorar) | OK |
| Backend | `ensure_equipamentos_extra_columns()` antes de atualizar | OK |
| Backend | Payload completo (dados_validos + monitorar do request) → `db.update("equipamentos", where_id, payload_supabase)` | OK |
| Backend | Segundo UPDATE só com `monitorar` + `updated_at` (garante false ao desmarcar) | OK |
| Backend | Atualiza SQLite a partir do Supabase + mescla dados da requisição; depois `save(update_fields)` e UPDATE direto de `monitorar` no SQLite | OK |
| Backend | `invalidar_cache()` + `carregar_equipamentos_supabase()` (ou `_carregar_equipamentos_orm()` se sem Supabase) | OK |

---

## DELETE (Excluir equipamento)

| Etapa | Onde | Verificado |
|-------|------|------------|
| Backend | `db.delete("equipamentos", {"id": int(equipamento_id)})` no **Supabase** | OK |
| Backend | `Equipamento.objects.filter(pk=int(equipamento_id)).delete()` no SQLite | OK |
| Backend | `invalidar_cache()` + `carregar_equipamentos_supabase()` para recarregar lista | OK |
| Fallback (sem Supabase) | `super().destroy()` no SQLite, invalida cache, `_carregar_equipamentos_orm()` | OK |

---

## Sincronização Supabase → SQLite

| Momento | O que acontece |
|---------|----------------|
| Após carregar do Supabase | `sincronizar_sqlite_com_supabase(equipamentos_supabase)` atualiza/cria registros no SQLite |
| Órfãos | Equipamentos que existem no SQLite mas não estão mais no Supabase são **removidos** do SQLite |

---

## Frontend (equipamentos.html)

| Ação | Função | API / Comportamento |
|------|--------|----------------------|
| Carregar lista | `carregarEquipamentos()` | `GET /api/equipamentos/` |
| Adicionar | `adicionarEquipamento()` | Abre modal; ao salvar → `POST /api/equipamentos/` |
| Editar | `editarEquipamento(id)` | Preenche modal; ao salvar → `PATCH /api/equipamentos/:id/` |
| Salvar | `salvarEquipamento()` | Monta `dados` com status_equipamento, modo_acesso, monitorar (!!.checked); POST ou PATCH |
| Excluir | `deletarEquipamento(id)` | Confirma; `DELETE /api/equipamentos/:id/` |
| Detalhe | `verDetalhes(id)` | Modal com dados do item no array (sem nova requisição) |
| Recarregar | `recarregarEquipamentos()` | Chama `carregarEquipamentos()` |

---

## Ajustes feitos nesta conferência

1. **Create (fallback SQLite):** após criar no SQLite, chama `_carregar_equipamentos_orm()` para recarregar o cache e a lista refletir o novo item.
2. **Delete:** uso de `int(equipamento_id)` no `db.delete` e no `Equipamento.objects.filter(pk=...)` para consistência com o Supabase.
