import React, { useState, useEffect, useCallback } from 'react';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';
import { useEquipments } from '../context/EquipmentsContext';
import { useAuth } from '../context/AuthContext';
import { useMonitoring } from '../context/MonitoringContext';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Doughnut, Pie, Bar, Line } from 'react-chartjs-2';

ChartJS.register(
  CategoryScale,
  LinearScale,
  BarElement,
  LineElement,
  PointElement,
  ArcElement,
  Tooltip,
  Legend,
  Filler,
);

export default function Dashboard() {
  const { user } = useAuth();
  const { equipments, loadEquipments } = useEquipments();
  const { monitorando, ultimaColetaAt } = useMonitoring();
  const [stats, setStats] = useState(null);
  const [overview, setOverview] = useState([]);
  const [selectedEquip, setSelectedEquip] = useState(null);
  const [equipDetail, setEquipDetail] = useState(null);
  const [equipDetailLoading, setEquipDetailLoading] = useState(false);
  const [equipDetailError, setEquipDetailError] = useState(null);
  const [equipDetailPeriodo, setEquipDetailPeriodo] = useState('1h');
  const [loading, setLoading] = useState(false);
  const [chartTipoSaude, setChartTipoSaude] = useState('doughnut');
  const [mostrarMaisGraficos, setMostrarMaisGraficos] = useState(false);
  const [oltData, setOltData] = useState([]);
  const [oltColetando, setOltColetando] = useState(false);
  const [expandTodosDispositivos, setExpandTodosDispositivos] = useState(true);
  const [expandOlt, setExpandOlt] = useState(true);
  const [activeTab, setActiveTab] = useState('overview');
  const [showOltModal, setShowOltModal] = useState(false);
  const [oltModalUsarPadrao, setOltModalUsarPadrao] = useState(true);
  const [oltModalUsuario, setOltModalUsuario] = useState('');
  const [oltModalSenha, setOltModalSenha] = useState('');
  const [oltModalSenhaEnable, setOltModalSenhaEnable] = useState('');
  const [oltModalErro, setOltModalErro] = useState('');
  const mikrotikInterfaces = [];

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [statsData, overviewData, oltRes] = await Promise.all([
        fetchAPI(api.dashboardStats(), { showLoading: false }),
        fetchAPI(api.dashboardOverview(), { showLoading: false }),
        fetchAPI(api.dashboardOlt(), { showLoading: false }).catch(() => []),
      ]);
      if (statsData && !statsData.error) setStats(statsData);
      if (overviewData && !overviewData.error && Array.isArray(overviewData)) {
        setOverview(overviewData);
      }
      if (Array.isArray(oltRes)) setOltData(oltRes);
    } catch (e) {
      console.error(e);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const abrirModalOlt = async () => {
    setOltModalErro('');
    setOltModalUsarPadrao(true);
    try {
      const cfg = await fetchAPI(api.configConexao(), { showLoading: false });
      if (cfg?.usuario_telnet != null) {
        setOltModalUsuario(cfg.usuario_telnet || '');
      } else {
        setOltModalUsuario('');
      }
      setOltModalSenha('');
      setOltModalSenhaEnable('');
    } catch {
      setOltModalUsuario('');
      setOltModalSenha('');
      setOltModalSenhaEnable('');
    }
    setShowOltModal(true);
  };

  const coletarOlt = async (usarPadrao, usuario, senha, senhaEnable) => {
    setOltColetando(true);
    setOltModalErro('');
    try {
      const body = usarPadrao
        ? { use_default_credentials: true }
        : {
            usuario: usuario || oltModalUsuario,
            senha: senha || oltModalSenha,
            senha_enable: (senhaEnable ?? oltModalSenhaEnable) || undefined,
          };
      const r = await fetchAPI(api.coletarOlt(), {
        method: 'POST',
        body: JSON.stringify(body),
        showLoading: false,
      });
      if (r?.error) {
        setOltModalErro(r.error);
        return;
      }
      if (r?.coletados > 0 || (r?.erros && r.erros.length === 0)) {
        setShowOltModal(false);
        loadData(true);
      }
      if (r?.erros?.length > 0) {
        setOltModalErro(r.erros.join('; '));
        console.warn('Erros ao coletar OLT:', r.erros);
      }
    } catch (e) {
      setOltModalErro(e?.message || 'Erro ao coletar');
      console.error(e);
    } finally {
      setOltColetando(false);
    }
  };

  const submitModalOlt = (e) => {
    e?.preventDefault();
    if (oltModalUsarPadrao) {
      coletarOlt(true, null, null, null);
      return;
    }
    if (!oltModalUsuario.trim()) {
      setOltModalErro('Informe o usuário');
      return;
    }
    if (!oltModalSenha) {
      setOltModalErro('Informe a senha');
      return;
    }
    coletarOlt(false, oltModalUsuario.trim(), oltModalSenha, oltModalSenhaEnable || undefined);
  };

  useEffect(() => {
    loadEquipments();
  }, [loadEquipments]);

  // Atualiza gráficos e stats a cada nova coleta (ping ou telemetria)
  useEffect(() => {
    if (ultimaColetaAt > 0) loadData(true);
  }, [ultimaColetaAt, loadData]);

  useEffect(() => {
    if (!selectedEquip) {
      setEquipDetail(null);
      setEquipDetailLoading(false);
      setEquipDetailError(null);
      return;
    }
    setEquipDetailLoading(true);
    setEquipDetailError(null);
    setEquipDetail(null);
    fetchAPI(api.dashboardEquipamento(selectedEquip, equipDetailPeriodo), { showLoading: false })
      .then((data) => {
        if (data && !data.error) {
          setEquipDetail(data);
        } else {
          setEquipDetailError(data?.error || 'Erro ao carregar detalhes');
        }
      })
      .catch((err) => {
        console.error(err);
        setEquipDetailError(err?.message || 'Erro ao carregar detalhes');
      })
      .finally(() => setEquipDetailLoading(false));
  }, [selectedEquip, equipDetailPeriodo]);

  const chartStatusData = stats ? {
    labels: ['Online', 'Offline', 'Desconhecido'],
    datasets: [{
      data: [stats.equipamentos_online || 0, stats.equipamentos_offline || 0, stats.equipamentos_desconhecido || 0],
      backgroundColor: ['#10b981', '#ef4444', '#9ca3af'],
      borderWidth: 0,
    }],
  } : null;

  // Gráfico Saúde: Total, OK, Apenas Latência, Apenas Telemetria, Latência + Telemetria
  const chartSaudeData = stats ? {
    labels: [
      '100% OK',
      'Apenas latência alta',
      'Apenas problema telemetria',
      'Latência + telemetria',
    ],
    datasets: [{
      data: [
        stats.equipamentos_ok ?? 0,
        stats.equipamentos_problema_apenas_ping ?? 0,
        stats.equipamentos_problema_apenas_telemetria ?? 0,
        stats.equipamentos_problema_ambos ?? 0,
      ],
      backgroundColor: ['#10b981', '#f59e0b', '#3b82f6', '#ef4444'],
      borderColor: ['#059669', '#d97706', '#2563eb', '#dc2626'],
      borderWidth: 1,
      hoverOffset: 4,
    }],
  } : null;

  const totalMonitorados = stats ? (
    (stats.equipamentos_ok ?? 0) +
    (stats.equipamentos_problema_apenas_ping ?? 0) +
    (stats.equipamentos_problema_apenas_telemetria ?? 0) +
    (stats.equipamentos_problema_ambos ?? 0)
  ) : 0;
  const ultimaColetaOlt = oltData.reduce((acc, olt) => {
    if (!olt?.coletado_em) return acc;
    const data = new Date(olt.coletado_em);
    if (!acc || data > acc) return data;
    return acc;
  }, null);

  return (
    <div>
      <div className="d-flex justify-content-between align-items-center mb-4">
        <div>
          <h1 className="mb-0"><i className="bi bi-speedometer2 me-2"></i>Dashboard</h1>
          <p className="text-muted mb-0">Visão geral do monitoramento de rede</p>
        </div>
        <button className="btn btn-primary" onClick={loadData} disabled={loading}>
          <i className="bi bi-arrow-clockwise me-1"></i> Atualizar
        </button>
      </div>

      <div className="mb-3">
        <ul className="nav nav-tabs">
          <li className="nav-item">
            <button
              type="button"
              className={`nav-link ${activeTab === 'overview' ? 'active' : ''}`}
              onClick={() => setActiveTab('overview')}
            >
              Overview
            </button>
          </li>
          <li className="nav-item">
            <button
              type="button"
              className={`nav-link ${activeTab === 'olt' ? 'active' : ''}`}
              onClick={() => setActiveTab('olt')}
            >
              OLT
            </button>
          </li>
          <li className="nav-item">
            <button
              type="button"
              className={`nav-link ${activeTab === 'mikrotik' ? 'active' : ''}`}
              onClick={() => setActiveTab('mikrotik')}
            >
              Mikrotik
            </button>
          </li>
          <li className="nav-item">
            <button
              type="button"
              className={`nav-link ${activeTab === 'bng' ? 'active' : ''}`}
              onClick={() => setActiveTab('bng')}
            >
              BNG
            </button>
          </li>
          <li className="nav-item">
            <button
              type="button"
              className={`nav-link ${activeTab === 'radio' ? 'active' : ''}`}
              onClick={() => setActiveTab('radio')}
            >
              Radio
            </button>
          </li>
        </ul>
      </div>

      {!stats && !loading && (
        <div className="alert alert-info d-flex align-items-center mb-4" role="alert">
          <i className="bi bi-info-circle me-2"></i>
          Clique em <strong className="mx-1">Atualizar</strong> para carregar os dados do dashboard.
        </div>
      )}
      {loading && !stats ? (
        <div className="text-center py-5"><div className="spinner-border text-primary"></div></div>
      ) : (
        <>
        <div className="dashboard-content">
          <style>{`
            .dashboard-content table,
            .dashboard-content tbody,
            .dashboard-content td,
            .dashboard-content th,
            .dashboard-content .table,
            .dashboard-content .card-body p,
            .dashboard-content .card-body small,
            .dashboard-content .card-body .small,
            .dashboard-content .text-muted,
            .dashboard-content .badge,
            .dashboard-content .form-select,
            .dashboard-content .form-control,
            .dashboard-content .btn,
            .dashboard-content .btn-group,
            .dashboard-content .btn-group .btn {
              font-size: 0.9em;
            }
            .dashboard-content .equipments-table td,
            .dashboard-content .equipments-table th {
              padding: 0.25rem 0.5rem;
            }
            .dashboard-content .equipments-table {
              table-layout: fixed;
              width: 100%;
            }
            .dashboard-content .equipments-table code {
              font-size: inherit;
            }
            .ultima-atualizacao {
              font-size: 0.7rem;
              opacity: 0.8;
              color: var(--bs-secondary, #6c757d);
            }
          `}</style>
          {activeTab === 'overview' && (
            <>
              {stats?.ultima_atualizacao_geral && (
                <p className="ultima-atualizacao mb-2">
                  <i className="bi bi-clock me-1"></i>Última atualização: {stats.ultima_atualizacao_geral}
                </p>
              )}
              <div className="row mb-4">
                <div className="col-md-2">
                  <div className="card text-white bg-primary mb-3">
                    <div className="card-body py-2">
                      <h4 className="card-title mb-0">{stats?.total_equipamentos ?? '-'}</h4>
                      <small>Total Monitorados</small>
                    </div>
                  </div>
                </div>
                <div className="col-md-2">
                  <div className="card text-white bg-success mb-3">
                    <div className="card-body py-2">
                      <h4 className="card-title mb-0">{stats?.equipamentos_online ?? '-'}</h4>
                      <small>Online</small>
                    </div>
                  </div>
                </div>
                <div className="col-md-2">
                  <div className="card text-white bg-danger mb-3">
                    <div className="card-body py-2">
                      <h4 className="card-title mb-0">{stats?.equipamentos_offline ?? '-'}</h4>
                      <small>Offline</small>
                    </div>
                  </div>
                </div>
                <div className="col-md-2">
                  <div className="card text-white bg-secondary mb-3">
                    <div className="card-body py-2">
                      <h4 className="card-title mb-0">{stats?.equipamentos_desconhecido ?? '-'}</h4>
                      <small>Desconhecido</small>
                    </div>
                  </div>
                </div>
              </div>
              <div className="row mb-4">
                <div className="col-md-3">
                  <div className="card border mb-3">
                    <div className="card-body py-2">
                      <h6 className="card-title mb-0 fw-bold"><i className="bi bi-cpu me-1"></i> Maior CPU</h6>
                      <p className="mb-0 mt-1 small">{stats?.equipamento_maior_cpu?.nome ? `${stats.equipamento_maior_cpu.nome} — ${stats.equipamento_maior_cpu.valor}%` : '-'}</p>
                      {stats?.equipamento_maior_cpu?.ultima_atualizacao && <p className="mb-0 ultima-atualizacao">{stats.equipamento_maior_cpu.ultima_atualizacao}</p>}
                    </div>
                  </div>
                </div>
                <div className="col-md-3">
                  <div className="card border mb-3">
                    <div className="card-body py-2">
                      <h6 className="card-title mb-0 fw-bold"><i className="bi bi-thermometer-half me-1"></i> Maior Temperatura</h6>
                      <p className="mb-0 mt-1 small">{stats?.equipamento_maior_temperatura?.nome ? `${stats.equipamento_maior_temperatura.nome} — ${stats.equipamento_maior_temperatura.valor} °C` : '-'}</p>
                      {stats?.equipamento_maior_temperatura?.ultima_atualizacao && <p className="mb-0 ultima-atualizacao">{stats.equipamento_maior_temperatura.ultima_atualizacao}</p>}
                    </div>
                  </div>
                </div>
                <div className="col-md-3">
                  <div className="card border mb-3">
                    <div className="card-body py-2">
                      <h6 className="card-title mb-0 fw-bold"><i className="bi bi-memory me-1"></i> Maior Memória</h6>
                      <p className="mb-0 mt-1 small">{stats?.equipamento_maior_memoria?.nome ? `${stats.equipamento_maior_memoria.nome} — ${stats.equipamento_maior_memoria.valor}%` : '-'}</p>
                      {stats?.equipamento_maior_memoria?.ultima_atualizacao && <p className="mb-0 ultima-atualizacao">{stats.equipamento_maior_memoria.ultima_atualizacao}</p>}
                    </div>
                  </div>
                </div>
                <div className="col-md-3">
                  <div className="card border mb-3">
                    <div className="card-body py-2">
                      <h6 className="card-title mb-0 fw-bold"><i className="bi bi-graph-up me-1"></i> Maior Latência</h6>
                      <p className="mb-0 mt-1 small">{stats?.equipamento_maior_latencia ? `${stats.equipamento_maior_latencia.nome || '-'} — ${stats.equipamento_maior_latencia.valor} ms` : '-'}</p>
                      {stats?.equipamento_maior_latencia?.ultima_atualizacao && <p className="mb-0 ultima-atualizacao">{stats.equipamento_maior_latencia.ultima_atualizacao}</p>}
                    </div>
                  </div>
                </div>
              </div>

              <div className="row mb-4">
                {chartStatusData && (
                  <div className="col-md-4">
                    <div className="card">
                      <div className="card-body">
                        <h5 className="card-title fw-bold">Status (Monitorados)</h5>
                        <div style={{ height: 200 }}>
                          <Doughnut data={chartStatusData} options={{ responsive: true, maintainAspectRatio: false }} />
                        </div>
                      </div>
                    </div>
                  </div>
                )}
                {chartSaudeData && (
                  <div className="col-md-8">
                    <div className="card">
                      <div className="card-body">
                        <div className="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-2">
                          <h5 className="card-title mb-0 fw-bold">Saúde dos Equipamentos Monitorados ({totalMonitorados} total)</h5>
                          <div className="btn-group btn-group-sm" role="group">
                            <button
                              type="button"
                              className={`btn ${chartTipoSaude === 'doughnut' ? 'btn-primary' : 'btn-outline-secondary'}`}
                              onClick={() => setChartTipoSaude('doughnut')}
                              title="Gráfico de anel"
                            >
                              <i className="bi bi-circle"></i>
                            </button>
                            <button
                              type="button"
                              className={`btn ${chartTipoSaude === 'pie' ? 'btn-primary' : 'btn-outline-secondary'}`}
                              onClick={() => setChartTipoSaude('pie')}
                              title="Gráfico de pizza"
                            >
                              <i className="bi bi-pie-chart"></i>
                            </button>
                            <button
                              type="button"
                              className={`btn ${chartTipoSaude === 'bar' ? 'btn-primary' : 'btn-outline-secondary'}`}
                              onClick={() => setChartTipoSaude('bar')}
                              title="Gráfico de colunas"
                            >
                              <i className="bi bi-bar-chart"></i>
                            </button>
                          </div>
                        </div>
                        <div style={{ height: 185 }}>
                          {chartTipoSaude === 'doughnut' && (
                            <Doughnut
                              data={chartSaudeData}
                              options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'right' } } }}
                            />
                          )}
                          {chartTipoSaude === 'pie' && (
                            <Pie
                              data={chartSaudeData}
                              options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'right' } } }}
                            />
                          )}
                          {chartTipoSaude === 'bar' && (
                            <Bar
                              data={chartSaudeData}
                              options={{
                                responsive: true,
                                maintainAspectRatio: false,
                                indexAxis: 'y',
                                plugins: { legend: { display: false } },
                                scales: {
                                  x: { beginAtZero: true, ticks: { stepSize: 1 } },
                                  y: {},
                                },
                              }}
                            />
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              <div className="mb-4">
                <button
                  type="button"
                  className="btn btn-outline-primary"
                  onClick={() => setMostrarMaisGraficos(!mostrarMaisGraficos)}
                >
                  <i className={`bi bi-${mostrarMaisGraficos ? 'chevron-up' : 'chevron-down'} me-1`}></i>
                  {mostrarMaisGraficos ? 'Ocultar' : 'Ver mais'} gráficos
                </button>
              </div>

              {mostrarMaisGraficos && stats && (
                <div className="row mb-4">
                  {stats.distribuicao_categoria && Object.keys(stats.distribuicao_categoria).length > 0 && (
                    <div className="col-md-4">
                      <div className="card">
                        <div className="card-body">
                          <h5 className="card-title fw-bold">Distribuição por Categoria</h5>
                      <div style={{ height: 180 }}>
                            <Doughnut
                              data={{
                                labels: Object.keys(stats.distribuicao_categoria),
                                datasets: [{
                                  data: Object.values(stats.distribuicao_categoria),
                                  backgroundColor: ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4'],
                                  hoverOffset: 4,
                                }],
                              }}
                              options={{
                                responsive: true,
                                maintainAspectRatio: false,
                                plugins: { legend: { position: 'right', labels: { font: { size: 9 } } } },
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                  {stats.top5_latencia?.length > 0 && (
                    <div className="col-md-4">
                      <div className="card">
                        <div className="card-body">
                          <h5 className="card-title fw-bold">Top 5 Maior Latência (ms)</h5>
                      <div style={{ height: 180 }}>
                            <Bar
                              data={{
                                labels: stats.top5_latencia.map(e => e.nome?.slice(0, 15) || e.ip),
                                datasets: [{
                                  label: 'Latência (ms)',
                                  data: stats.top5_latencia.map(e => e.valor),
                                  backgroundColor: '#f59e0b',
                                }],
                              }}
                              options={{
                                responsive: true,
                                maintainAspectRatio: false,
                                indexAxis: 'y',
                                plugins: { legend: { display: false } },
                                scales: {
                                  x: { beginAtZero: true },
                                  y: { ticks: { font: { size: 9 } } },
                                },
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                  {stats.top5_cpu?.length > 0 && (
                    <div className="col-md-4">
                      <div className="card">
                        <div className="card-body">
                          <h5 className="card-title fw-bold">Top 5 Maior CPU (%)</h5>
                      <div style={{ height: 180 }}>
                            <Bar
                              data={{
                                labels: stats.top5_cpu.map(e => e.nome?.slice(0, 15) || e.ip),
                                datasets: [{
                                  label: 'CPU (%)',
                                  data: stats.top5_cpu.map(e => e.valor),
                                  backgroundColor: '#8b5cf6',
                                }],
                              }}
                              options={{
                                responsive: true,
                                maintainAspectRatio: false,
                                indexAxis: 'y',
                                plugins: { legend: { display: false } },
                                scales: {
                                  x: { beginAtZero: true, max: 100 },
                                  y: { ticks: { font: { size: 9 } } },
                                },
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                  {stats.top5_temperatura?.length > 0 && (
                    <div className="col-md-4">
                      <div className="card">
                        <div className="card-body">
                          <h5 className="card-title fw-bold">Top 5 Maior Temperatura (°C)</h5>
                      <div style={{ height: 180 }}>
                            <Bar
                              data={{
                                labels: stats.top5_temperatura.map(e => e.nome?.slice(0, 15) || e.ip),
                                datasets: [{
                                  label: 'Temperatura (°C)',
                                  data: stats.top5_temperatura.map(e => e.valor),
                                  backgroundColor: '#ef4444',
                                }],
                              }}
                              options={{
                                responsive: true,
                                maintainAspectRatio: false,
                                indexAxis: 'y',
                                plugins: { legend: { display: false } },
                                scales: {
                                  x: { beginAtZero: true },
                                  y: { ticks: { font: { size: 9 } } },
                                },
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                  {stats.top5_memoria?.length > 0 && (
                    <div className="col-md-4">
                      <div className="card">
                        <div className="card-body">
                          <h5 className="card-title fw-bold">Top 5 Maior Memória (%)</h5>
                      <div style={{ height: 180 }}>
                            <Bar
                              data={{
                                labels: stats.top5_memoria.map(e => e.nome?.slice(0, 15) || e.ip),
                                datasets: [{
                                  label: 'Memória (%)',
                                  data: stats.top5_memoria.map(e => e.valor),
                                  backgroundColor: '#10b981',
                                }],
                              }}
                              options={{
                                responsive: true,
                                maintainAspectRatio: false,
                                indexAxis: 'y',
                                plugins: { legend: { display: false } },
                                scales: {
                                  x: { beginAtZero: true, max: 100 },
                                  y: { ticks: { font: { size: 9 } } },
                                },
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="card mb-3">
                <div
                  className="card-header d-flex justify-content-between align-items-center py-2"
                  style={{ cursor: 'pointer' }}
                  onClick={() => setExpandTodosDispositivos(!expandTodosDispositivos)}
                  role="button"
                  aria-expanded={expandTodosDispositivos}
                >
                  <h5 className="mb-0 d-flex align-items-center gap-2 fw-bold">
                    <i className={`bi bi-chevron-${expandTodosDispositivos ? 'down' : 'right'}`}></i>
                    <i className="bi bi-table"></i> Todos os dispositivos
                  </h5>
                  <span className="badge bg-secondary">{(overview.length || equipments.length) || 0}</span>
                </div>
                {expandTodosDispositivos && (
                  <div className="table-responsive">
                    <table className="table table-hover mb-0 equipments-table">
                      <colgroup>
                        <col style={{ width: '14%' }} />
                        <col style={{ width: '20%' }} />
                        <col style={{ width: '17%' }} />
                        <col style={{ width: '17%' }} />
                        <col style={{ width: '17%' }} />
                        <col style={{ width: '17%' }} />
                      </colgroup>
                      <thead>
                        <tr>
                          <th>Categoria</th>
                          <th>Nome</th>
                          <th>IP</th>
                          <th>Status</th>
                          <th>Latência</th>
                          <th width="80">Ações</th>
                        </tr>
                      </thead>
                      <tbody>
                        {(() => {
                          const baseList = overview.length ? overview : equipments;
                          const liveMap = new Map(equipments.map(e => [e.id, e]));
                          return baseList.map(eq => {
                            const live = liveMap.get(eq.id);
                            const merged = live ? { ...eq, status: live.status ?? eq.status, latencia: live.latencia ?? eq.latencia, cpu: live.cpu ?? eq.cpu, memoria: live.memoria ?? eq.memoria, temperatura: live.temperatura ?? eq.temperatura, uptime: live.uptime ?? eq.uptime, ultima_verificacao: live.ultima_verificacao ?? eq.ultima_verificacao } : eq;
                            return (
                              <tr key={merged.id}>
                                <td>{merged.categoria || '-'}</td>
                                <td>{merged.nome}</td>
                                <td><code>{merged.ip}</code></td>
                                <td>
                                  <span className={`badge ${merged.status === 'Online' ? 'bg-success' : merged.status === 'Offline' ? 'bg-danger' : 'bg-secondary'}`}>
                                    {merged.status || 'Desconhecido'}
                                  </span>
                                </td>
                                <td>
                                  {merged.latencia != null ? (
                                    <span title={merged.ultima_verificacao || undefined}>
                                      {merged.latencia.toFixed(1)} ms
                                      {merged.ultima_verificacao && <><br /><span className="ultima-atualizacao">{merged.ultima_verificacao}</span></>}
                                    </span>
                                  ) : '-'}
                                </td>
                                <td>
                                  <button className="btn btn-sm btn-outline-primary" onClick={(e) => { e.stopPropagation(); setSelectedEquip(merged.id); }} title="Ver detalhes">
                                    <i className="bi bi-eye"></i>
                                  </button>
                                </td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                    {!overview.length && !equipments.length && !loading && (
                      <div className="text-center py-4 text-muted">Nenhum equipamento encontrado</div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {activeTab === 'olt' && (
            <div className="card mb-4">
              <div
                className="card-header d-flex justify-content-between align-items-center py-2"
                style={{ cursor: 'pointer' }}
                onClick={() => setExpandOlt(!expandOlt)}
                role="button"
                aria-expanded={expandOlt}
              >
                <h5 className="mb-0 d-flex align-items-center gap-2">
                  <i className={`bi bi-chevron-${expandOlt ? 'down' : 'right'}`}></i>
                  <i className="bi bi-router"></i> OLT
                </h5>
                <div className="d-flex align-items-center gap-2" onClick={e => e.stopPropagation()}>
                  {oltData.length > 0 && <span className="badge bg-secondary">{oltData.length}</span>}
                  {ultimaColetaOlt && (
                    <span className="text-muted small">Última coleta: {ultimaColetaOlt.toLocaleString('pt-BR')}</span>
                  )}
                  {user?.isStaff && (
                    <button className="btn btn-sm btn-primary" onClick={abrirModalOlt} disabled={oltColetando}>
                      {oltColetando ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-arrow-repeat me-1" />}
                      Atualizar
                    </button>
                  )}
                </div>
              </div>
              {expandOlt && (
                <div className="card-body">
                  {oltData.length > 0 ? (
                    <div className="row g-3">
                      {oltData.map((olt) => (
                        <div key={olt.id} className="col-xl-6">
                          <div className="card border h-100">
                            <div className="card-body py-2">
                              <div className="row g-2 align-items-start border-bottom pb-2 mb-2">
                                <div className="col-12 col-md-4">
                                  <div className="text-muted small">OLT</div>
                                  <div className="fw-semibold">{olt.nome || '-'}</div>
                                  <div><code className="small">{olt.ip || '-'}</code></div>
                                </div>
                                <div className="col-6 col-md-2">
                                  <div className="text-muted small">Portas PON</div>
                                  <div className="fw-semibold">{olt.num_portas_pon ?? '-'}</div>
                                </div>
                                <div className="col-6 col-md-6">
                                  <div className="text-muted small">ONUs</div>
                                  <div className="fw-semibold">
                                    {(olt.onu_online != null && olt.onu_total != null)
                                      ? `${olt.onu_online}/${olt.onu_total} ONUs online`
                                      : '-'}
                                  </div>
                                </div>
                              </div>
                              {olt.erro && <div className="alert alert-warning py-2 mb-2 small">{olt.erro}</div>}
                              {olt.transceiver_por_porta && olt.transceiver_por_porta.length > 0 ? (
                                <div className="table-responsive" style={{ maxHeight: 220 }}>
                                  <table className="table table-sm table-striped mb-0">
                                    <thead>
                                      <tr>
                                        <th>PON</th>
                                        <th>TX (dBm)</th>
                                        <th>Temp (°C)</th>
                                        <th>Online</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {olt.transceiver_por_porta.map((t, i) => (
                                        <tr key={i}>
                                          <td><strong>{t.pon}</strong></td>
                                          <td>{t.tx_power != null ? t.tx_power : '-'}</td>
                                          <td>{t.temperatura != null ? t.temperatura : '-'}</td>
                                          <td>
                                            <span className={`badge ${t.interface_state === 'Up' ? 'bg-success' : t.interface_state === 'Down' ? 'bg-danger' : 'bg-secondary'}`} style={{ fontSize: '0.7rem' }}>
                                              {t.interface_state || '-'}
                                            </span>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              ) : (
                                <div className="text-muted small">Sem detalhes de PON para exibir.</div>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-muted mb-0 small">Nenhum dado OLT coletado. Cadastre OLTs em Equipamentos com credenciais Telnet e clique em &quot;Coletar OLT&quot;.</p>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'mikrotik' && (
            <div className="row g-3 mb-4">
              <div className="col-12">
                <div className="card h-100">
                  <div className="card-header py-2 d-flex align-items-center justify-content-between">
                    <h6 className="mb-0"><i className="bi bi-hdd-network me-1"></i> Interfaces</h6>
                    <span className="badge bg-secondary">{mikrotikInterfaces.length}</span>
                  </div>
                  <div className="table-responsive">
                    <table className="table table-sm table-hover mb-0">
                      <thead>
                        <tr>
                          <th>Interface</th>
                          <th>Status</th>
                          <th>RX</th>
                          <th>TX</th>
                          <th>VLAN</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mikrotikInterfaces.length > 0 ? (
                          mikrotikInterfaces.map((item) => (
                            <tr key={item.id || `${item.nome}-${item.vlan}`}>
                              <td>{item.nome || '-'}</td>
                              <td>
                                <span className={`badge ${item.status === 'Up' ? 'bg-success' : item.status === 'Down' ? 'bg-danger' : 'bg-secondary'}`}>
                                  {item.status || 'Desconhecido'}
                                </span>
                              </td>
                              <td>{item.rx ?? '-'}</td>
                              <td>{item.tx ?? '-'}</td>
                              <td>{item.vlan ?? '-'}</td>
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan="5" className="text-center text-muted py-3">Sem interfaces para exibir</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'bng' && (
            <div className="card mb-4">
              <div className="card-body">
                <h6 className="card-title mb-2"><i className="bi bi-plug me-1"></i> BNG</h6>
                <p className="text-muted mb-0 small">Estrutura pronta para exibir sessões, throughput e alarmes quando os dados estiverem disponíveis.</p>
              </div>
            </div>
          )}

          {activeTab === 'radio' && (
            <div className="card mb-4">
              <div className="card-body">
                <h6 className="card-title mb-2"><i className="bi bi-broadcast me-1"></i> Radio</h6>
                <p className="text-muted mb-0 small">Estrutura pronta para exibir enlaces, RSSI, throughput e alarmes quando os dados estiverem disponíveis.</p>
              </div>
            </div>
          )}
        </div>

          {showOltModal && (
            <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }} tabIndex={-1}>
              <div className="modal-dialog modal-dialog-centered">
                <div className="modal-content">
                  <div className="modal-header">
                    <h5 className="modal-title">Atualizar OLTs – Credenciais Telnet</h5>
                    <button type="button" className="btn-close" onClick={() => !oltColetando && setShowOltModal(false)} aria-label="Fechar"></button>
                  </div>
                  <form onSubmit={submitModalOlt}>
                    <div className="modal-body">
                      <p className="text-muted small mb-3">O mesmo usuário e senha serão usados para coletar dados de todas as OLTs. Apenas o IP de cada uma difere.</p>
                      <div className="form-check mb-3">
                        <input
                          type="checkbox"
                          className="form-check-input"
                          id="olt-modal-usar-padrao"
                          checked={oltModalUsarPadrao}
                          onChange={e => setOltModalUsarPadrao(e.target.checked)}
                          disabled={oltColetando}
                        />
                        <label className="form-check-label" htmlFor="olt-modal-usar-padrao">
                          Usar credenciais padrão
                        </label>
                      </div>
                      <div className="mb-3">
                        <label className="form-label">Usuário</label>
                        <input
                          type="text"
                          className="form-control"
                          value={oltModalUsuario}
                          onChange={e => setOltModalUsuario(e.target.value)}
                          placeholder="admin"
                          autoComplete="username"
                          disabled={oltColetando || oltModalUsarPadrao}
                          readOnly={oltModalUsarPadrao}
                        />
                      </div>
                      <div className="mb-3">
                        <label className="form-label">Senha</label>
                        <input
                          type="password"
                          className="form-control"
                          value={oltModalUsarPadrao ? '' : oltModalSenha}
                          onChange={e => setOltModalSenha(e.target.value)}
                          placeholder={oltModalUsarPadrao ? '••••••••' : '••••••••'}
                          autoComplete="current-password"
                          disabled={oltColetando || oltModalUsarPadrao}
                          readOnly={oltModalUsarPadrao}
                        />
                        {oltModalUsarPadrao && <small className="text-muted">Definida em Configurações &gt; Conexão</small>}
                      </div>
                      <div className="mb-0">
                        <label className="form-label">Senha Enable <span className="text-muted">(opcional)</span></label>
                        <input
                          type="password"
                          className="form-control"
                          value={oltModalUsarPadrao ? '' : oltModalSenhaEnable}
                          onChange={e => setOltModalSenhaEnable(e.target.value)}
                          placeholder="••••••••"
                          autoComplete="off"
                          disabled={oltColetando || oltModalUsarPadrao}
                          readOnly={oltModalUsarPadrao}
                        />
                      </div>
                      {oltModalErro && <div className="alert alert-danger py-2 mt-2 mb-0 small">{oltModalErro}</div>}
                    </div>
                    <div className="modal-footer">
                      <button type="button" className="btn btn-secondary" onClick={() => !oltColetando && setShowOltModal(false)} disabled={oltColetando}>Cancelar</button>
                      <button type="submit" className="btn btn-primary" disabled={oltColetando}>
                        {oltColetando ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-arrow-repeat me-1" />}
                        Coletar
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            </div>
          )}

          {selectedEquip && (
            <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }} tabIndex={-1} onClick={() => setSelectedEquip(null)}>
              <div className="modal-dialog modal-xl" onClick={e => e.stopPropagation()}>
                <div className="modal-content">
                  <div className="modal-header">
                    <h5 className="modal-title">Detalhes do Equipamento</h5>
                    <button type="button" className="btn-close" onClick={() => setSelectedEquip(null)} aria-label="Fechar"></button>
                  </div>
                  <div className="modal-body">
                    {equipDetailLoading ? (
                      <div className="text-center py-4"><div className="spinner-border text-primary"></div></div>
                    ) : equipDetailError ? (
                      <div className="alert alert-danger mb-0">{equipDetailError}</div>
                    ) : equipDetail ? (
                      <>
                        {(() => {
                          const fromLive = equipments.find(e => e.id === selectedEquip);
                          const fromOverview = overview.find(e => e.id === selectedEquip);
                          const eqRow = fromLive ? { ...(fromOverview || fromLive), ...fromLive } : (fromOverview || equipDetail);
                          const status = eqRow?.status ?? equipDetail.monitoramento?.status ?? 'Desconhecido';
                          const latencia = eqRow?.latencia ?? equipDetail.monitoramento?.latencia;
                          const cpu = eqRow?.cpu ?? equipDetail.telemetria?.cpu;
                          const memoria = eqRow?.memoria ?? equipDetail.telemetria?.memoria;
                          const uptime = eqRow?.uptime ?? equipDetail.telemetria?.uptime;
                          return (
                            <div className="row mb-3">
                              <div className="col-md-6">
                                <p><strong>Nome:</strong> {equipDetail.nome}</p>
                                <p><strong>IP:</strong> <code>{equipDetail.ip}</code></p>
                                <p><strong>Categoria:</strong> {equipDetail.categoria || '-'}</p>
                                <p><strong>Status:</strong> <span className={`badge ${status === 'Online' ? 'bg-success' : status === 'Offline' ? 'bg-danger' : 'bg-secondary'}`}>{status}</span></p>
                                {latencia != null && <p><strong>Latência:</strong> {Number(latencia).toFixed(1)} ms</p>}
                              </div>
                              <div className="col-md-6">
                                {cpu != null && <p><strong>CPU:</strong> {Number(cpu).toFixed(0)}%</p>}
                                {memoria != null && <p><strong>Memória:</strong> {Number(memoria).toFixed(0)}%</p>}
                                {uptime != null && <p><strong>Uptime:</strong> {uptime}</p>}
                                {(eqRow?.ultima_verificacao || equipDetail.ultima_verificacao) && (
                                  <p className="mb-0 ultima-atualizacao">Ping: {eqRow?.ultima_verificacao || equipDetail.ultima_verificacao}</p>
                                )}
                                {(eqRow?.ultima_coleta_telemetria || equipDetail.ultima_coleta_telemetria) && (
                                  <p className="mb-0 ultima-atualizacao">Telemetria: {eqRow?.ultima_coleta_telemetria || equipDetail.ultima_coleta_telemetria}</p>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                        <div className="mb-2">
                          <label className="me-2">Período:</label>
                          <select className="form-select form-select-sm d-inline-block w-auto" value={equipDetailPeriodo} onChange={e => setEquipDetailPeriodo(e.target.value)}>
                            <option value="10m">10 min</option>
                            <option value="1h">1 hora</option>
                            <option value="hoje">Hoje</option>
                            <option value="7d">7 dias</option>
                            <option value="30d">30 dias</option>
                          </select>
                        </div>
                        {equipDetail.historico_latencia && equipDetail.historico_latencia.length > 0 && (
                          <div className="card mb-3">
                            <div className="card-body">
                              <h6 className="card-title">Histórico de Ping (Latência)</h6>
                              <div style={{ height: 180 }}>
                                <Line
                                  data={{
                                    labels: equipDetail.historico_latencia.map(h => h.hora),
                                    datasets: [{
                                      label: 'Latência (ms)',
                                      data: equipDetail.historico_latencia.map(h => h.latencia),
                                      borderColor: '#3b82f6',
                                      backgroundColor: 'rgba(59, 130, 246, 0.1)',
                                      fill: true,
                                      tension: 0.3,
                                    }],
                                  }}
                                  options={{
                                    responsive: true,
                                    maintainAspectRatio: false,
                                    scales: {
                                      y: { beginAtZero: true, title: { display: true, text: 'Latência (ms)' } },
                                      x: { title: { display: true, text: 'Horário' } },
                                    },
                                  }}
                                />
                              </div>
                            </div>
                          </div>
                        )}
                        {equipDetail.historico_telemetria && equipDetail.historico_telemetria.length > 0 && equipDetail.historico_telemetria.some(h => h.cpu != null) && (
                          <div className="card mb-3">
                            <div className="card-body">
                              <h6 className="card-title">Histórico de CPU (%)</h6>
                              <div style={{ height: 180 }}>
                                <Line
                                  data={{
                                    labels: equipDetail.historico_telemetria.map(h => h.hora),
                                    datasets: [{
                                      label: 'CPU (%)',
                                      data: equipDetail.historico_telemetria.map(h => h.cpu),
                                      borderColor: '#8b5cf6',
                                      backgroundColor: 'rgba(139, 92, 246, 0.1)',
                                      fill: true,
                                      tension: 0.3,
                                    }],
                                  }}
                                  options={{
                                    responsive: true,
                                    maintainAspectRatio: false,
                                    scales: {
                                      y: { beginAtZero: true, title: { display: true, text: 'CPU (%)' } },
                                      x: { title: { display: true, text: 'Horário' } },
                                    },
                                  }}
                                />
                              </div>
                            </div>
                          </div>
                        )}
                        {equipDetail.historico_telemetria && equipDetail.historico_telemetria.length > 0 && equipDetail.historico_telemetria.some(h => h.temperatura != null) && (
                          <div className="card mb-3">
                            <div className="card-body">
                              <h6 className="card-title">Histórico de Temperatura (°C)</h6>
                              <div style={{ height: 180 }}>
                                <Line
                                  data={{
                                    labels: equipDetail.historico_telemetria.map(h => h.hora),
                                    datasets: [{
                                      label: 'Temperatura (°C)',
                                      data: equipDetail.historico_telemetria.map(h => h.temperatura),
                                      borderColor: '#f59e0b',
                                      backgroundColor: 'rgba(245, 158, 11, 0.1)',
                                      fill: true,
                                      tension: 0.3,
                                    }],
                                  }}
                                  options={{
                                    responsive: true,
                                    maintainAspectRatio: false,
                                    scales: {
                                      y: { beginAtZero: true, title: { display: true, text: 'Temperatura (°C)' } },
                                      x: { title: { display: true, text: 'Horário' } },
                                    },
                                  }}
                                />
                              </div>
                            </div>
                          </div>
                        )}
                        {equipDetail.historico_telemetria && equipDetail.historico_telemetria.length > 0 && equipDetail.historico_telemetria.some(h => h.memoria != null) && (
                          <div className="card mb-3">
                            <div className="card-body">
                              <h6 className="card-title">Histórico de Memória (%)</h6>
                              <div style={{ height: 180 }}>
                                <Line
                                  data={{
                                    labels: equipDetail.historico_telemetria.map(h => h.hora),
                                    datasets: [{
                                      label: 'Memória (%)',
                                      data: equipDetail.historico_telemetria.map(h => h.memoria),
                                      borderColor: '#10b981',
                                      backgroundColor: 'rgba(16, 185, 129, 0.1)',
                                      fill: true,
                                      tension: 0.3,
                                    }],
                                  }}
                                  options={{
                                    responsive: true,
                                    maintainAspectRatio: false,
                                    scales: {
                                      y: { beginAtZero: true, title: { display: true, text: 'Memória (%)' } },
                                      x: { title: { display: true, text: 'Horário' } },
                                    },
                                  }}
                                />
                              </div>
                            </div>
                          </div>
                        )}
                        {!equipDetail.monitorar && !equipDetail.snmp && (
                          <p className="text-muted mb-0">Equipamento sem monitoramento habilitado. Nenhum gráfico disponível.</p>
                        )}
                        {equipDetail.snmp && (!equipDetail.historico_telemetria || equipDetail.historico_telemetria.length === 0) && (
                          <div className="alert alert-info mb-3">
                            <i className="bi bi-info-circle me-2"></i>
                            Aguardando dados de telemetria. Execute o <strong>Monitoramento completo</strong> (ping + SNMP) na tela de Monitoramento e aguarde a coleta automática (a cada 5 minutos).
                          </div>
                        )}
                        {equipDetail.monitorar && !equipDetail.snmp && (!equipDetail.historico_latencia || equipDetail.historico_latencia.length === 0) && (
                          <p className="text-muted mb-0">Nenhum dado de ping disponível para o período selecionado.</p>
                        )}
                      </>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
