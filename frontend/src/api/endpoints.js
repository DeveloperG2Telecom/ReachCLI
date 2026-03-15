const API = '/api';
const DADOS = '/dados';

export const api = {
  authMe: () => `${API}/auth/me/`,
  versaoBanco: () => `${API}/versao-banco/`,
  shutdown: () => `${API}/shutdown/`,

  // Equipamentos
  equipamentos: () => `${API}/equipamentos/`,
  equipamento: (id) => `${API}/equipamentos/${id}/`,
  equipamentosMonitoramento: () => `${DADOS}/equipamentos-monitoramento/`,
  equipamentosLista: () => `${DADOS}/equipamentos-lista/`,

  // Monitoramento
  monitorarLote: () => `${API}/monitorar-lote/`,
  monitorarEquipamento: () => `${API}/monitorar-equipamento/`,
  mapaEquipamentos: () => `${API}/mapa-equipamentos/`,
  recarregarSupabase: () => `${API}/recarregar-supabase/`,

  // Telemetria
  telemetriaColetarTodos: () => `${API}/telemetria/coletar_todos/`,
  telemetriaColetarIndividual: () => `${API}/telemetria/coletar_individual/`,
  telemetriaTestarOid: () => `${API}/telemetria/testar_oid/`,
  telemetriaTestarWalk: () => `${API}/telemetria/testar_walk/`,
  telemetriaTestarOlt: () => `${API}/telemetria/testar_olt_telnet/`,

  // Dashboard
  dashboardStats: () => `${API}/dashboard-stats/`,
  dashboardOverview: () => `${API}/dashboard-overview/`,
  dashboardOlt: () => `${API}/dashboard-olt/`,
  coletarOlt: () => `${API}/olt/coletar/`,
  dashboardLatenciaHistorico: (eqId, periodo) => `${API}/dashboard/latencia-historico/?equipamento_id=${eqId}&periodo=${periodo || 'hoje'}`,
  dashboardEquipamento: (id, periodo) => `${API}/dashboard-equipamento/${id}/?periodo=${periodo || 'hoje'}`,

  // HTTP/DNS
  testarHttpHttps: () => `${API}/testar-http-https/`,
  testarDns: () => `${API}/testar-dns/`,

  // Alertas
  alertas: () => `${API}/alertas/`,
  alertasCriterios: () => `${API}/alertas/criterios/`,
  relatoriosAlertas: () => `${API}/relatorios/alertas/`,

  // Config
  configCores: () => `${API}/config/cores/`,
  configMonitoramento: () => `${API}/config/monitoramento/`,
  configOlt: () => `${API}/config/olt/`,
  configConexao: () => `${API}/config/conexao/`,
  configAlertas: () => `${API}/config/alertas/`,
  configAlertasTest: () => `${API}/config/alertas/test/`,
  configAlertasStatus: () => `${API}/config/alertas/status/`,
  configAlertasClearError: () => `${API}/config/alertas/clear-error/`,
  configUsuarios: () => `${API}/config/usuarios/`,
  configUsuariosCreate: () => `${API}/config/usuarios/create/`,
  configUsuariosDetail: (id) => `${API}/config/usuarios/${id}/`,

  // POPs
  pops: () => `${API}/pops/`,
  pop: (id) => `${API}/pops/${id}/`,
  equipamentosPorPop: (popId) => `${API}/equipamentos/?pop_id=${popId}`,
  popAdicionarEquipamentos: (popId) => `${API}/pops/${popId}/adicionar-equipamentos/`,
};
