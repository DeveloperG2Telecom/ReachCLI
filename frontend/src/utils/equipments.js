/**
 * Utilitários para equipamentos.
 * Centraliza lógica de filtro usada em Monitoramento, Realtime e MonitoringContext.
 */

/** Retorna equipamentos elegíveis para monitoramento (ping/SNMP).
 * Requer: monitorar=true, operacao=ATIVO, status_equipamento=NORMAL e IP preenchido.
 */
export function getEquipamentosParaMonitorar(equipments) {
  if (!Array.isArray(equipments)) return [];
  return equipments.filter(
    (e) =>
      e.monitorar !== false &&
      (e.operacao || 'ATIVO') === 'ATIVO' &&
      (e.status_equipamento || 'NORMAL') === 'NORMAL' &&
      (e.ip || '').trim()
  );
}
