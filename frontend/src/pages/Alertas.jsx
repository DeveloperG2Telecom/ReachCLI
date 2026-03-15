import React, { useState, useEffect, useCallback, useRef } from 'react';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';

const TIPO_LABELS = {
  offline: 'Offline',
  latencia: 'Latência',
  cpu: 'CPU',
  temperatura: 'Temperatura',
  memoria: 'Memória',
  snmp_falha: 'Falha SNMP',
  olt_pon_offline: 'OLT – PON offline',
  olt_temperatura: 'OLT – Temperatura alta',
  olt_tx_power: 'OLT – Potência TX baixa',
};

const CRITERIO_LABELS = {
  latencia: 'Latência (ms)',
  cpu: 'CPU (%)',
  temperatura: 'Temperatura (°C)',
  memoria: 'Memória (%)',
  offline: 'Equipamento Offline',
  olt_temperatura_pon: 'OLT – Temperatura PON (°C)',
  olt_pon_offline: 'OLT – PON Up→Down',
  olt_tx_power: 'OLT – Potência TX (dBm)',
};

function duracaoAlerta(criadoEm) {
  if (!criadoEm) return '-';
  const diff = (Date.now() - new Date(criadoEm).getTime()) / 1000;
  if (diff < 60) return 'há ' + Math.max(0, Math.floor(diff)) + ' s';
  if (diff < 3600) return 'há ' + Math.floor(diff / 60) + ' min';
  if (diff < 86400) return 'há ' + Math.floor(diff / 3600) + ' h';
  return 'há ' + Math.floor(diff / 86400) + ' dia(s)';
}

