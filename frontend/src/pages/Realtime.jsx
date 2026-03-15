import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';
import { getEquipamentosParaMonitorar } from '../utils/equipments';
import { useEquipments } from '../context/EquipmentsContext';
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
  Legend,
  Filler,
} from 'chart.js';
import { Line } from 'react-chartjs-2';

ChartJS.register(
  CategoryScale,
  LinearScale,
  LineElement,
  PointElement,
  Tooltip,
  Legend,
  Filler,
);

const MAX_EQUIPAMENTOS_SEM_POP = 3;
const INTERVALO_MS = 1500;  // 1.5s entre pings para não sobrecarregar
const MAX_POINTS = 60;
const CORES = [
  { line: 'rgba(235,131,0,1)', fill: 'rgba(235,131,0,0.15)' },
  { line: 'rgba(13,110,253,1)', fill: 'rgba(13,110,253,0.15)' },
  { line: 'rgba(25,135,84,1)', fill: 'rgba(25,135,84,0.15)' },
  { line: 'rgba(111,66,193,1)', fill: 'rgba(111,66,193,0.15)' },
  { line: 'rgba(214,51,132,1)', fill: 'rgba(214,51,132,0.15)' },
  { line: 'rgba(13,202,240,1)', fill: 'rgba(13,202,240,0.15)' },
  { line: 'rgba(253,126,20,1)', fill: 'rgba(253,126,20,0.15)' },
  { line: 'rgba(32,201,151,1)', fill: 'rgba(32,201,151,0.15)' },
];

