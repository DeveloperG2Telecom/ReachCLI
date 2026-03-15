import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';

const INTERVALO_CICLO_MS = 2500;

const STORAGE_KEY = (popId) => `reachcli-pop-ordem-${popId}`;

function loadOrdemFromStorage(popId) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY(popId));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function saveOrdemToStorage(popId, ordemMap) {
  try {
    localStorage.setItem(STORAGE_KEY(popId), JSON.stringify(ordemMap));
  } catch (_) {}
}

/** Ordena equipamentos: por ordem (1,2,2,3,3) e depois por nome para empates */
function ordenarEquipamentos(lista, ordemMap) {
  return [...lista].sort((a, b) => {
    const ordA = ordemMap[a.id] ?? 999;
    const ordB = ordemMap[b.id] ?? 999;
    if (ordA !== ordB) return ordA - ordB;
    return (a.nome || '').localeCompare(b.nome || '');
  });
}

export default function PopPingOrdem() {
  const { popId } = useParams();
  const navigate = useNavigate();
  const [pop, setPop] = useState(null);
  const [equipamentos, setEquipamentos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [ordemMap, setOrdemMap] = useState({});
  const [rodando, setRodando] = useState(false);
  const [resultados, setResultados] = useState([]);
  const pararRef = useRef(false);

  const carregar = useCallback(async () => {
    if (!popId) return;
    setLoading(true);
    try {
      const [popRes, eqRes] = await Promise.all([
        fetchAPI(api.pop(popId)),
        fetchAPI(api.equipamentosPorPop(popId)),
      ]);
      setPop(popRes);
      const lista = eqRes?.results || [];
      setEquipamentos(lista);
      const stored = loadOrdemFromStorage(popId);
      const merged = {};
      lista.forEach(eq => {
        merged[eq.id] = stored[eq.id] ?? merged[eq.id] ?? null;
      });
      setOrdemMap(merged);
    } catch (e) {
      setPop(null);
      setEquipamentos([]);
    } finally {
      setLoading(false);
    }
  }, [popId]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  useEffect(() => {
    return () => { pararRef.current = true; };
  }, []);

  const setOrdem = (eqId, valor) => {
    const num = valor === '' || valor === null ? null : Math.max(1, parseInt(valor, 10) || 1);
    setOrdemMap(prev => {
      const next = { ...prev, [eqId]: num };
      saveOrdemToStorage(popId, next);
      return next;
    });
  };

  const pararPing = useCallback(() => {
    pararRef.current = true;
    setRodando(false);
  }, []);

  const executarPing = useCallback(async () => {
    const ordenados = ordenarEquipamentos(equipamentos, ordemMap);
    const comIp = ordenados.filter(eq => (eq.ip || '').trim() && (eq.operacao || 'ATIVO') === 'ATIVO');
    if (!comIp.length) return;

    pararRef.current = false;
    setRodando(true);

    const estadoInicial = ordenados.map(eq => {
      if (!(eq.ip || '').trim()) return { id: eq.id, nome: eq.nome, ip: eq.ip, status: 'Sem IP', ordem: ordemMap[eq.id] ?? '—', latencia: null, historicoMs: [], _skip: true };
      if ((eq.operacao || 'ATIVO') !== 'ATIVO') return { id: eq.id, nome: eq.nome, ip: eq.ip, status: 'Inativo', ordem: ordemMap[eq.id] ?? '—', latencia: null, historicoMs: [], _skip: true };
      return { id: eq.id, nome: eq.nome, ip: eq.ip, categoria: eq.categoria, status: '—', ordem: ordemMap[eq.id] ?? '—', latencia: null, historicoMs: [], _skip: false };
    });
    setResultados(estadoInicial);

    const atualizarComRespostas = (resList) => {
      const porId = {};
      (resList || []).forEach(r => { porId[r.id] = r; });
      setResultados(prev => prev.map(r => {
        if (r._skip) return r;
        const novo = porId[r.id];
        if (!novo) return r;
        const prevList = [...(r.historicoMs || []), r.latencia].filter(v => v != null && typeof v === 'number');
        const historicoMs = prevList.slice(-2);
        return { ...r, status: novo.status, latencia: novo.latencia ?? null, historicoMs };
      }));
    };

    const loop = async () => {
      while (!pararRef.current) {
        try {
          const data = await fetchAPI(api.monitorarLote(), {
            method: 'POST',
            body: JSON.stringify({ equipamentos: comIp, rapido: true }),
            timeout: 8000,
          });
          if (pararRef.current) break;
          atualizarComRespostas(data?.resultados || data?.results || []);
        } catch (_) {
          if (!pararRef.current) {
            setResultados(prev => prev.map(r => r._skip ? r : { ...r, status: 'Falha', latencia: null }));
          }
        }
        if (pararRef.current) break;
        await new Promise(r => setTimeout(r, INTERVALO_CICLO_MS));
      }
    };
    loop();
  }, [equipamentos, ordemMap]);

  const ordenados = ordenarEquipamentos(equipamentos, ordemMap);

  if (loading) {
    return (
      <div className="d-flex justify-content-center align-items-center py-5">
        <div className="spinner-border text-primary" role="status"><span className="visually-hidden">Carregando...</span></div>
      </div>
    );
  }

  if (!pop) {
    return (
      <div className="p-4">
        <p className="text-muted">POP não encontrado.</p>
        <button type="button" className="btn btn-outline-secondary" onClick={() => navigate('/configuracoes')}>
          <i className="bi bi-arrow-left me-1" /> Voltar
        </button>
      </div>
    );
  }

  return (
    <div className="pop-ping-ordem-page">
      <div className="d-flex align-items-center justify-content-between mb-4">
        <div>
          <button type="button" className="btn btn-link btn-sm text-secondary text-decoration-none p-0 mb-1" onClick={() => navigate('/configuracoes', { state: { tab: 'pop' } })}>
            <i className="bi bi-arrow-left me-1" /> Voltar para Configurações
          </button>
          <h4 className="mb-0"><i className="bi bi-broadcast-pin me-2" /> Ping ordenado — {pop.nome}</h4>
          <p className="text-muted small mb-0">Defina a ordem do sinal para visualizar onde está funcionando e onde há problema.</p>
        </div>
      </div>

      <div className="row g-4">
        <div className="col-lg-5">
          <div className="card shadow-sm">
            <div className="card-header bg-light d-flex align-items-center justify-content-between">
              <h6 className="mb-0"><i className="bi bi-sort-numeric-down me-2" /> Ordem do sinal</h6>
              <small className="text-muted">Mesma posição = mesmo nível no sinal</small>
            </div>
            <div className="card-body p-0">
              {!equipamentos.length ? (
                <div className="p-4 text-muted text-center">Nenhum equipamento neste POP.</div>
              ) : (
                <div className="list-group list-group-flush">
                  {ordenados.map((eq) => (
                    <div key={eq.id} className="list-group-item d-flex align-items-center gap-3 py-2">
                      <div className="d-flex align-items-center gap-2" style={{ minWidth: 80 }}>
                        <label className="small text-muted mb-0">Pos.</label>
                        <input
                          type="number"
                          min={1}
                          className="form-control form-control-sm"
                          style={{ width: 56 }}
                          value={ordemMap[eq.id] ?? ''}
                          onChange={(e) => setOrdem(eq.id, e.target.value)}
                          placeholder="—"
                        />
                      </div>
                      <div className="flex-grow-1 small">
                        <strong>{eq.nome}</strong>
                        {eq.ip && <code className="ms-2">{eq.ip}</code>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="col-lg-7">
          <div className="card shadow-sm">
            <div className="card-header bg-light d-flex align-items-center justify-content-between">
              <h6 className="mb-0"><i className="bi bi-activity me-2" /> Resultado do ping</h6>
              <div className="d-flex align-items-center gap-2">
                {rodando && <span className="badge bg-success">Em execução</span>}
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  disabled={!rodando}
                  onClick={pararPing}
                >
                  <i className="bi bi-stop-fill me-1" /> Parar
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={rodando || !equipamentos.some(e => (e.ip || '').trim())}
                  onClick={executarPing}
                >
                  <i className="bi bi-play-fill me-1" /> Iniciar
                </button>
              </div>
            </div>
            <div className="card-body p-0">
              {resultados.length === 0 && !rodando && (
                <div className="p-4 text-muted text-center">
                  Defina a ordem e clique em &quot;Iniciar&quot; para ping contínuo. Clique em &quot;Parar&quot; ou troque de tela para encerrar.
                </div>
              )}
              {resultados.length > 0 && (
                <div className="ping-resultados-list">
                  {resultados.map((r, idx) => {
                    if (r.erro) {
                      return <div key="erro" className="p-3 border-bottom alert alert-danger mb-0">{r.erro}</div>;
                    }
                    const ok = r.status === 'Online';
                    const skip = r._skip;
                    const posicao = r.ordem ?? idx + 1;
                    const badgeClass = ok ? 'bg-success' : (r.status === 'Sem IP' || r.status === 'Inativo' ? 'bg-secondary' : 'bg-danger');
                    return (
                      <div
                        key={r.id}
                        className={`d-flex align-items-center gap-3 p-3 border-bottom ${!ok && !skip ? 'bg-danger bg-opacity-10' : ''}`}
                      >
                        <div className="d-flex align-items-center justify-content-center rounded-circle bg-dark bg-opacity-10 text-dark" style={{ width: 36, height: 36, minWidth: 36, fontSize: '0.85rem' }}>
                          {posicao}°
                        </div>
                        <div className="flex-grow-1">
                          <strong>{r.nome}</strong>
                          {r.ip && <code className="ms-2 small">{r.ip}</code>}
                        </div>
                        <div className="d-flex align-items-center gap-2">
                          <span className={`badge ${badgeClass}`}>{r.status}</span>
                          {ok && (
                            <span className="d-flex align-items-baseline gap-1">
                              <span className="fw-semibold">{r.latencia != null ? `${Number(r.latencia).toFixed(1)} ms` : '—'}</span>
                              {r.historicoMs?.length > 0 && (
                                <span className="text-muted" style={{ fontSize: '0.75em' }}>
                                  ({r.historicoMs.map(v => v != null ? `${Number(v).toFixed(1)}` : '—').join(', ')})
                                </span>
                              )}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
