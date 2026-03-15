import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';
import { getEquipamentosParaMonitorar } from '../utils/equipments';
import { useEquipments } from '../context/EquipmentsContext';
import { useMonitoring } from '../context/MonitoringContext';
const INTERVALO_MIN = 5;
const INTERVALO_MAX = 300;
const INTERVALO_DEFAULT = 60;
const NOTIF_OFFLINE_DURACAO_MS = 5000;
const NOTIF_OFFLINE_ANIM_MS = 280;

function CardOffline({ nome, ip, duracaoMs, onRemove }) {
  const [exiting, setExiting] = useState(false);
  const timerRef = useRef(null);
  const removeRef = useRef(null);

  useEffect(() => {
    timerRef.current = setTimeout(() => {
      setExiting(true);
      removeRef.current = setTimeout(onRemove, NOTIF_OFFLINE_ANIM_MS);
    }, duracaoMs);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (removeRef.current) clearTimeout(removeRef.current);
    };
  }, [duracaoMs, onRemove]);

  const handleClose = () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setExiting(true);
    setTimeout(onRemove, NOTIF_OFFLINE_ANIM_MS);
  };

  return (
    <div className={`alert alert-danger shadow-sm py-2 mb-2 notif-offline-card ${exiting ? 'notif-offline-exit' : ''}`}>
      <div className="d-flex align-items-center justify-content-between">
        <span><strong>{nome}</strong><br /><small>{ip}</small></span>
        <button type="button" className="btn-close btn-close-white" onClick={handleClose} aria-label="Fechar" />
      </div>
      <div className="notif-offline-bar" style={{ animationDuration: `${duracaoMs}ms` }} />
    </div>
  );
}