export default function Realtime() {
  const { equipments, loadEquipments, loading } = useEquipments();
  const [pops, setPops] = useState([]);
  const [selectedPopId, setSelectedPopId] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);
  const [seriesMap, setSeriesMap] = useState({});
  const [searchTerm, setSearchTerm] = useState('');
  const [toast, setToast] = useState('');
  const inFlightRef = useRef({});
  const [ipManual, setIpManual] = useState('');
  const [ipManualRodando, setIpManualRodando] = useState(false);
  const [mostrarIpManual, setMostrarIpManual] = useState(false);
  const [ipManualDados, setIpManualDados] = useState({ labels: [], data: [], latestLatency: null, status: null });
  const ipManualIntervalRef = useRef(null);

  useEffect(() => {
    loadEquipments(false);
  }, [loadEquipments]);

  useEffect(() => {
    let cancelled = false;
    fetchAPI(api.pops())
      .then(data => { if (!cancelled) setPops(Array.isArray(data) ? data : []); })
      .catch(() => { if (!cancelled) setPops([]); });
    return () => { cancelled = true; };
  }, []);

  const equipamentosDisponiveis = useMemo(() => {
    const base = getEquipamentosParaMonitorar(equipments);
    if (!selectedPopId) return base;
    const pid = parseInt(selectedPopId, 10);
    if (Number.isNaN(pid)) return base;
    return base.filter(e => e.pop_id === pid);
  }, [equipments, selectedPopId]);
  const equipamentosFiltrados = useMemo(() => {
    const termo = searchTerm.trim().toLowerCase();
    if (!termo) return equipamentosDisponiveis;
    return equipamentosDisponiveis.filter(e => {
      const nome = String(e.nome || '').toLowerCase();
      const ip = String(e.ip || '').toLowerCase();
      const categoria = String(e.categoria || '').toLowerCase();
      return nome.includes(termo) || ip.includes(termo) || categoria.includes(termo);
    });
  }, [equipamentosDisponiveis, searchTerm]);

  const selecionados = useMemo(() => (
    equipamentosDisponiveis.filter(e => selectedIds.includes(e.id))
  ), [equipamentosDisponiveis, selectedIds]);

  const limiteEquipamentos = selectedPopId ? Infinity : MAX_EQUIPAMENTOS_SEM_POP;
  const toggleEquipamento = (id) => {
    setSelectedIds(prev => {
      if (prev.includes(id)) return prev.filter(x => x !== id);
      if (prev.length >= limiteEquipamentos) {
        setToast(selectedPopId ? 'Limite atingido.' : 'Você pode selecionar no máximo 3 equipamentos (ou selecione um POP para sem limite).');
        setTimeout(() => setToast(''), 3000);
        return prev;
      }
      return [...prev, id];
    });
  };

  useEffect(() => {
    setSeriesMap(prev => {
      const next = {};
      selectedIds.forEach(id => {
        next[id] = prev[id] || { labels: [], data: [], latestLatency: null, status: null };
      });
      return next;
    });
  }, [selectedIds]);

  const PING_TIMEOUT_MS = 4500;  // Backend modo rápido: 3s + margem rede

  const pingEquipamento = useCallback(async (eqId) => {
    const eq = equipamentosDisponiveis.find(e => e.id === eqId);
    if (!eq) return;
    if (inFlightRef.current[eqId]) return;
    inFlightRef.current[eqId] = true;
    const label = new Date().toLocaleTimeString('pt-BR', { hour12: false });
    try {
      const resultado = await fetchAPI(api.monitorarEquipamento(), {
        method: 'POST',
        body: JSON.stringify({ id: eq.id, ip: eq.ip, nome: eq.nome, categoria: eq.categoria, rapido: true }),
        timeout: PING_TIMEOUT_MS,
      });
      const latencia = resultado?.latencia ?? null;
      const status = resultado?.status || 'Desconhecido';
      setSeriesMap(prev => {
        const atual = prev[eqId] || { labels: [], data: [] };
        const labels = [...atual.labels, label].slice(-MAX_POINTS);
        const data = [...atual.data, latencia].slice(-MAX_POINTS);
        return {
          ...prev,
          [eqId]: { ...atual, labels, data, latestLatency: latencia, status },
        };
      });
    } catch (_) {
      setSeriesMap(prev => {
        const atual = prev[eqId] || { labels: [], data: [] };
        const labels = [...atual.labels, label].slice(-MAX_POINTS);
        const data = [...atual.data, null].slice(-MAX_POINTS);
        return {
          ...prev,
          [eqId]: { ...atual, labels, data, latestLatency: null, status: 'Falha' },
        };
      });
    } finally {
      inFlightRef.current[eqId] = false;
    }
  }, [equipamentosDisponiveis]);

  useEffect(() => {
    if (!selecionados.length) return;
    const ids = selecionados.map(e => e.id);
    const timers = ids.map(eqId => {
      const tick = () => pingEquipamento(eqId);
      tick();
      return setInterval(tick, INTERVALO_MS);
    });
    return () => timers.forEach(clearInterval);
  }, [selecionados, pingEquipamento]);

  const iniciarPingManual = useCallback(() => {
    const ip = (ipManual || '').trim();
    if (!ip) {
      setToast('Informe o IP para pingar.');
      setTimeout(() => setToast(''), 3000);
      return;
    }
    setIpManualRodando(true);
    setIpManualDados({ labels: [], data: [], latestLatency: null, status: null });
  }, [ipManual]);

  const pararPingManual = useCallback(() => {
    setIpManualRodando(false);
    if (ipManualIntervalRef.current) {
      clearInterval(ipManualIntervalRef.current);
      ipManualIntervalRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!ipManualRodando || !(ipManual || '').trim()) return;
    const ip = (ipManual || '').trim();
    const intervaloPingManual = 1500;
    const runPing = async () => {
      try {
        const resultado = await fetchAPI(api.monitorarEquipamento(), {
          method: 'POST',
          body: JSON.stringify({ ip, diagnostico: true }),
          timeout: 4500,
        });
        const label = new Date().toLocaleTimeString('pt-BR', { hour12: false });
        const latencia = resultado?.latencia ?? null;
        const status = resultado?.status || 'Offline';
        setIpManualDados(prev => {
          const labels = [...prev.labels, label].slice(-MAX_POINTS);
          const data = [...prev.data, latencia].slice(-MAX_POINTS);
          return { labels, data, latestLatency: latencia, status };
        });
      } catch (_) {
        const label = new Date().toLocaleTimeString('pt-BR', { hour12: false });
        setIpManualDados(prev => {
          const labels = [...prev.labels, label].slice(-MAX_POINTS);
          const data = [...prev.data, null].slice(-MAX_POINTS);
          return { ...prev, labels, data, latestLatency: null, status: 'Falha' };
        });
      }
    };
    runPing();
    ipManualIntervalRef.current = setInterval(runPing, intervaloPingManual);
    return () => {
      if (ipManualIntervalRef.current) clearInterval(ipManualIntervalRef.current);
    };
  }, [ipManualRodando, ipManual]);

  const chartHeight = selecionados.length <= 1 ? 230 : selecionados.length <= 3 ? 210 : 180;
  const maxLatency = useMemo(() => {
    const values = selecionados.flatMap(eq => (seriesMap[eq.id]?.data || []).filter(v => v != null && typeof v === 'number'));
    if (!values.length) return null;
    return Math.max(...values);
  }, [selecionados, seriesMap]);
  const yMax = maxLatency != null ? Math.max(10, Math.ceil(maxLatency * 1.1)) : null;

  return (
    <div className="realtime-content">
      <div className="page-header py-2 d-flex align-items-center justify-content-between flex-wrap gap-2">
        <div>
          <h4 className="mb-0 fw-bold"><i className="bi bi-broadcast me-2"></i> Realtime</h4>
          <p className="subtitle mb-0 small text-muted">Ping em tempo real (1/s por equipamento, timeout 1s). Falha = quebra no gráfico.</p>
        </div>
        <Link to="/monitoramento" className="btn btn-outline-secondary btn-sm">
          <i className="bi bi-arrow-left me-1"></i> Voltar ao Monitoramento
        </Link>
      </div>

      {toast && (
        <div className="position-fixed top-0 start-50 translate-middle-x p-3" style={{ zIndex: 1060 }}>
          <div className="alert alert-warning shadow mb-0">{toast}</div>
        </div>
      )}

      <div className="card mb-3">
        <div className="card-header d-flex align-items-center justify-content-between flex-wrap gap-2">
          <h6 className="mb-0"><i className="bi bi-hdd-network me-2"></i>
            {selectedPopId ? 'Selecione os equipamentos do POP' : 'Selecione até 3 equipamentos'}
          </h6>
          <div className="flex-grow-1 d-flex justify-content-center align-items-center gap-2 flex-wrap">
            <select
              className="form-select form-select-sm"
              value={selectedPopId}
              onChange={(e) => { setSelectedPopId(e.target.value); setSelectedIds([]); }}
              style={{ maxWidth: 200 }}
              aria-label="Filtrar por POP"
            >
              <option value="">Todos os equipamentos</option>
              {pops.map(p => (
                <option key={p.id} value={p.id}>{p.nome}</option>
              ))}
            </select>
            <input
              type="text"
              className="form-control form-control-sm"
              placeholder="Pesquisar por nome, IP ou categoria"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              style={{ maxWidth: 320 }}
              aria-label="Pesquisar equipamentos"
            />
            <button
              type="button"
              className={`btn btn-sm ${mostrarIpManual ? 'btn-primary' : 'btn-outline-secondary'}`}
              onClick={() => setMostrarIpManual(prev => !prev)}
              title="Ping em IP manual"
              aria-label="Ping em IP manual"
            >
              <i className="bi bi-search"></i>
            </button>
            <button
              type="button"
              className="btn btn-outline-secondary btn-sm"
              onClick={() => setSelectedIds([])}
              title="Desmarcar todos"
              aria-label="Desmarcar todos"
            >
              <i className="bi bi-x-lg"></i>
            </button>
          </div>
          <span className="badge bg-secondary">{selectedIds.length}{selectedPopId ? '' : `/${MAX_EQUIPAMENTOS_SEM_POP}`} selecionados</span>
        </div>
        <div className="card-body p-0">
          <div className="table-responsive" style={{ maxHeight: '28vh', overflowY: 'auto' }}>
            <table className="table table-striped table-hover mb-0">
              <thead className="table-light">
                <tr>
                  <th style={{ width: 70 }}>Selecionar</th>
                  <th>Categoria</th>
                  <th>Nome</th>
                  <th>IP</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {loading && equipamentosFiltrados.length === 0 ? (
                  <tr><td colSpan={5} className="text-center py-4"><div className="spinner-border text-primary" /></td></tr>
                ) : equipamentosFiltrados.length === 0 ? (
                  <tr><td colSpan={5} className="text-center text-muted py-4">Nenhum equipamento encontrado com esse filtro.</td></tr>
                ) : (
                  equipamentosFiltrados.map(eq => (
                    <tr key={eq.id}>
                      <td>
                        <input
                          type="checkbox"
                          className="form-check-input"
                          checked={selectedIds.includes(eq.id)}
                          onChange={() => toggleEquipamento(eq.id)}
                          aria-label={`Selecionar ${eq.nome}`}
                        />
                      </td>
                      <td>{eq.categoria || '-'}</td>
                      <td>{eq.nome}</td>
                      <td><code>{eq.ip}</code></td>
                      <td>
                        <span className={`fw-semibold ${eq.status === 'Online' ? 'text-success' : eq.status === 'Offline' ? 'text-danger' : 'text-secondary'}`}>
                          {eq.status || 'Desconhecido'}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Ping em IP manual */}
      {mostrarIpManual && (
        <div className="card mb-3 border-primary">
          <div className="card-header py-2 d-flex align-items-center justify-content-between flex-wrap gap-2">
            <strong><i className="bi bi-search me-2"></i> Ping em IP manual</strong>
            <div className="d-flex align-items-center gap-2">
              <input
                type="text"
                className="form-control form-control-sm"
                placeholder="Ex: 192.168.1.1 ou 8.8.8.8"
                value={ipManual}
                onChange={(e) => setIpManual(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && iniciarPingManual()}
                style={{ width: 180 }}
                disabled={ipManualRodando}
              />
              {ipManualRodando ? (
                <button type="button" className="btn btn-danger btn-sm" onClick={pararPingManual}>
                  <i className="bi bi-stop-fill me-1"></i> Parar
                </button>
              ) : (
                <button type="button" className="btn btn-primary btn-sm" onClick={iniciarPingManual}>
                  <i className="bi bi-play-fill me-1"></i> Iniciar
                </button>
              )}
            </div>
          </div>
          {(ipManualRodando || ipManualDados.labels.length > 0) && (
            <div className="card-body py-2">
              <div className="d-flex align-items-center gap-2 mb-2 small">
                <span className="text-muted">IP: <code>{(ipManual || '').trim() || '—'}</code></span>
                {ipManualDados.status && (
                  <span className={`badge ${ipManualDados.status === 'Online' ? 'bg-success' : ipManualDados.status === 'Falha' ? 'bg-warning' : 'bg-danger'}`}>
                    {ipManualDados.status}
                  </span>
                )}
                {ipManualDados.latestLatency != null && (
                  <span className="fw-semibold">{Number(ipManualDados.latestLatency).toFixed(1)} ms</span>
                )}
              </div>
              <div style={{ height: 200 }}>
                <Line
                  data={{
                    labels: ipManualDados.labels,
                    datasets: [{
                      label: 'Latência (ms)',
                      data: ipManualDados.data,
                      borderColor: 'rgba(13, 110, 253, 1)',
                      backgroundColor: 'rgba(13, 110, 253, 0.1)',
                      tension: 0.35,
                      fill: true,
                      pointRadius: 0,
                      borderWidth: 2,
                      spanGaps: false,
                    }],
                  }}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    animation: false,
                    plugins: { legend: { display: false } },
                    scales: {
                      x: { ticks: { maxTicksLimit: 8 } },
                      y: {
                        beginAtZero: true,
                        ticks: { callback: (v) => `${v} ms` },
                      },
                    },
                  }}
                />
              </div>
            </div>
          )}
        </div>
      )}

      <div className="row g-3">
        {selecionados.length === 0 && (
          <div className="col-12">
            <div className="alert alert-info mb-0">
              {selectedPopId ? 'Selecione os equipamentos do POP para iniciar os pings em tempo real.' : 'Selecione 1 a 3 equipamentos (ou escolha um POP para sem limite) para iniciar os pings em tempo real.'}
            </div>
          </div>
        )}
        {selecionados.map((eq, index) => {
          const serie = seriesMap[eq.id] || { labels: [], data: [], latestLatency: null, status: null };
          const cores = CORES[index % CORES.length];
          const chartData = {
            labels: serie.labels,
            datasets: [{
              label: 'Latência (ms)',
              data: serie.data,
              borderColor: cores.line,
              backgroundColor: cores.fill,
              tension: 0.35,
              fill: true,
              pointRadius: 0,
              borderWidth: 2,
              spanGaps: false,
            }],
          };
          const colClass = selecionados.length === 1 ? 'col-12' : selecionados.length === 2 ? 'col-12 col-lg-6' : 'col-12 col-md-6 col-lg-4';
          return (
            <div className={colClass} key={eq.id}>
              <div className="card h-100">
                <div className="card-header d-flex align-items-center justify-content-between">
                  <div>
                    <div className="fw-semibold">{eq.nome}</div>
                    <div className="small text-muted"><code>{eq.ip}</code></div>
                  </div>
                  <div className="text-end">
                    <div className="fw-bold">{serie.latestLatency != null ? `${Number(serie.latestLatency).toFixed(2)} ms` : serie.status === 'Falha' ? '—' : '-'}</div>
                    <div className={`small ${serie.status === 'Online' ? 'text-success' : serie.status === 'Offline' ? 'text-danger' : serie.status === 'Falha' ? 'text-warning' : 'text-secondary'}`}>
                      {serie.status || 'Aguardando'}
                    </div>
                  </div>
                </div>
                <div className="card-body">
                  <div style={{ height: chartHeight }}>
                    <Line
                      data={chartData}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        animation: false,
                        scales: {
                          x: { ticks: { maxTicksLimit: 6 } },
                          y: {
                            beginAtZero: true,
                            ...(yMax ? { max: yMax } : {}),
                            ticks: { callback: (v) => `${v} ms` },
                          },
                        },
                        plugins: {
                          legend: { display: false },
                          tooltip: {
                            callbacks: {
                              label: (ctx) => {
                                const v = ctx.parsed.y;
                                return v == null ? 'Falha (timeout)' : `${v} ms`;
                              },
                            },
                          },
                        },
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <style>{`
        .realtime-content .table,
        .realtime-content table,
        .realtime-content tbody,
        .realtime-content td,
        .realtime-content th,
        .realtime-content .badge,
        .realtime-content .btn,
        .realtime-content .form-control,
        .realtime-content .form-select,
        .realtime-content .alert,
        .realtime-content .subtitle,
        .realtime-content .card-body,
        .realtime-content .text-muted {
          font-size: 0.92em;
        }
      `}</style>
    </div>
  );
}
