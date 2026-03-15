import React, { useState } from 'react';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';

export default function Dns() {
  const [dominiosText, setDominiosText] = useState('google.com');
  const [resultados, setResultados] = useState([]);
  const [executando, setExecutando] = useState(false);
  const [toast, setToast] = useState({ visible: false, message: '' });

  const showToast = (message) => {
    setToast({ visible: true, message });
    setTimeout(() => {
      setToast(prev => ({ ...prev, visible: false }));
    }, 2500);
  };

  const validarDominio = (domain) => {
    const pattern = /^([a-zA-Z0-9]([a-zA-Z0-9\-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/;
    return pattern.test(domain);
  };

  const processarDominios = () => {
    const linhas = dominiosText.split(/\r?\n/);
    const dominios = [];
    for (let linha of linhas) {
      const l = linha.trim();
      if (l && validarDominio(l)) {
        dominios.push(l);
      }
    }
    return dominios;
  };

  const executarTestesDNS = async () => {
    if (executando) return;
    const dominios = processarDominios();
    if (!dominios.length) {
      alert('Por favor, insira pelo menos um domínio válido (um por linha).');
      return;
    }

    setExecutando(true);
    setResultados([]);

    try {
      const data = await fetchAPI(api.testarDns(), {
        method: 'POST',
        body: JSON.stringify({ dominios }),
      });
      if (Array.isArray(data)) {
        setResultados(data);
      } else {
        setResultados([]);
      }
    } catch (e) {
      alert(`Erro ao testar DNS: ${e.message || e}`);
      setResultados([]);
    } finally {
      setExecutando(false);
    }
  };

  const limparDNS = () => {
    setResultados([]);
  };

  const copiarAcessiveis = () => {
    const acessiveis = resultados.filter(r => r.acessivel).map(r => r.dominio);
    navigator.clipboard.writeText(acessiveis.join('\n'));
    showToast(`${acessiveis.length} domínio(s) acessível(is) copiado(s) para a área de transferência.`);
  };

  const copiarBloqueados = () => {
    const bloqueados = resultados.filter(r => !r.acessivel).map(r => r.dominio);
    navigator.clipboard.writeText(bloqueados.join('\n'));
    showToast(`${bloqueados.length} domínio(s) bloqueado(s) copiado(s) para a área de transferência.`);
  };

  const exportarDNS = () => {
    if (!resultados.length) {
      alert('Nenhum resultado para exportar');
      return;
    }
    let csv = 'Status,Domínio,Tempo (ms),Resposta\n';
    resultados.forEach(r => {
      csv += `"${r.acessivel ? 'Acessível' : 'Bloqueado'}","${r.dominio}",${r.tempo_ms ?? '-'},"${r.resposta || '-'}"\n`;
    });

    const blob = new Blob([csv], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `resultados_dns_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
  };

  const total = resultados.length;
  const acessivel = resultados.filter(r => r.acessivel).length;
  const bloqueado = total - acessivel;

  return (
    <div className="page-dns">
      <div className="page-header">
        <div>
          <h1><i className="bi bi-diagram-3 me-2"></i>DNS</h1>
          <p className="subtitle mb-0">Teste de bloqueio de domínios</p>
        </div>
      </div>

      {/* Lista de domínios */}
      <div className="card mb-3">
        <div className="card-header">
          <h5 className="mb-0">
            <i className="bi bi-list"></i> Lista de Domínios
          </h5>
        </div>
        <div className="card-body">
          <textarea
            className="form-control"
            rows={8}
            placeholder="Digite os domínios, um por linha"
            value={dominiosText}
            onChange={e => setDominiosText(e.target.value)}
          />
          <div className="mt-3 d-flex gap-2">
            <button
              className="btn btn-primary"
              onClick={executarTestesDNS}
              disabled={executando}
            >
              {executando ? (
                <>
                  <span className="spinner-border spinner-border-sm me-2" role="status" />
                  Testando...
                </>
              ) : (
                <>
                  <i className="bi bi-play-circle"></i> Executar Testes DNS
                </>
              )}
            </button>
            <button
              className="btn btn-secondary"
              type="button"
              onClick={limparDNS}
              disabled={executando || !resultados.length}
            >
              <i className="bi bi-trash"></i> Limpar
            </button>
          </div>
        </div>
      </div>

      {/* Progresso */}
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
              Executando testes de DNS. Isso pode levar alguns segundos...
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
              onClick={copiarAcessiveis}
              disabled={!resultados.length}
            >
              <i className="bi bi-check-circle"></i> Copiar Acessíveis
            </button>
            <button
              className="btn btn-sm btn-danger"
              type="button"
              onClick={copiarBloqueados}
              disabled={!resultados.length}
            >
              <i className="bi bi-x-circle"></i> Copiar Bloqueados
            </button>
            <button
              className="btn btn-sm btn-primary"
              type="button"
              onClick={exportarDNS}
              disabled={!resultados.length}
            >
              <i className="bi bi-download"></i> Exportar Resultados
            </button>
          </div>
        </div>
        <div className="card-body">
          {/* Estatísticas */}
          {resultados.length > 0 && (
            <div className="mb-3">
              <div className="row">
                <div className="col-md-4">
                  <strong>Total:</strong> <span>{total}</span>
                </div>
                <div className="col-md-4">
                  <strong>Acessíveis:</strong>{' '}
                  <span className="text-success">{acessivel}</span>
                </div>
                <div className="col-md-4">
                  <strong>Bloqueados:</strong>{' '}
                  <span className="text-danger">{bloqueado}</span>
                </div>
              </div>
            </div>
          )}

          <div className="table-responsive">
            <table className="table table-striped table-hover mb-0">
              <thead>
                <tr>
                  <th>Status</th>
                  <th>Domínio</th>
                  <th>Tempo (ms)</th>
                  <th>Resposta</th>
                </tr>
              </thead>
              <tbody>
                {resultados.length === 0 ? (
                  <tr>
                    <td
                      colSpan={4}
                      className="text-center text-muted py-3"
                    >
                      Nenhum teste executado ainda
                    </td>
                  </tr>
                ) : (
                  resultados.map((r, idx) => {
                    const status = r.acessivel ? 'Acessível' : 'Bloqueado';
                    const statusClass = r.acessivel
                      ? 'status-acessivel'
                      : 'status-bloqueado';
                    return (
                      <tr key={`${r.dominio}-${idx}`}>
                        <td>
                          <span className={statusClass}>{status}</span>
                        </td>
                        <td>{r.dominio}</td>
                        <td>
                          {r.tempo_ms != null
                            ? Number(r.tempo_ms).toFixed(2)
                            : '-'}
                        </td>
                        <td>{r.resposta || '-'}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Toast laranja no canto superior direito */}
      <div
        style={{
          position: 'fixed',
          top: '70px',
          right: '20px',
          zIndex: 1050,
          pointerEvents: 'none',
        }}
      >
          <div
            style={{
              minWidth: '260px',
              maxWidth: '340px',
              backgroundColor: '#f97316',
              color: '#ffffff',
            padding: '10px 16px',
            borderRadius: '8px',
            boxShadow: '0 4px 16px rgba(0,0,0,0.25)',
            display: toast.visible ? 'block' : 'none',
            opacity: toast.visible ? 1 : 0,
            transform: toast.visible ? 'translateX(0)' : 'translateX(20px)',
            transition: 'opacity 0.3s ease, transform 0.3s ease',
            fontSize: '0.9rem',
            pointerEvents: 'auto',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <i className="bi bi-clipboard-check" />
            <span>{toast.message}</span>
          </div>
        </div>
      </div>
      <style>{`
        .page-dns {
          font-size: 0.8rem;
        }
        .page-dns * {
          font-size: inherit;
        }
        .page-dns .page-header h1,
        .page-dns .page-header h4 {
          font-size: 0.92rem;
        }
        .page-dns .page-header .subtitle {
          font-size: 0.9rem;
        }
      `}</style>
    </div>
  );
}
