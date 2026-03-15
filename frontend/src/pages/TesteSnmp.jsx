import React, { useState } from 'react';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';

const OIDS_PRINCIPAIS = [
  { oid: '1.3.6.1.2.1.1.3.0', nome: 'Uptime' },
  { oid: '1.3.6.1.2.1.25.3.3.1.2.1', nome: 'CPU' },
  { oid: '1.3.6.1.4.1.14988.1.1.3.10.0', nome: 'Temperatura' },
  { oid: '1.3.6.1.2.1.25.2.3.1.5.65536', nome: 'Mem Total' },
  { oid: '1.3.6.1.2.1.25.2.3.1.6.65536', nome: 'Mem Usada' },
  { oid: '1.3.6.1.2.1.1.1.0', nome: 'SysDescr' },
  { oid: '1.3.6.1.2.1.1.5.0', nome: 'SysName' },
  { oid: '1.3.6.1.2.1.1.4.0', nome: 'SysContact' },
  { oid: '1.3.6.1.2.1.1.6.0', nome: 'SysLocation' },
  { oid: '1.3.6.1.2.1.1.2.0', nome: 'SysObjectID' },
  { oid: '1.3.6.1.2.1.2.1.0', nome: 'IfNumber' },
  { oid: '1.3.6.1.2.1.1.7.0', nome: 'SysServices' },
];

