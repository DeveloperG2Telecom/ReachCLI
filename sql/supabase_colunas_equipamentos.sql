-- Adicionar colunas em equipamentos (Supabase/PostgreSQL)
-- A coluna "monitorar" é criada automaticamente pelo app ao conectar/atualizar.
-- Execute o restante no Supabase SQL Editor se precisar das outras colunas.
-- Garante: monitorar (BOOLEAN true/false), status_equipamento, modo_acesso; Marca, Modelo, MAC, Nº Série, Versão.

ALTER TABLE equipamentos
  ADD COLUMN IF NOT EXISTS monitorar BOOLEAN DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS status_equipamento VARCHAR(20) DEFAULT 'NORMAL',
  ADD COLUMN IF NOT EXISTS modo_acesso VARCHAR(20) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS mac VARCHAR(17) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS marca VARCHAR(100) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS modelo VARCHAR(100) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS ns VARCHAR(100) DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS versao_software VARCHAR(50) DEFAULT NULL;

COMMENT ON COLUMN equipamentos.monitorar IS 'Incluir no monitoramento (ping/SNMP)';
COMMENT ON COLUMN equipamentos.status_equipamento IS 'NORMAL ou BRIDGE (Bridge: IP opcional)';
COMMENT ON COLUMN equipamentos.modo_acesso IS 'SSH, WEB, WINBOX, TELNET, SFTP';
COMMENT ON COLUMN equipamentos.mac IS 'Endereço MAC (XX:XX:XX:XX:XX:XX)';
COMMENT ON COLUMN equipamentos.marca IS 'Fabricante do equipamento';
COMMENT ON COLUMN equipamentos.modelo IS 'Modelo do equipamento';
COMMENT ON COLUMN equipamentos.ns IS 'Número de série';
COMMENT ON COLUMN equipamentos.versao_software IS 'Versão do firmware/software';