export default function Monitoramento() {
  const { equipments, loadEquipments, updateFromMonitoramento, loading: equipmentsLoading } = useEquipments();
  const { monitorando, modo, progressText, countdownSegundos, iniciarComModo, parar, intervalo, setIntervalo } = useMonitoring();
  const [modalIniciar, setModalIniciar] = useState(false);
  const [modalParar, setModalParar] = useState(false);
  const [ordemColuna, setOrdemColuna] = useState('nome');
  const [ordemReversa, setOrdemReversa] = useState(false);
  const [notificacoes, setNotificacoes] = useState([]);
  const [toast, setToast] = useState('');
  const [acaoAtiva, setAcaoAtiva] = useState('');

  useEffect(() => {
    loadEquipments(false);
  }, [loadEquipments]);

  // Polling periódico para manter dados iguais em todos os clientes (fonte: backend)
  useEffect(() => {
    const interval = setInterval(() => {
      if (!document.hidden) loadEquipments(true);
    }, 30000);
    return () => clearInterval(interval);
  }, [loadEquipments]);

  const removerNotificacao = useCallback((id) => {
    setNotificacoes((prev) => prev.filter((x) => x.id !== id));
  }, []);

  useEffect(() => {
    const handler = (e) => {
      const novos = e.detail || [];
      if (novos.length) {
        setNotificacoes((prev) => [
          ...prev.slice(-4),
          ...novos.map((eq) => ({ tipo: 'offline', ...eq, id: Date.now() + Math.random(), createdAt: Date.now() })),
        ]);
      }
    };
    window.addEventListener('monitoramento-novos-offline', handler);
    return () => window.removeEventListener('monitoramento-novos-offline', handler);
  }, []);

  const handleIniciar = () => {
    setAcaoAtiva('iniciar');
    const eqs = getEquipamentosParaMonitorar(equipments);
    if (intervalo < INTERVALO_MIN) {
      setToast('Intervalo mínimo é 5 segundos');
      setTimeout(() => setToast(''), 3000);
      return;
    }
    if (!eqs.length) {
      setToast('Adicione pelo menos um equipamento para monitorar (com IP, monitorar ativo e operação Ativo).');
      setTimeout(() => setToast(''), 4000);
      return;
    }
    setModalIniciar(true);
  };

  const handleParar = () => {
    setAcaoAtiva('parar');
    if (monitorando) setModalParar(true);
  };

  const recarregarEquipamentos = async () => {
    setAcaoAtiva('recarregar');
    try {
      const data = await fetchAPI(api.recarregarSupabase(), { method: 'POST', body: JSON.stringify({}) });
      if (!data?.error && data?.success) {
        setToast(`Recarregados ${data?.total ?? 0} equipamentos do Supabase`);
      } else if (data?.error) {
        setToast('Supabase indisponível. Exibindo cache local.');
      }
    } catch (_) {
      setToast('Erro ao conectar. Exibindo cache local.');
    }
    await loadEquipments(true);
    setAcaoAtiva(monitorando ? 'parar' : '');
    setTimeout(() => setToast(''), 3000);
  };

  const ordenarPor = (col) => {
    if (ordemColuna === col) setOrdemReversa(r => !r);
    else {
      setOrdemColuna(col);
      setOrdemReversa(false);
    }
  };

  const eqsFiltrados = getEquipamentosParaMonitorar(equipments);
  let ordenados = [...eqsFiltrados].sort((a, b) => {
    const aOff = a.status === 'Offline' ? 0 : 1;
    const bOff = b.status === 'Offline' ? 0 : 1;
    if (aOff !== bOff) return aOff - bOff;
    let valA = a[ordemColuna] ?? '';
    let valB = b[ordemColuna] ?? '';
    if (ordemColuna === 'ip') {
      const ipToNum = ip => (String(ip || '0').split('.').reduce((acc, oct) => acc * 256 + parseInt(oct, 10), 0));
      valA = ipToNum(valA);
      valB = ipToNum(valB);
    } else if (ordemColuna === 'latencia') {
      valA = a.latencia ?? 999999;
      valB = b.latencia ?? 999999;
    } else if (typeof valA === 'string') {
      valA = valA.toLowerCase();
      valB = String(valB).toLowerCase();
    }
    if (valA < valB) return ordemReversa ? 1 : -1;
    if (valA > valB) return ordemReversa ? -1 : 1;
    return 0;
  });

  const pingIndividual = async (eq) => {
    try {
      const resultado = await fetchAPI(api.monitorarEquipamento(), {
        method: 'POST',
        body: JSON.stringify({ id: eq.id, ip: eq.ip, nome: eq.nome, categoria: eq.categoria }),
      });
      if (resultado?.status === 'Offline') {
        setNotificacoes(prev => [...prev.slice(-4), { tipo: 'offline', nome: eq.nome, ip: eq.ip, id: Date.now() + Math.random() }]);
      }
      updateFromMonitoramento([{ id: eq.id, status: resultado?.status, latencia: resultado?.latencia, ultima_verificacao: resultado?.ultima_verificacao }]);
    } catch (_) {}
  };

  return (
    <div className="monitoramento-content">
      <div className="page-header py-2 d-flex align-items-center justify-content-between flex-wrap gap-2">
        <div>
          <h4 className="mb-0 fw-bold"><i className="bi bi-hdd-network me-2"></i> Monitoramento de Equipamentos</h4>
          <p className="subtitle mb-0 small text-muted">Monitoramento contínuo de equipamentos de rede</p>
        </div>
        <Link to="/realtime" className="btn btn-monitoramento btn-sm">
          <i className="bi bi-broadcast me-1"></i> Realtime
        </Link>
      </div>

      {toast && (
        <div className="position-fixed top-0 start-50 translate-middle-x p-3" style={{ zIndex: 1060 }}>
          <div className="alert alert-warning shadow mb-0">{toast}</div>
        </div>
      )}
      {notificacoes.length > 0 && (
        <div className="position-fixed top-0 end-0 p-3 notif-offline-container" style={{ zIndex: 1050, maxWidth: 350 }}>
          {notificacoes.slice(-5).map((n) => (
            <CardOffline
              key={n.id}
              nome={n.nome}
              ip={n.ip}
              duracaoMs={NOTIF_OFFLINE_DURACAO_MS}
              onRemove={() => removerNotificacao(n.id)}
            />
          ))}
        </div>
      )}

      <div className="card mb-3">
        <div className="card-body py-2">
          <div className="row align-items-center">
            <div className="col-md-4">
              <div className="btn-group flex-wrap">
                <button
                  type="button"
                  className={`btn btn-monitoramento ${acaoAtiva === 'iniciar' ? 'is-active' : ''}`}
                  onClick={handleIniciar}
                  disabled={monitorando || equipmentsLoading}
                >
                  <i className="bi bi-play-circle me-1"></i> Iniciar Monitoramento
                </button>
                <button
                  type="button"
                  className={`btn btn-monitoramento ${acaoAtiva === 'parar' ? 'is-active' : ''}`}
                  onClick={handleParar}
                  disabled={!monitorando}
                >
                  <i className="bi bi-stop-circle me-1"></i> Parar
                </button>
                <button
                  type="button"
                  className={`btn btn-monitoramento ${acaoAtiva === 'recarregar' ? 'is-active' : ''}`}
                  onClick={recarregarEquipamentos}
                  disabled={equipmentsLoading}
                  title="Recarregar equipamentos do banco"
                >
                  {equipmentsLoading ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-arrow-clockwise me-1" />} Recarregar
                </button>
              </div>
            </div>
            <div className="col-md-4 text-center">
              {monitorando && <span className="badge badge-orange me-2">{progressText}</span>}
              {monitorando && countdownSegundos > 0 && (
                <span className="badge bg-secondary"><i className="bi bi-clock me-1"></i> Próximo: {countdownSegundos}s</span>
              )}
            </div>
            <div className="col-md-4 text-end">
              <label htmlFor="intervalo-mon" className="form-label me-2">Intervalo (segundos):</label>
              <input type="number" id="intervalo-mon" className="form-control d-inline-block" value={intervalo} onChange={e => setIntervalo(Math.max(INTERVALO_MIN, Math.min(INTERVALO_MAX, +e.target.value || INTERVALO_MIN)))} min={INTERVALO_MIN} max={INTERVALO_MAX} style={{ width: 100 }} disabled={monitorando} />
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header"><h5 className="mb-0"><i className="bi bi-table me-2"></i> Equipamentos Monitorados</h5></div>
        <div className="card-body p-0">
          <div className="table-responsive" style={{ maxHeight: '65vh', overflowY: 'auto' }}>
            <table className="table table-striped table-hover mb-0" id="tabela-monitoramento">
              <thead className="table-light">
                <tr>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, cursor: 'pointer', backgroundColor: 'var(--bs-table-bg)' }} onClick={() => ordenarPor('categoria')}>Categoria</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, cursor: 'pointer', backgroundColor: 'var(--bs-table-bg)' }} onClick={() => ordenarPor('nome')}>Nome</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, cursor: 'pointer', backgroundColor: 'var(--bs-table-bg)' }} onClick={() => ordenarPor('ip')}>IP</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, cursor: 'pointer', backgroundColor: 'var(--bs-table-bg)' }} onClick={() => ordenarPor('status')}>Status</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, cursor: 'pointer', backgroundColor: 'var(--bs-table-bg)' }} onClick={() => ordenarPor('latencia')}>Latência (ms)</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)' }}>CPU</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)' }}>Memória</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)' }}>Temperatura</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)' }}>Uptime</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, cursor: 'pointer', backgroundColor: 'var(--bs-table-bg)' }} onClick={() => ordenarPor('ultima_verificacao')}>Última Verificação</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {equipmentsLoading && eqsFiltrados.length === 0 ? (
                  <tr><td colSpan={11} className="text-center py-4"><div className="spinner-border text-primary" /></td></tr>
                ) : !ordenados.length ? (
                  <tr><td colSpan={11} className="text-center text-muted py-4">Nenhum equipamento encontrado. Adicione equipamentos na tela Equipamentos.</td></tr>
                ) : (
                  ordenados.map(eq => (
                    <tr key={eq.id} className={eq.status === 'Offline' ? 'table-danger' : ''}>
                      <td>{eq.categoria || '-'}</td>
                      <td>{eq.nome}</td>
                      <td><code>{eq.ip}</code></td>
                      <td>
                        <span className={`fw-semibold ${eq.status === 'Online' ? 'text-success' : eq.status === 'Offline' ? 'text-danger' : 'text-secondary'}`}>
                          {eq.status || 'Desconhecido'}
                        </span>
                      </td>
                      <td className={eq.latencia != null && eq.latencia > 50 ? 'text-warning' : ''}>{eq.latencia != null ? eq.latencia.toFixed(2) : '-'}</td>
                      <td>{modo === 'completo' && eq.cpu != null ? eq.cpu.toFixed(0) + '%' : '-'}</td>
                      <td>{modo === 'completo' && eq.memoria != null ? eq.memoria.toFixed(0) + '%' : '-'}</td>
                      <td>{modo === 'completo' && eq.temperatura != null ? eq.temperatura.toFixed(1) + ' °C' : '-'}</td>
                      <td>{modo === 'completo' && eq.uptime != null ? String(eq.uptime) : '-'}</td>
                      <td>{eq.ultima_verificacao || '-'}</td>
                      <td>
                        <button type="button" className="btn btn-sm btn-monitoramento" title="Ping" onClick={() => pingIndividual(eq)}><i className="bi bi-wifi" /></button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Modal: Como deseja monitorar? */}
      {modalIniciar && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }} tabIndex={-1}>
          <div className="modal-dialog modal-dialog-centered modal-lg">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title"><i className="bi bi-play-circle me-2"></i> Iniciar monitoramento</h5>
                <button type="button" className="btn-close" onClick={() => setModalIniciar(false)} aria-label="Fechar" />
              </div>
              <div className="modal-body">
                <p className="text-muted mb-4">Escolha o tipo de verificação:</p>
                <div className="d-flex flex-column gap-3">
                  <button type="button" className="btn btn-monitoramento text-start p-4" onClick={() => { setModalIniciar(false); iniciarComModo('ping', intervalo); }}>
                    <strong><i className="bi bi-wifi me-2"></i> Somente ping</strong><br />
                    <span className="opacity-90 small">Verifica apenas online/offline e latência. Mais rápido.</span>
                  </button>
                  <button type="button" className="btn btn-monitoramento text-start p-4" onClick={() => { setModalIniciar(false); iniciarComModo('completo', intervalo); }}>
                    <strong><i className="bi bi-cpu me-2"></i> Monitoramento completo</strong><br />
                    <span className="opacity-90 small">Ping + coleta de telemetria SNMP (CPU, memória, temperatura) nos equipamentos com SNMP ativo.</span>
                  </button>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-monitoramento" onClick={() => setModalIniciar(false)}>Cancelar</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Parar monitoramento? */}
      {modalParar && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }} tabIndex={-1}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title"><i className="bi bi-stop-circle me-2"></i> Parar monitoramento?</h5>
                <button type="button" className="btn-close" onClick={() => setModalParar(false)} aria-label="Fechar" />
              </div>
              <div className="modal-body">Deseja realmente parar o monitoramento dos equipamentos?</div>
              <div className="modal-footer">
                <button type="button" className="btn btn-monitoramento" onClick={() => setModalParar(false)}>Cancelar</button>
                <button type="button" className="btn btn-monitoramento" onClick={() => { setModalParar(false); parar(); }}><i className="bi bi-stop-circle me-1"></i> Parar monitoramento</button>
              </div>
            </div>
          </div>
        </div>
      )}

      <style>{`
        .notif-offline-container .notif-offline-card {
          animation: notifOfflineEnter 0.25s ease-out forwards;
          overflow: hidden;
          position: relative;
        }
        .notif-offline-container .notif-offline-card.notif-offline-exit {
          animation: notifOfflineExit 0.28s ease-in forwards;
        }
        @keyframes notifOfflineEnter {
          from { opacity: 0; transform: translateX(100%); }
          to { opacity: 1; transform: translateX(0); }
        }
        @keyframes notifOfflineExit {
          from { opacity: 1; transform: translateX(0); }
          to { opacity: 0; transform: translateX(100%); }
        }
        .notif-offline-bar {
          position: absolute;
          bottom: 0;
          left: 0;
          height: 2px;
          background: rgba(255,255,255,0.4);
          animation: notifBarShrink linear forwards;
          transform-origin: left;
        }
        @keyframes notifBarShrink {
          from { width: 100%; }
          to { width: 0%; }
        }
        .btn-monitoramento { background-color: #6c757d; border-color: #6c757d; color: #fff; }
        .btn-monitoramento:hover:not(:disabled) { background-color: #eb8300; border-color: #eb8300; color: #fff; }
        .btn-monitoramento.is-active { background-color: #eb8300; border-color: #eb8300; color: #fff; }
        .badge-orange { background-color: #eb8300; color: #fff; }
        #tabela-monitoramento tbody td { padding: 0.4rem 0.5rem; vertical-align: middle; }
        #tabela-monitoramento tbody .btn-sm { padding: 0.15rem 0.35rem; font-size: 0.7rem; width: 28px; height: 24px; display: inline-flex; align-items: center; justify-content: center; }
        .monitoramento-content .table,
        .monitoramento-content table,
        .monitoramento-content tbody,
        .monitoramento-content td,
        .monitoramento-content th,
        .monitoramento-content .badge,
        .monitoramento-content .btn,
        .monitoramento-content .form-control,
        .monitoramento-content .form-select,
        .monitoramento-content .alert,
        .monitoramento-content .subtitle,
        .monitoramento-content .card-body,
        .monitoramento-content .text-muted {
          font-size: 0.92em;
        }
      `}</style>
    </div>
  );
}
