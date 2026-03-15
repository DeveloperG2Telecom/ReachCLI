import React, { useState } from 'react';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';

export default function HttpHttps() {
  const [ipsText, setIpsText] = useState('192.168.1.1');
  const [portasText, setPortasText] = useState('2265, 8080, 8888, 8443, 443, 80, 8530');
  const [timeout, setTimeoutVal] = useState(3);
  const [verificarSsl, setVerificarSsl] = useState(false);
  const [executando, setExecutando] = useState(false);
  const [resultados, setResultados] = useState([]);
  const [ordemColuna, setOrdemColuna] = useState(null);
  const [ordemReversa, setOrdemReversa] = useState(false);

  const processarIPs = () => {
    return ipsText
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l)
      .filter(l => /^(\d{1,3}\.){3}\d{1,3}$/.test(l));
  };

  const processarPortas = () => {
    const partes = portasText.split(',').map(p => p.trim()).filter(Boolean);
    const portas = partes
      .map(p => parseInt(p, 10))
      .filter(p => !Number.isNaN(p) && p > 0 && p <= 65535);
    return portas.length ? portas : [2265, 8080, 8888, 8443, 443, 80, 8530];
  };

  const executarTestes = async () => {
    if (executando) return;

    const ips = processarIPs();
    if (!ips.length) {
      alert('Por favor, insira pelo menos um IP válido (um por linha).');
      return;
    }

    const portas = processarPortas();
    if (!portas.length) {
      alert('Por favor, insira pelo menos uma porta válida.');
      return;
    }

    const timeoutSeg = Number(timeout) || 3;

    setExecutando(true);
    setResultados([]);

    try {
      const data = await fetchAPI(api.testarHttpHttps(), {
        method: 'POST',
        body: JSON.stringify({
          ips,
          portas,
          timeout: timeoutSeg,
          verificar_ssl: verificarSsl,
        }),
      });

      if (Array.isArray(data)) {
        const flat = [];
        data.forEach(rip => {
          (rip.portas || []).forEach(p => {
            flat.push({
              ip: rip.ip,
              porta: p.porta,
              http: p.http,
              https: p.https,
            });
          });
        });
        setResultados(flat);
      } else {
        setResultados([]);
      }
    } catch (e) {
      alert(`Erro ao testar HTTP/HTTPS: ${e.message || e}`);
      setResultados([]);
    } finally {
      setExecutando(false);
    }
  };

  const limparResultados = () => {
    setResultados([]);
  };

  const ordenarResultados = (coluna) => {
    if (ordemColuna === coluna) {
      setOrdemReversa(v => !v);
    } else {
      setOrdemColuna(coluna);
      setOrdemReversa(false);
    }
  };

  const copiarIpsOk = () => {
    const ipsOk = [];
    resultados.forEach(r => {
      const httpOk = r.http && String(r.http).includes('OK');
      const httpsOk = r.https && String(r.https).includes('OK');
      if ((httpOk || httpsOk) && !ipsOk.includes(r.ip)) {
        ipsOk.push(r.ip);
      }
    });
    navigator.clipboard.writeText(ipsOk.join('\n'));
    alert(`${ipsOk.length} IP(s) com conexão copiado(s)!`);
  };

  const copiarIpsErro = () => {
    const todosIps = Array.from(new Set(resultados.map(r => r.ip)));
    const ipsComConexao = new Set();
    resultados.forEach(r => {
      const httpOk = r.http && String(r.http).includes('OK');
      const httpsOk = r.https && String(r.https).includes('OK');
      if (httpOk || httpsOk) {
        ipsComConexao.add(r.ip);
      }
    });
    const ipsSemConexao = todosIps.filter(ip => !ipsComConexao.has(ip));
    navigator.clipboard.writeText(ipsSemConexao.join('\n'));
    alert(`${ipsSemConexao.length} IP(s) sem conexão copiado(s)!`);
  };

  const exportarCSV = () => {
    const resultadosOk = resultados.filter(r => {
      const httpOk = r.http && String(r.http).includes('OK');
      const httpsOk = r.https && String(r.https).includes('OK');
      return httpOk || httpsOk;
    });

    if (!resultadosOk.length) {
      alert('Nenhum resultado positivo para exportar');
      return;
    }

    let csv = 'IP,Porta,HTTP,HTTPS\n';
    resultadosOk.forEach(r => {
      csv += `"${r.ip}",${r.porta},"${r.http || '-'}","${r.https || '-'}"\n`;
    });

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `resultados_http_https_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
  };

  // Preparar dados para renderização (filtro + ordenação + estatísticas)
  const resultadosFiltrados = resultados.filter(r => {
    const httpOk = r.http && String(r.http).includes('OK');
    const httpsOk = r.https && String(r.https).includes('OK');
    return httpOk || httpsOk;
  });

  let resultadosOrdenados = [...resultadosFiltrados];
  if (ordemColuna) {
    resultadosOrdenados.sort((a, b) => {
      let valA = a[ordemColuna] ?? '';
      let valB = b[ordemColuna] ?? '';
      if (ordemColuna === 'ip') {
        const ipToNum = (ip) =>
          String(ip)
            .split('.')
            .reduce((acc, oct) => acc * 256 + parseInt(oct, 10), 0);
        valA = ipToNum(valA);
        valB = ipToNum(valB);
      } else if (typeof valA === 'string') {
        valA = valA.toLowerCase();
        valB = String(valB).toLowerCase();
      }
      if (valA < valB) return ordemReversa ? 1 : -1;
      if (valA > valB) return ordemReversa ? -1 : 1;
      return 0;
    });
  }

  const totalIps = new Set(resultados.map(r => r.ip)).size;
  const ipsComConexao = new Set(resultadosFiltrados.map(r => r.ip)).size;
  const ipsSemConexao = totalIps - ipsComConexao;

  return (
    <div className="page-http-https">
      <div className="page-header">
        <div>
          <h1><i className="bi bi-globe me-2"></i>HTTP/HTTPS</h1>
          <p className="subtitle mb-0">Teste de conectividade HTTP/HTTPS em IPs</p>
        </div>
      </div>

      {/* Configurações */}
      <div className="card mb-3">
        <div className="card-header">
          <h5 className="mb-0"><i className="bi bi-gear"></i> Configurações</h5>
        </div>
        <div className="card-body">
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label">Portas (separadas por vírgula)</label>
              <input
                type="text"
                className="form-control"
                value={portasText}
                onChange={e => setPortasText(e.target.value)}
              />
            </div>
            <div className="col-md-3">
              <label className="form-label">Timeout (segundos)</label>
              <input
                type="number"
                className="form-control"
                min={1}
                value={timeout}
                onChange={e => setTimeoutVal(e.target.value)}
              />
            </div>
            <div className="col-md-3 d-flex align-items-end">
              <div className="form-check">
                <input
                  className="form-check-input"
                  type="checkbox"
                  id="verificar_ssl"
                  checked={verificarSsl}
                  onChange={e => setVerificarSsl(e.target.checked)}
                />
                <label className="form-check-label" htmlFor="verificar_ssl">
                  Verificar SSL
                </label>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Lista de IPs */}
      <div className="card mb-3">
        <div className="card-header">
          <h5 className="mb-0"><i className="bi bi-list"></i> Lista de IPs</h5>
        </div>
        <div className="card-body">
          <textarea
            className="form-control"
            rows={8}
            placeholder="Digite os IPs, um por linha"
            value={ipsText}
            onChange={e => setIpsText(e.target.value)}
          />
          <div className="mt-3 d-flex gap-2">
            <button
              className="btn btn-primary"
              onClick={executarTestes}
              disabled={executando}
            >
              {executando ? (
                <>
                  <span className="spinner-border spinner-border-sm me-2" role="status" />
                  Executando...
                </>
              ) : (
                <>
                  <i className="bi bi-play-circle me-1" /> Executar Testes
                </>
              )}
            </button>
            <button
              className="btn btn-secondary"
              type="button"
              onClick={limparResultados}
              disabled={executando || !resultados.length}
            >
              <i className="bi bi-trash" /> Limpar
            </button>
          </div>
        </div>
      </div>

      {/* Barra de progresso simples enquanto executa */}
      {executando && (
        <div className="card mb-3">
          <div className="card-body">
            <div className="progress mb-2">
              <div
                className="progress-bar progress-bar-striped progress-bar-animated"
                role="progressbar"
                style={{ width: '100%' }}
              />
            </div>
            <small className="text-muted">
              Executando testes de HTTP/HTTPS. Isso pode levar alguns segundos...
            </small>
          </div>
        </div>
      )}

      {/* Resultados */}
      <div className="card">
        <div className="card-header d-flex justify-content-between align-items-center">
          <h5 className="mb-0">
            <i className="bi bi-table"></i> Resultados
          </h5>
          <div className="d-flex gap-2">
            <button
              className="btn btn-sm btn-success"
              type="button"
              onClick={copiarIpsOk}
              disabled={!resultados.length}
            >
              <i className="bi bi-check-circle" /> Copiar IPs OK
            </button>
            <button
              className="btn btn-sm btn-danger"
              type="button"
              onClick={copiarIpsErro}
              disabled={!resultados.length}
            >
              <i className="bi bi-x-circle" /> Copiar IPs Erro
            </button>
            <button
              className="btn btn-sm btn-primary"
              type="button"
              onClick={exportarCSV}
              disabled={!resultados.length}
            >
              <i className="bi bi-download" /> Exportar CSV
            </button>
          </div>
        </div>
        <div className="card-body">
          {/* Estatísticas */}
          {resultados.length > 0 && (
            <div className="mb-3">
              <div className="row">
                <div className="col-md-3">
                  <strong>Total:</strong> <span>{totalIps} IPs</span>
                </div>
                <div className="col-md-3">
                  <strong>OK:</strong>{' '}
                  <span className="text-success">
                    {ipsComConexao} com conexão
                  </span>
                </div>
                <div className="col-md-3">
                  <strong>Erro:</strong>{' '}
                  <span className="text-danger">
                    {ipsSemConexao} sem conexão
                  </span>
                </div>
              </div>
            </div>
          )}

          <div className="table-responsive">
            <table className="table table-striped table-hover mb-0">
              <thead>
                <tr>
                  <th
                    style={{ cursor: 'pointer' }}
                    onClick={() => ordenarResultados('ip')}
                  >
                    IP
                  </th>
                  <th>Porta</th>
                  <th>HTTP</th>
                  <th>HTTPS</th>
                </tr>
              </thead>
              <tbody>
                {resultados.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="text-center text-muted py-3">
                      Nenhum teste executado ainda
                    </td>
                  </tr>
                ) : resultadosOrdenados.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="text-center text-warning py-3">
                      <i className="bi bi-exclamation-triangle" /> Nenhuma porta
                      respondeu com sucesso em nenhum IP testado
                    </td>
                  </tr>
                ) : (
                  resultadosOrdenados.map((r, idx) => {
                    const httpOk = r.http && String(r.http).includes('OK');
                    const httpsOk = r.https && String(r.https).includes('OK');
                    return (
                      <tr key={`${r.ip}-${r.porta}-${idx}`}>
                        <td>{r.ip}</td>
                        <td>{r.porta}</td>
                        <td className={httpOk ? 'status-ok' : 'status-erro'}>
                          {r.http || '-'}
                        </td>
                        <td className={httpsOk ? 'status-ok' : 'status-erro'}>
                          {r.https || '-'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      <style>{`
        .page-http-https {
          font-size: 0.8rem;
        }
        .page-http-https * {
          font-size: inherit;
        }
        .page-http-https .page-header h1,
        .page-http-https .page-header h4 {
          font-size: 0.92rem;
        }
        .page-http-https .page-header .subtitle {
          font-size: 0.9rem;
        }
      `}</style>
    </div>
  );
}