export default function Alertas() {
  const { user } = useAuth();
  const [alertas, setAlertas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [atualizando, setAtualizando] = useState(false);
  const [toast, setToast] = useState({ visible: false, message: '' });
  const [modalConfigAberto, setModalConfigAberto] = useState(false);
  const [criterios, setCriterios] = useState([]);
  const [criteriosLoading, setCriteriosLoading] = useState(false);
  const [criteriosSaving, setCriteriosSaving] = useState(false);
  const [blinkMap, setBlinkMap] = useState({});
  const [lastTriggerAt, setLastTriggerAt] = useState(null);
  const blinkTimersRef = useRef({});
  const blinkedRef = useRef(new Set());

  const showToast = (message) => {
    setToast({ visible: true, message });
    setTimeout(() => setToast(prev => ({ ...prev, visible: false })), 2500);
  };

  const carregarAlertas = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await fetchAPI(api.alertas() + '?limite=100', { showLoading: false });
      if (data && data.error) {
        setAlertas([]);
        return;
      }
      let list = Array.isArray(data) ? data : (data?.results || []);
      list = list.slice().sort((a, b) => {
        const aOff = a.tipo_metrica === 'offline' ? 1 : 0;
        const bOff = b.tipo_metrica === 'offline' ? 1 : 0;
        if (aOff !== bOff) return bOff - aOff;
        return 0;
      });
      setAlertas(list);
    } catch (e) {
      setAlertas([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    carregarAlertas();
  }, [carregarAlertas]);

  useEffect(() => {
    const handleNovosOffline = () => {
      setLastTriggerAt(Date.now());
      carregarAlertas(true);
    };
    const handleNovosOnline = () => {
      setLastTriggerAt(Date.now());
      carregarAlertas(true);
    };
    const handleVisibility = () => {
      if (!document.hidden) {
        carregarAlertas(true);
      }
    };
    window.addEventListener('monitoramento-novos-offline', handleNovosOffline);
    window.addEventListener('monitoramento-novos-online', handleNovosOnline);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('monitoramento-novos-offline', handleNovosOffline);
      window.removeEventListener('monitoramento-novos-online', handleNovosOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [carregarAlertas]);

  // Atualiza a cada 30s para INFO (equip. online) sumir após ~1 min conforme backend
  useEffect(() => {
    const id = setInterval(() => {
      if (!document.hidden) carregarAlertas(true);
    }, 30000);
    return () => clearInterval(id);
  }, [carregarAlertas]);

  useEffect(() => {
    if (!lastTriggerAt) return;
    const next = {};
    const margemMs = 2000;
    alertas.forEach((a) => {
      if (a.tipo_metrica !== 'offline' && a.tipo_metrica !== 'online') return;
      const key = a.id || `${a.tipo_metrica}-${a.equipamento_id}-${a.criado_em}`;
      if (blinkedRef.current.has(key)) return;
      const ts = Date.parse(a.criado_em || a.atualizado_em || '');
      if (!Number.isFinite(ts)) return;
      if (ts < (lastTriggerAt - margemMs)) return;
      next[key] = a.tipo_metrica;
      blinkedRef.current.add(key);
      blinkTimersRef.current[key] = setTimeout(() => {
        setBlinkMap((prev) => {
          const copy = { ...prev };
          delete copy[key];
          return copy;
        });
        delete blinkTimersRef.current[key];
      }, 5000);
    });
    if (Object.keys(next).length > 0) {
      setBlinkMap((prev) => ({ ...prev, ...next }));
    }
  }, [alertas, lastTriggerAt]);

  const handleAtualizar = async () => {
    setAtualizando(true);
    setLastTriggerAt(Date.now());
    try {
      await Promise.all([
        fetchAPI(api.monitorarLote(), { method: 'POST', body: JSON.stringify({}) }).catch(() => ({})),
        fetchAPI(api.telemetriaColetarTodos(), { method: 'POST', body: JSON.stringify({}) }).catch(() => ({})),
      ]);
      await carregarAlertas(true);
      showToast('Lista de alertas atualizada.');
    } catch (e) {
      showToast('Erro ao atualizar.');
    } finally {
      setAtualizando(false);
    }
  };

  const carregarCriterios = useCallback(async () => {
    setCriteriosLoading(true);
    try {
      const data = await fetchAPI(api.alertasCriterios());
      if (Array.isArray(data)) setCriterios(data);
      else setCriterios([]);
    } catch (e) {
      setCriterios([]);
    } finally {
      setCriteriosLoading(false);
    }
  }, []);

  const abrirModalConfig = () => {
    setModalConfigAberto(true);
    carregarCriterios();
  };

  const salvarCriterios = async () => {
    const payload = criterios.map(c => {
      const obj = { tipo_metrica: c.tipo_metrica };
      const semLimite = ['offline', 'olt_pon_offline'];
      if (!semLimite.includes(c.tipo_metrica)) {
        const laranja = c.limite_laranja != null && String(c.limite_laranja).trim() !== '' ? parseFloat(c.limite_laranja) : null;
        const vermelho = c.limite_vermelho != null && String(c.limite_vermelho).trim() !== '' ? parseFloat(c.limite_vermelho) : null;
        const min = c.valor_minimo != null && String(c.valor_minimo).trim() !== '' ? parseFloat(c.valor_minimo) : null;
        const max = c.valor_maximo != null && String(c.valor_maximo).trim() !== '' ? parseFloat(c.valor_maximo) : null;
        obj.limite_laranja = Number.isFinite(laranja) ? laranja : null;
        obj.limite_vermelho = Number.isFinite(vermelho) ? vermelho : null;
        obj.valor_minimo = Number.isFinite(min) ? min : null;
        obj.valor_maximo = Number.isFinite(max) ? max : null;
      }
      obj.ativo = c.ativo !== false;
      return obj;
    });
    setCriteriosSaving(true);
    try {
      await fetchAPI(api.alertasCriterios(), { method: 'POST', body: JSON.stringify(payload) });
      showToast('Critérios salvos com sucesso.');
      setModalConfigAberto(false);
    } catch (e) {
      showToast('Erro ao salvar critérios.');
    } finally {
      setCriteriosSaving(false);
    }
  };

  const setCriterioCampo = (index, field, value) => {
    setCriterios(prev => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };

  return (
    <div className="page-alertas">
      {/* Header compacto */}
      <div className="page-header py-2">
        <div>
          <h4 className="mb-0 fw-bold">
            <i className="bi bi-bell me-2"></i> Alertas
          </h4>
          <p className="subtitle mb-0 small text-muted">
            Problemas ainda não resolvidos (erros atuais). Ao voltar online, o alerta vira Info e some em 1 min.
          </p>
        </div>
        <div className="d-flex gap-2">
          {user?.isStaff && (
            <button
              type="button"
              className="btn btn-sm btn-outline-secondary"
              title="Configurar critérios de alerta"
              onClick={abrirModalConfig}
            >
              <i className="bi bi-gear"></i> Configuração
            </button>
          )}
          <button
            type="button"
            className="btn btn-outline-primary btn-sm"
            onClick={handleAtualizar}
            disabled={loading || atualizando}
          >
            {atualizando ? (
              <span className="spinner-border spinner-border-sm me-1"></span>
            ) : (
              <i className="bi bi-arrow-clockwise me-1"></i>
            )}
            Atualizar
          </button>
        </div>
      </div>

      {/* Container igual ao HTML */}
      <div className="card shadow-sm border">
        <div className="card-body">
          <h5 className="text-secondary fw-semibold mb-3">
            <i className="bi bi-list-ul me-2"></i> Alertas ativos (não resolvidos)
          </h5>
          <div className="table-responsive" style={{ maxHeight: '65vh', overflowY: 'auto' }}>
            <table className="table table-hover align-middle mb-0">
              <thead className="table-light">
                <tr>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Data/Hora</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Equipamento</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Tipo</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Severidade</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Mensagem</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Valor</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Duração</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} className="text-center py-4 text-muted">
                      <div className="spinner-border spinner-border-sm text-primary"></div> Carregando...
                    </td>
                  </tr>
                ) : !alertas.length ? (
                  <tr>
                    <td colSpan={7} className="text-center text-muted py-4">
                      <i className="bi bi-inbox"></i> Nenhum alerta registrado ainda.
                    </td>
                  </tr>
                ) : (
                  alertas.map((a, i) => {
                    const dt = a.criado_em ? new Date(a.criado_em).toLocaleString('pt-BR') : '-';
                    const eq = a.equipamento_nome
                      ? a.equipamento_nome + (a.equipamento_ip ? ' (' + a.equipamento_ip + ')' : '')
                      : '-';
                    const tipo = TIPO_LABELS[a.tipo_metrica] || (a.tipo_metrica || '-').replace(/_/g, ' ');
                    const sev = a.severidade || 'laranja';
                    const badgeClass =
                      sev === 'vermelho' ? 'bg-danger' : sev === 'info' ? 'bg-info' : 'bg-warning text-dark';
                    const severidadeLabel = sev === 'vermelho' ? 'Crítico' : sev === 'info' ? 'Info' : 'Atenção';
                    const valor =
                      a.valor_atual != null
                        ? Number(a.valor_atual) === a.valor_atual
                          ? a.valor_atual.toFixed(1)
                          : a.valor_atual
                        : '-';
                    const duracao = duracaoAlerta(a.criado_em);
                    const blinkKey = a.id || `${a.tipo_metrica}-${a.equipamento_id}-${a.criado_em}`;
                    const blinkTipo = blinkMap[blinkKey];
                    return (
                      <tr
                        key={a.id || i}
                        className={blinkTipo === 'offline' ? 'alerta-blink-offline' : blinkTipo === 'online' ? 'alerta-blink-online' : ''}
                      >
                        <td className="text-nowrap">{dt}</td>
                        <td>{eq === '-' ? <em>{eq}</em> : eq}</td>
                        <td className="text-capitalize">{tipo}</td>
                        <td>
                          <span className={`badge ${badgeClass}`}>{severidadeLabel}</span>
                        </td>
                        <td>{a.mensagem || '-'}</td>
                        <td>{valor}</td>
                        <td className="text-nowrap text-muted small">{duracao}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          <p className="text-muted small mb-0 mt-2">
            Somente erros em andamento (atenção/crítico) e mensagens Info dos últimos 1 min. Histórico completo em Relatórios.
          </p>
        </div>
      </div>

      {/* Modal Critérios de alerta */}
      {modalConfigAberto && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }} tabIndex={-1}>
          <div className="modal-dialog modal-lg">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title"><i className="bi bi-gear me-2"></i> Critérios de alerta</h5>
                <button type="button" className="btn-close" onClick={() => setModalConfigAberto(false)} aria-label="Fechar" />
              </div>
              <div className="modal-body">
                <p className="text-muted small mb-3">
                  Defina os limites para alerta laranja (atenção) e vermelho (crítico). Acima do limite laranja = alerta de atenção; acima do vermelho = crítico. Valores mínimo/máximo são opcionais.
                </p>
                {criteriosLoading ? (
                  <div className="text-center py-3 text-muted">
                    <div className="spinner-border spinner-border-sm"></div> Carregando critérios...
                  </div>
                ) : (
                  <div className="d-flex flex-column gap-3">
                    {criterios.map((c, index) => (
                      <div key={c.tipo_metrica} className="border-bottom pb-3">
                        <label className="form-label fw-bold">{CRITERIO_LABELS[c.tipo_metrica] || c.tipo_metrica}</label>
                        {c.tipo_metrica === 'olt_temperatura_pon' && (
                          <p className="text-muted small mb-1">Alerta quando temperatura do GBIC da PON estiver acima do limite (°C).</p>
                        )}
                        {c.tipo_metrica === 'olt_tx_power' && (
                          <p className="text-muted small mb-1">Alerta quando potência TX estiver abaixo do limite (dBm). Ex: -27 = alertar se &lt; -27 dBm.</p>
                        )}
                        {c.tipo_metrica === 'olt_pon_offline' && (
                          <p className="text-muted small mb-1">Alerta quando uma porta PON que estava UP passar para DOWN.</p>
                        )}
                        {['offline', 'olt_pon_offline'].includes(c.tipo_metrica) ? (
                          <div className="form-check">
                            <input
                              type="checkbox"
                              className="form-check-input"
                              checked={c.ativo !== false}
                              onChange={e => setCriterioCampo(index, 'ativo', e.target.checked)}
                            />
                            <label className="form-check-label">Ativo</label>
                          </div>
                        ) : (
                          <div className="row g-2">
                            <div className="col-md-3">
                              <label className="form-label small">
                                {c.tipo_metrica === 'olt_tx_power' ? 'Limite laranja (≤ dBm)' : 'Limite laranja (≥)'}
                              </label>
                              <input
                                type="number"
                                className="form-control form-control-sm"
                                step="any"
                                value={c.limite_laranja ?? ''}
                                onChange={e => setCriterioCampo(index, 'limite_laranja', e.target.value)}
                                placeholder={c.tipo_metrica === 'olt_tx_power' ? '-27' : '-'}
                              />
                            </div>
                            <div className="col-md-3">
                              <label className="form-label small">
                                {c.tipo_metrica === 'olt_tx_power' ? 'Limite vermelho (≤ dBm)' : 'Limite vermelho (≥)'}
                              </label>
                              <input
                                type="number"
                                className="form-control form-control-sm"
                                step="any"
                                value={c.limite_vermelho ?? ''}
                                onChange={e => setCriterioCampo(index, 'limite_vermelho', e.target.value)}
                                placeholder={c.tipo_metrica === 'olt_tx_power' ? '-30' : '-'}
                              />
                            </div>
                            <div className="col-md-2">
                              <label className="form-label small">Mínimo</label>
                              <input
                                type="number"
                                className="form-control form-control-sm"
                                step="any"
                                value={c.valor_minimo ?? ''}
                                onChange={e => setCriterioCampo(index, 'valor_minimo', e.target.value)}
                                placeholder="-"
                              />
                            </div>
                            <div className="col-md-2">
                              <label className="form-label small">Máximo</label>
                              <input
                                type="number"
                                className="form-control form-control-sm"
                                step="any"
                                value={c.valor_maximo ?? ''}
                                onChange={e => setCriterioCampo(index, 'valor_maximo', e.target.value)}
                                placeholder="-"
                              />
                            </div>
                            <div className="col-md-2">
                              <label className="form-label small">Ativo</label>
                              <div className="form-check mt-2">
                                <input
                                  type="checkbox"
                                  className="form-check-input"
                                  checked={c.ativo !== false}
                                  onChange={e => setCriterioCampo(index, 'ativo', e.target.checked)}
                                />
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setModalConfigAberto(false)}>
                  Fechar
                </button>
                <button type="button" className="btn btn-primary" onClick={salvarCriterios} disabled={criteriosSaving || criteriosLoading}>
                  {criteriosSaving ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-check-lg me-1" />}
                  Salvar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast laranja */}
      {toast.visible && (
        <div
          className="position-fixed top-0 end-0 p-3"
          style={{ zIndex: 9999, animation: 'fadeIn 0.25s ease' }}
        >
          <div className="toast show border-0 shadow" role="alert">
            <div className="toast-header bg-warning text-dark border-0">
              <span className="me-auto">{toast.message}</span>
            </div>
          </div>
        </div>
      )}
      <style>{`
        .page-alertas {
          font-size: 0.8rem;
        }
        .page-alertas * {
          font-size: inherit;
        }
        .page-alertas .page-header h1,
        .page-alertas .page-header h4 {
          font-size: 0.92rem;
        }
        .page-alertas .page-header .subtitle {
          font-size: 0.9rem;
        }
        @keyframes blinkOffline {
          0%, 100% { background-color: transparent; }
          50% { background-color: rgba(220, 53, 69, 0.22); }
        }
        @keyframes blinkOnline {
          0%, 100% { background-color: transparent; }
          50% { background-color: rgba(25, 135, 84, 0.22); }
        }
        .alerta-blink-offline > td {
          animation: blinkOffline 0.8s ease-in-out 6;
        }
        .alerta-blink-online > td {
          animation: blinkOnline 0.8s ease-in-out 6;
        }
      `}</style>
    </div>
  );
}