export default function TesteSnmp() {
  const [abaAtiva, setAbaAtiva] = useState('snmp');

  // SNMP
  const [ip, setIp] = useState('');
  const [oid, setOid] = useState('');
  const [comunidade, setComunidade] = useState('VERIFICA');
  const [timeout, setTimeoutVal] = useState(3);
  const [resultadoSnmp, setResultadoSnmp] = useState(null);
  const [resultadoTodos, setResultadoTodos] = useState(null);
  const [loadingSnmp, setLoadingSnmp] = useState(false);
  const [loadingTodos, setLoadingTodos] = useState(false);

  // Telnet OLT
  const [telnetHost, setTelnetHost] = useState('');
  const [telnetUser, setTelnetUser] = useState('');
  const [telnetPass, setTelnetPass] = useState('');
  const [telnetPort, setTelnetPort] = useState(23);
  const [telnetTimeout, setTelnetTimeout] = useState(15);
  const [telnetEnablePass, setTelnetEnablePass] = useState('');
  const [telnetApenasConectar, setTelnetApenasConectar] = useState(false);
  const [resultadoTelnet, setResultadoTelnet] = useState(null);
  const [loadingTelnet, setLoadingTelnet] = useState(false);

  // SNMP Walk
  const [walkIp, setWalkIp] = useState('');
  const [walkOid, setWalkOid] = useState('1.3.6.1.2.1.2.2.1');
  const [walkCommunity, setWalkCommunity] = useState('VERIFICA');
  const [walkTimeout, setWalkTimeout] = useState(5);
  const [resultadoWalk, setResultadoWalk] = useState(null);
  const [loadingWalk, setLoadingWalk] = useState(false);

  const testarOid = async () => {
    if (!ip || !oid) return;
    setLoadingSnmp(true);
    setResultadoSnmp(null);
    setResultadoTodos(null);
    try {
      const data = await fetchAPI(api.telemetriaTestarOid(), {
        method: 'POST',
        body: JSON.stringify({ ip, oid, community: comunidade || 'VERIFICA', timeout: timeout || 3 }),
      });
      setResultadoSnmp(data);
    } catch (e) {
      setResultadoSnmp({ erro: e.message, error: e.message });
    } finally {
      setLoadingSnmp(false);
    }
  };

  const testarTodosOids = async () => {
    if (!ip) return;
    setLoadingTodos(true);
    setResultadoSnmp(null);
    setResultadoTodos({ loading: true, resultados: [], ip, tempoTotal: 0 });
    const com = comunidade || 'VERIFICA';
    const to = timeout || 3;
    const inicio = Date.now();
    const promessas = OIDS_PRINCIPAIS.map((item) =>
      fetchAPI(api.telemetriaTestarOid(), {
        method: 'POST',
        body: JSON.stringify({ ip, oid: item.oid, community: com, timeout: to }),
      }).then((d) => ({ ...item, ...d })).catch((e) => ({ ...item, erro: e.message, sucesso: false }))
    );
    const resultados = await Promise.all(promessas);
    const tempoTotal = Date.now() - inicio;
    setResultadoTodos({ loading: false, resultados, ip, tempoTotal });
    setLoadingTodos(false);
  };

  const testarTelnet = async () => {
    if (!telnetHost || !telnetUser || !telnetPass) return;
    setLoadingTelnet(true);
    setResultadoTelnet(null);
    try {
      const data = await fetchAPI(api.telemetriaTestarOlt(), {
        method: 'POST',
        body: JSON.stringify({
          host: telnetHost,
          username: telnetUser,
          password: telnetPass,
          port: telnetPort,
          timeout: telnetTimeout,
          enable_password: telnetEnablePass || undefined,
          apenas_conectar: telnetApenasConectar,
        }),
      });
      setResultadoTelnet(data);
    } catch (e) {
      setResultadoTelnet({ error: e.message, conexao_ok: false });
    } finally {
      setLoadingTelnet(false);
    }
  };

  const testarWalk = async () => {
    if (!walkIp || !walkOid) return;
    setLoadingWalk(true);
    setResultadoWalk(null);
    try {
      const data = await fetchAPI(api.telemetriaTestarWalk(), {
        method: 'POST',
        body: JSON.stringify({
          ip: walkIp,
          oid_base: walkOid,
          community: walkCommunity || 'VERIFICA',
          timeout: walkTimeout || 5,
        }),
      });
      setResultadoWalk(data);
    } catch (e) {
      setResultadoWalk({ erro: e.message, error: e.message, linhas: [] });
    } finally {
      setLoadingWalk(false);
    }
  };

  const testarOidRapido = (o) => {
    testarOid(o);
  };

  return (
    <div className="page-teste-snmp">
      <div className="page-header py-2">
        <div>
          <h4 className="mb-0 fw-bold"><i className="bi bi-cpu me-2"></i> Teste SNMP / Telnet</h4>
          <p className="subtitle mb-0 small text-muted">Testar consultas OID SNMP, SNMP Walk e conexão Telnet (OLT)</p>
        </div>
      </div>

      <ul className="nav nav-tabs mb-3">
        <li className="nav-item">
          <button className={`nav-link ${abaAtiva === 'snmp' ? 'active' : ''}`} onClick={() => setAbaAtiva('snmp')}>
            <i className="bi bi-hdd-network me-1"></i> SNMP
          </button>
        </li>
        <li className="nav-item">
          <button className={`nav-link ${abaAtiva === 'telnet' ? 'active' : ''}`} onClick={() => setAbaAtiva('telnet')}>
            <i className="bi bi-terminal me-1"></i> Telnet (OLT)
          </button>
        </li>
        <li className="nav-item">
          <button className={`nav-link ${abaAtiva === 'walk' ? 'active' : ''}`} onClick={() => setAbaAtiva('walk')}>
            <i className="bi bi-diagram-3 me-1"></i> SNMP Walk
          </button>
        </li>
      </ul>

      {/* Aba SNMP */}
      {abaAtiva === 'snmp' && (
        <div className="card mb-4">
          <div className="card-body">
            <div className="row mb-3">
              <div className="col-md-4">
                <label className="form-label">IP do Equipamento *</label>
                <input type="text" className="form-control" value={ip} onChange={e => setIp(e.target.value)} placeholder="192.168.1.1" />
              </div>
              <div className="col-md-3">
                <label className="form-label">Community</label>
                <input type="text" className="form-control" value={comunidade} onChange={e => setComunidade(e.target.value)} placeholder="VERIFICA" />
              </div>
              <div className="col-md-2">
                <label className="form-label">Timeout (s)</label>
                <input type="number" className="form-control" value={timeout} onChange={e => setTimeoutVal(+e.target.value || 3)} min={1} max={10} step={0.5} />
              </div>
            </div>

            <div className="mb-3">
              <label className="form-label">OIDs Rápidos</label>
              <div className="d-flex flex-wrap gap-2 mb-2">
                {OIDS_PRINCIPAIS.map(item => (
                  <button key={item.oid} type="button" className="btn btn-sm btn-outline-primary" onClick={() => testarOidRapido(item.oid)}>
                    <i className="bi bi-dot me-1"></i>{item.nome}
                  </button>
                ))}
              </div>
              <button type="button" className="btn btn-success btn-sm" onClick={testarTodosOids} disabled={loadingTodos || !ip}>
                {loadingTodos ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-list-check me-1" />}
                Testar Todos os OIDs
              </button>
            </div>

            <div className="mb-3">
              <label className="form-label">OID Customizado</label>
              <div className="input-group">
                <input type="text" className="form-control" value={oid} onChange={e => setOid(e.target.value)} placeholder="1.3.6.1.2.1.1.3.0" />
                <button className="btn btn-primary" onClick={testarOid} disabled={loadingSnmp || !ip || !oid}>
                  {loadingSnmp ? <span className="spinner-border spinner-border-sm" /> : <><i className="bi bi-search me-1"></i> Testar</>}
                </button>
              </div>
              <small className="text-muted">Digite o OID no formato numérico (ex: 1.3.6.1.2.1.1.3.0)</small>
            </div>

            {resultadoSnmp && !resultadoTodos?.loading && (
              <div className="card bg-light">
                <div className="card-body">
                  <h6><i className="bi bi-list-check me-1"></i> Resultado</h6>
                  <div className="row mb-2">
                    <div className="col-2"><strong>IP:</strong></div>
                    <div className="col-10"><code>{resultadoSnmp.ip || ip}</code></div>
                  </div>
                  <div className="row mb-2">
                    <div className="col-2"><strong>OID:</strong></div>
                    <div className="col-10"><code>{resultadoSnmp.oid || oid}</code></div>
                  </div>
                  <div className="row mb-2">
                    <div className="col-2"><strong>OID Resposta:</strong></div>
                    <div className="col-10"><code>{resultadoSnmp.oid_resposta || '-'}</code></div>
                  </div>
                  <div className="row mb-2">
                    <div className="col-2"><strong>Valor:</strong></div>
                    <div className="col-10">
                      <code className={resultadoSnmp.erro || resultadoSnmp.error ? 'text-danger' : 'text-success fw-bold'}>
                        {(resultadoSnmp.erro || resultadoSnmp.error) ? (resultadoSnmp.erro || resultadoSnmp.error) : (resultadoSnmp.valor ?? '-')}
                      </code>
                    </div>
                  </div>
                  <div className="row mb-2">
                    <div className="col-2"><strong>Tipo:</strong></div>
                    <div className="col-10"><span className={`badge ${resultadoSnmp.erro || resultadoSnmp.error ? 'bg-secondary' : 'bg-success'}`}>{resultadoSnmp.tipo || '-'}</span></div>
                  </div>
                  {resultadoSnmp.tempo_execucao != null && (
                    <div className="row mb-2">
                      <div className="col-2"><strong>Tempo:</strong></div>
                      <div className="col-10">{(resultadoSnmp.tempo_execucao * 1000).toFixed(1)} ms</div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {resultadoTodos && !resultadoTodos.loading && resultadoTodos.resultados?.length > 0 && (
              <div className="card bg-light mt-3">
                <div className="card-body">
                  <h6><i className="bi bi-list-check me-1"></i> Resultados - Todos os OIDs</h6>
                  <p className="mb-2"><strong>IP:</strong> <code>{resultadoTodos.ip}</code> <span className="ms-3"><strong>Tempo Total:</strong> {resultadoTodos.tempoTotal} ms</span></p>
                  <div className="table-responsive" style={{ maxHeight: 400, overflowY: 'auto' }}>
                    <table className="table table-sm table-striped mb-0">
                      <thead className="table-light sticky-top">
                        <tr>
                          <th style={{ width: '30%' }}>OID</th>
                          <th style={{ width: '20%' }}>Nome</th>
                          <th style={{ width: '30%' }}>Valor</th>
                          <th style={{ width: '10%' }}>Tipo</th>
                          <th style={{ width: '10%' }}>Tempo</th>
                        </tr>
                      </thead>
                      <tbody>
                        {resultadoTodos.resultados.map((item, idx) => (
                          <tr key={idx} className={(item.erro || item.error) ? 'table-secondary' : ''}>
                            <td><code>{item.oid}</code></td>
                            <td><strong>{item.nome}</strong></td>
                            <td>{(item.erro || item.error) ? <span className="text-danger">{item.erro || item.error}</span> : (item.valor ?? '-')}</td>
                            <td>{item.tipo ? <span className="badge bg-success">{item.tipo}</span> : '-'}</td>
                            <td>{item.tempo_execucao ? `${(item.tempo_execucao * 1000).toFixed(1)} ms` : '-'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Aba Telnet OLT - Transceiver Óptico por Porta PON */}
      {abaAtiva === 'telnet' && (
        <div className="card mb-4">
          <div className="card-header bg-primary text-white">
            <h5 className="mb-0"><i className="bi bi-terminal me-2"></i>Teste Telnet OLT – Transceiver Óptico por Porta PON</h5>
            <small>Login → Enable → configure terminal → show pon optical transceiver all + show interface gpon 0/X</small>
          </div>
          <div className="card-body">
            <p className="text-muted small mb-3">Informe usuário e senha para conectar na OLT. O sistema executa &quot;show pon optical transceiver all&quot; e &quot;show interface gpon 0/X&quot;, extraindo temperatura, tensão, TxBias, TxPower e estado da interface (Up/Down) de cada porta PON.</p>
            <div className="row g-3 mb-3">
              <div className="col-md-4">
                <label className="form-label">Host (IP) da OLT *</label>
                <input type="text" className="form-control" value={telnetHost} onChange={e => setTelnetHost(e.target.value)} placeholder="192.168.1.1" />
              </div>
              <div className="col-md-4">
                <label className="form-label">Usuário (login) *</label>
                <input type="text" className="form-control" value={telnetUser} onChange={e => setTelnetUser(e.target.value)} placeholder="admin" />
              </div>
              <div className="col-md-4">
                <label className="form-label">Senha (login) *</label>
                <input type="password" className="form-control" value={telnetPass} onChange={e => setTelnetPass(e.target.value)} placeholder="Senha de login" />
              </div>
              <div className="col-md-4">
                <label className="form-label">Senha Enable (modo admin)</label>
                <input type="password" className="form-control" value={telnetEnablePass} onChange={e => setTelnetEnablePass(e.target.value)} placeholder="Se diferente da senha de login" />
                <small className="text-muted">Necessária para entrar no modo privilegiado.</small>
              </div>
              <div className="col-md-2">
                <label className="form-label">Porta Telnet</label>
                <input type="number" className="form-control" value={telnetPort} onChange={e => setTelnetPort(+e.target.value || 23)} />
              </div>
              <div className="col-md-2">
                <label className="form-label">Timeout (s)</label>
                <input type="number" className="form-control" value={telnetTimeout} onChange={e => setTelnetTimeout(+e.target.value || 15)} />
              </div>
              <div className="col-12">
                <div className="form-check">
                  <input type="checkbox" className="form-check-input" id="apenasConectar" checked={telnetApenasConectar} onChange={e => setTelnetApenasConectar(e.target.checked)} />
                  <label className="form-check-label" htmlFor="apenasConectar">Apenas testar conexão (sem executar comando)</label>
                </div>
              </div>
            </div>
            <button className="btn btn-primary" onClick={testarTelnet} disabled={loadingTelnet || !telnetHost || !telnetUser || !telnetPass}>
              {loadingTelnet ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-thermometer-half me-1" />}
              Buscar dados do transceiver
            </button>

            {resultadoTelnet && (
              <div className="mt-4">
                <div className="card bg-light">
                  <div className="card-body">
                    <h6><i className="bi bi-list-check me-1"></i> Resultado</h6>
                    {resultadoTelnet.error && <div className="alert alert-danger mb-2">{resultadoTelnet.error}</div>}
                    <div className="row mb-2">
                      <div className="col-3"><strong>Conexão:</strong></div>
                      <div className="col-9"><span className={`badge ${resultadoTelnet.conexao_ok ? 'bg-success' : 'bg-danger'}`}>{resultadoTelnet.conexao_ok ? 'OK' : 'Falhou'}</span></div>
                    </div>

                    {resultadoTelnet.transceiver_por_porta && resultadoTelnet.transceiver_por_porta.length > 0 && (
                      <div className="mt-3">
                        <h6><i className="bi bi-thermometer-half me-1"></i>Transceiver Óptico por Porta PON</h6>
                        <div className="table-responsive" style={{ maxHeight: 300, overflowY: 'auto' }}>
                          <table className="table table-sm table-striped mb-0">
                            <thead className="table-light sticky-top">
                              <tr>
                                <th>PON</th>
                                <th>Interface</th>
                                <th>Temperatura (°C)</th>
                                <th>Voltage (V)</th>
                                <th>TxBias (mA)</th>
                                <th>TxPower (dBm)</th>
                              </tr>
                            </thead>
                            <tbody>
                              {resultadoTelnet.transceiver_por_porta.map((t, idx) => {
                                const state = t.interface_state || '-';
                                const isUp = state === 'Up';
                                const isDown = state === 'Down';
                                return (
                                  <tr key={idx}>
                                    <td><strong>{t.pon}</strong></td>
                                    <td>
                                      <span className={`badge ${isUp ? 'bg-success' : isDown ? 'bg-danger' : 'bg-secondary'}`}>
                                        {state}
                                      </span>
                                    </td>
                                    <td>{t.temperatura != null ? t.temperatura : '-'}</td>
                                    <td>{t.voltage != null ? t.voltage : '-'}</td>
                                    <td>{t.tx_bias != null ? t.tx_bias : '-'}</td>
                                    <td>{t.tx_power != null ? t.tx_power : '-'}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    {resultadoTelnet.saida_raw && (
                      <div className="mt-3">
                        <h6>Saída do terminal</h6>
                        <pre className="bg-dark text-light p-3 rounded small mb-0" style={{ maxHeight: 350, overflow: 'auto', fontSize: '0.75rem' }}>{resultadoTelnet.saida_raw}</pre>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Aba SNMP Walk */}
      {abaAtiva === 'walk' && (
        <div className="card mb-4">
          <div className="card-body">
            <div className="row g-3 mb-3">
              <div className="col-md-4">
                <label className="form-label">IP *</label>
                <input type="text" className="form-control" value={walkIp} onChange={e => setWalkIp(e.target.value)} placeholder="192.168.1.1" />
              </div>
              <div className="col-md-4">
                <label className="form-label">OID Base *</label>
                <input type="text" className="form-control" value={walkOid} onChange={e => setWalkOid(e.target.value)} placeholder="1.3.6.1.2.1.2.2.1" />
              </div>
              <div className="col-md-2">
                <label className="form-label">Community</label>
                <input type="text" className="form-control" value={walkCommunity} onChange={e => setWalkCommunity(e.target.value)} />
              </div>
              <div className="col-md-2">
                <label className="form-label">Timeout (s)</label>
                <input type="number" className="form-control" value={walkTimeout} onChange={e => setWalkTimeout(+e.target.value || 5)} />
              </div>
            </div>
            <button className="btn btn-primary" onClick={testarWalk} disabled={loadingWalk || !walkIp || !walkOid}>
              {loadingWalk ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-diagram-3 me-1" />}
              Executar SNMP Walk
            </button>

            {resultadoWalk && (
              <div className="card bg-light mt-3">
                <div className="card-body">
                  <h6><i className="bi bi-list-check me-1"></i> Resultado</h6>
                  {resultadoWalk.erro && <div className="alert alert-danger mb-2">{resultadoWalk.erro}</div>}
                  <p><strong>IP:</strong> <code>{resultadoWalk.ip || walkIp}</code> | <strong>OID:</strong> <code>{resultadoWalk.oid || walkOid}</code> | <strong>Total:</strong> {resultadoWalk.linhas?.length ?? 0} itens</p>
                  {resultadoWalk.linhas?.length > 0 && (
                    <div className="table-responsive" style={{ maxHeight: 400, overflowY: 'auto' }}>
                      <table className="table table-sm table-striped mb-0">
                        <thead className="table-light sticky-top">
                          <tr>
                            <th style={{ width: '50%' }}>OID</th>
                            <th style={{ width: '50%' }}>Valor</th>
                          </tr>
                        </thead>
                        <tbody>
                          {resultadoWalk.linhas.slice(0, 500).map((linha, idx) => (
                            <tr key={idx}>
                              <td><code className="small">{linha.oid}</code></td>
                              <td>{linha.value}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {resultadoWalk.linhas.length > 500 && <p className="small text-muted mt-2">Exibindo 500 de {resultadoWalk.linhas.length} resultados</p>}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      <style>{`
        .page-teste-snmp {
          font-size: 0.8rem;
        }
        .page-teste-snmp * {
          font-size: inherit;
        }
        .page-teste-snmp .page-header h1,
        .page-teste-snmp .page-header h4 {
          font-size: 0.92rem;
        }
        .page-teste-snmp .page-header .subtitle {
          font-size: 0.9rem;
        }
      `}</style>
    </div>
  );
}
