import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';

const TABS = [
  { id: 'usuarios', label: 'Usuários', icon: 'bi-people' },
  { id: 'pop', label: 'POP', icon: 'bi-geo-alt' },
  { id: 'conexao', label: 'Conexão', icon: 'bi-plug' },
  { id: 'monitoramento', label: 'Monitoramento', icon: 'bi-speedometer2' },
  { id: 'cores', label: 'Cores do sistema', icon: 'bi-palette' },
  { id: 'alertas', label: 'Alertas', icon: 'bi-bell' },
  { id: 'roles', label: 'Roles', icon: 'bi-shield-lock' },
];

const CORES_DEFAULTS = { cor_cabecalho: '#eb8300', cor_fonte: '#212529', cor_fundo: '#f8f9fa' };

const TAB_IDS = ['usuarios', 'pop', 'conexao', 'monitoramento', 'cores', 'alertas', 'roles'];

export default function Configuracoes({ defaultTab }) {
  const { user } = useAuth();
  const { refreshTheme } = useTheme();
  const location = useLocation();
  const [activeTab, setActiveTab] = useState(defaultTab || 'usuarios');

  useEffect(() => {
    const tab = defaultTab || location.state?.tab;
    if (tab && TAB_IDS.includes(tab)) {
      setActiveTab(tab);
    }
  }, [defaultTab, location.state?.tab]);
  const [toast, setToast] = useState({ visible: false, message: '' });

  const showToast = (message, isError = false) => {
    setToast({ visible: true, message, isError });
    setTimeout(() => setToast(prev => ({ ...prev, visible: false })), 2500);
  };

  if (!user?.isStaff) {
    return (
      <div className="page-configuracoes">
        <div className="page-header py-2">
          <h4 className="mb-0 fw-bold"><i className="bi bi-gear me-2"></i> Configurações</h4>
        </div>
        <div className="alert alert-warning">Acesso restrito a administradores.</div>
        <style>{`
          .page-configuracoes {
            font-size: 0.8rem;
          }
          .page-configuracoes * {
            font-size: inherit;
          }
          .page-configuracoes .page-header h1,
          .page-configuracoes .page-header h4 {
            font-size: 0.92rem;
          }
          .page-configuracoes .page-header .subtitle {
            font-size: 0.9rem;
          }
        `}</style>
      </div>
    );
  }

  return (
    <div className="page-configuracoes">
      <div className="page-header py-2">
        <div>
          <h4 className="mb-0 fw-bold"><i className="bi bi-gear me-2"></i> Configurações</h4>
          <p className="subtitle mb-0 small text-muted">Configurações do sistema (área restrita a staff).</p>
        </div>
      </div>

      <ul className="nav nav-pills mb-4" role="tablist">
        {TABS.map(t => (
          <li key={t.id} className="nav-item">
            <button
              type="button"
              className={`nav-link ${activeTab === t.id ? 'active' : ''}`}
              style={{ borderRadius: 8 }}
              onClick={() => setActiveTab(t.id)}
            >
              <i className={`bi ${t.icon} me-1`}></i> {t.label}
            </button>
          </li>
        ))}
      </ul>

      <div className="tab-content">
        {activeTab === 'usuarios' && <TabUsuarios showToast={showToast} />}
        {activeTab === 'pop' && <TabPOP showToast={showToast} />}
        {activeTab === 'conexao' && <TabConexao showToast={showToast} />}
        {activeTab === 'monitoramento' && <TabMonitoramento showToast={showToast} />}
        {activeTab === 'cores' && <TabCores showToast={showToast} onSaved={refreshTheme} />}
        {activeTab === 'alertas' && <TabAlertas showToast={showToast} />}
        {activeTab === 'roles' && <TabRoles />}
      </div>

      {toast.visible && (
        <div className="position-fixed top-0 end-0 p-3" style={{ zIndex: 9999 }}>
          <div className={`toast show border-0 shadow ${toast.isError ? 'bg-danger text-white' : 'bg-warning text-dark'}`} role="alert">
            <div className="toast-header border-0 bg-transparent">
              <span className="me-auto">{toast.message}</span>
            </div>
          </div>
        </div>
      )}
      <style>{`
        .page-configuracoes {
          font-size: 0.8rem;
        }
        .page-configuracoes * {
          font-size: inherit;
        }
        .page-configuracoes .page-header h1,
        .page-configuracoes .page-header h4 {
          font-size: 0.92rem;
        }
        .page-configuracoes .page-header .subtitle {
          font-size: 0.9rem;
        }
        .config-section { margin-bottom: 2rem; }
        .config-section h5 { margin-bottom: 1rem; }
        .queue-notice-container .queue-notice-card {
          min-width: 260px;
          max-width: 340px;
          padding: 10px 16px;
          border-radius: 8px;
          box-shadow: 0 4px 16px rgba(0,0,0,0.2);
          animation: queueNoticeEnter 0.25s ease-out forwards;
          overflow: hidden;
        }
        .queue-notice-container .queue-notice-card.queue-notice-exit {
          animation: queueNoticeExit 0.28s ease-in forwards;
        }
        @keyframes queueNoticeEnter {
          from { opacity: 0; transform: translateX(100%); }
          to { opacity: 1; transform: translateX(0); }
        }
        @keyframes queueNoticeExit {
          from { opacity: 1; transform: translateX(0); }
          to { opacity: 0; transform: translateX(100%); }
        }
      `}</style>
    </div>
  );
}

function TabUsuarios({ showToast }) {
  const { user } = useAuth();
  const [usuarios, setUsuarios] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalAberto, setModalAberto] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState({ username: '', password: '', is_staff: false });
  const [saving, setSaving] = useState(false);

  const carregar = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await fetchAPI(api.configUsuarios());
      setUsuarios(Array.isArray(data) ? data : []);
    } catch (e) {
      setUsuarios([]);
      showToast('Erro ao carregar usuários.', true);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { carregar(); }, [carregar]);

  const abrirNovo = () => {
    setEditando(null);
    setForm({ username: '', password: '', is_staff: false });
    setModalAberto(true);
  };

  const abrirEditar = (u) => {
    setEditando(u);
    setForm({ username: u.username, password: '', is_staff: !!u.is_staff });
    setModalAberto(true);
  };

  const salvar = async () => {
    const username = (form.username || '').trim();
    if (!username) {
      showToast('Usuário é obrigatório.', true);
      return;
    }
    if (!editando && !form.password) {
      showToast('Senha é obrigatória para novo usuário.', true);
      return;
    }
    if (form.password && form.password.length < 4) {
      showToast('Senha deve ter no mínimo 4 caracteres.', true);
      return;
    }
    setSaving(true);
    try {
      if (editando) {
        const body = { username, is_staff: form.is_staff };
        if (form.password) body.password = form.password;
        await fetchAPI(api.configUsuariosDetail(editando.id), { method: 'PUT', body: JSON.stringify(body) });
        showToast('Usuário atualizado.');
      } else {
        await fetchAPI(api.configUsuariosCreate(), {
          method: 'POST',
          body: JSON.stringify({ username, password: form.password, is_staff: form.is_staff }),
        });
        showToast('Usuário criado.');
      }
      setModalAberto(false);
      carregar(true);
    } catch (e) {
      const msg = e?.message || (typeof e?.data !== 'undefined' && e?.data?.error) || 'Erro ao salvar.';
      showToast(msg, true);
    } finally {
      setSaving(false);
    }
  };

  const excluir = async (u) => {
    if (!window.confirm(`Excluir o usuário "${u.username}"?`)) return;
    try {
      await fetchAPI(api.configUsuariosDetail(u.id), { method: 'DELETE' });
      showToast('Usuário excluído.');
      carregar(true);
    } catch (e) {
      const msg = e?.data?.error || 'Erro ao excluir.';
      showToast(msg, true);
    }
  };

  const isCurrentUser = (u) => user?.username && u.username === user.username;

  return (
    <div className="config-section">
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h5 className="mb-0"><i className="bi bi-people me-2"></i> Gerenciar usuários</h5>
        <button type="button" className="btn btn-primary btn-sm" onClick={abrirNovo}>
          <i className="bi bi-plus-circle me-1"></i> Novo usuário
        </button>
      </div>
      <div className="table-responsive">
        <table className="table table-striped table-hover">
          <thead className="table-light">
            <tr><th>Usuário</th><th>Role</th><th>Ações</th></tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={3} className="text-center py-3"><div className="spinner-border spinner-border-sm text-primary"></div> Carregando...</td></tr>
            ) : !usuarios.length ? (
              <tr><td colSpan={3} className="text-center text-muted">Nenhum usuário</td></tr>
            ) : (
              usuarios.map(u => (
                <tr key={u.id}>
                  <td><strong>{u.username}</strong></td>
                  <td><span className={`badge ${u.is_staff ? 'bg-primary' : 'bg-secondary'}`}>{u.is_staff ? 'Admin' : 'Usuário'}</span></td>
                  <td>
                    <button type="button" className="btn btn-sm btn-outline-primary me-1" onClick={() => abrirEditar(u)} title="Editar"><i className="bi bi-pencil" /></button>
                    <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => excluir(u)} disabled={isCurrentUser(u)} title="Excluir"><i className="bi bi-trash" /></button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {modalAberto && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }} tabIndex={-1}>
          <div className="modal-dialog">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">{editando ? 'Editar usuário' : 'Novo usuário'}</h5>
                <button type="button" className="btn-close" onClick={() => setModalAberto(false)} aria-label="Fechar" />
              </div>
              <div className="modal-body">
                <div className="mb-3">
                  <label className="form-label">Usuário *</label>
                  <input type="text" className="form-control" value={form.username} onChange={e => setForm(f => ({ ...f, username: e.target.value }))} required />
                </div>
                <div className="mb-3">
                  <label className="form-label">{editando ? 'Nova senha (deixe em branco para manter)' : 'Senha *'}</label>
                  <input type="password" className="form-control" value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} placeholder="Mín. 4 caracteres" autoComplete="new-password" />
                </div>
                <div className="form-check">
                  <input type="checkbox" className="form-check-input" id="usuario-is-staff" checked={form.is_staff} onChange={e => setForm(f => ({ ...f, is_staff: e.target.checked }))} />
                  <label className="form-check-label" htmlFor="usuario-is-staff">Admin (pode modificar e executar monitoramentos)</label>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setModalAberto(false)}>Cancelar</button>
                <button type="button" className="btn btn-primary" onClick={salvar} disabled={saving}>
                  {saving ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-check-lg me-1" />} Salvar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

const POPS_QUEUE_KEY = 'pops-save-queue';
const POPS_QUEUE_MAX_RETRY = 3;

function TabPOP({ showToast }) {
  const navigate = useNavigate();
  const [pops, setPops] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dropdownPopId, setDropdownPopId] = useState(null);
  const dropdownRef = useRef(null);
  const [modalAberto, setModalAberto] = useState(false);
  const [editando, setEditando] = useState(null);
  const [form, setForm] = useState({ nome: '', localizacao: '', latitude: '', longitude: '' });
  const [saving, setSaving] = useState(false);
  const [hoverPopId, setHoverPopId] = useState(null);
  const [popoverRect, setPopoverRect] = useState(null);
  const hidePopoverTimeoutRef = useRef(null);
  const [equipamentosPop, setEquipamentosPop] = useState({});
  const [modalAdicionarAberto, setModalAdicionarAberto] = useState(false);
  const [popParaAdicionar, setPopParaAdicionar] = useState(null);
  const [equipamentosTodos, setEquipamentosTodos] = useState([]);
  const [selecionados, setSelecionados] = useState(new Set());
  const [loadingEquipamentos, setLoadingEquipamentos] = useState(false);
  const [savingAdicionar, setSavingAdicionar] = useState(false);
  const [buscaEquip, setBuscaEquip] = useState('');
  const [queueNotice, setQueueNotice] = useState({ visible: false, exiting: false, type: 'success', message: '' });
  const queueProcessingRef = useRef(false);
  const lastQueueLenRef = useRef(0);

  useEffect(() => {
    const handler = (e) => {
      if (dropdownPopId && dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownPopId(null);
      }
    };
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [dropdownPopId]);

  const loadQueue = useCallback(() => {
    try {
      const raw = localStorage.getItem(POPS_QUEUE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }, []);

  const saveQueue = useCallback((queue) => {
    try {
      localStorage.setItem(POPS_QUEUE_KEY, JSON.stringify(queue));
    } catch (_) {}
  }, []);

  const showQueueNoticeFn = useCallback((message, type = 'success') => {
    setQueueNotice({ visible: true, exiting: false, type, message });
    setTimeout(() => setQueueNotice(prev => ({ ...prev, exiting: true })), 3000);
    setTimeout(() => setQueueNotice(prev => ({ ...prev, visible: false, exiting: false })), 3280);
  }, []);

  const carregar = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await fetchAPI(api.pops());
      setPops(Array.isArray(data) ? data : []);
    } catch (e) {
      setPops([]);
      showToast('Erro ao carregar POPs.', true);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  const processQueue = useCallback(async () => {
    if (queueProcessingRef.current) return;
    queueProcessingRef.current = true;
    try {
      let queue = loadQueue();
      if (!queue.length) {
        if (lastQueueLenRef.current > 0) {
          showQueueNoticeFn('Atualizações salvas com sucesso.', 'success');
        }
        lastQueueLenRef.current = 0;
        return;
      }
      lastQueueLenRef.current = queue.length;
      const item = queue[0];
      try {
        await fetchAPI(item.url, { method: item.method, body: item.payload ? JSON.stringify(item.payload) : undefined, showLoading: false });
        queue = queue.slice(1);
        saveQueue(queue);
        await carregar(true);
      } catch (e) {
        const attempts = (item.attempts || 0) + 1;
        if (attempts >= POPS_QUEUE_MAX_RETRY) {
          queue = queue.slice(1);
          saveQueue(queue);
          showQueueNoticeFn('Erro ao salvar no servidor.', 'error');
        } else {
          queue[0] = { ...item, attempts };
          saveQueue(queue);
        }
      }
    } finally {
      queueProcessingRef.current = false;
    }
  }, [loadQueue, saveQueue, carregar, showQueueNoticeFn]);

  useEffect(() => { carregar(); }, [carregar]);

  useEffect(() => {
    processQueue();
    const timer = setInterval(processQueue, 1500);
    return () => clearInterval(timer);
  }, [processQueue]);

  const carregarEquipamentos = useCallback(async (popId) => {
    try {
      const data = await fetchAPI(api.equipamentosPorPop(popId));
      const results = data?.results || [];
      setEquipamentosPop(prev => ({ ...prev, [popId]: results }));
    } catch (e) {
      setEquipamentosPop(prev => ({ ...prev, [popId]: [] }));
    }
  }, []);


  const abrirNovo = () => {
    setEditando(null);
    setForm({ nome: '', localizacao: '', latitude: '', longitude: '' });
    setModalAberto(true);
  };

  const abrirEditar = (p) => {
    setEditando(p);
    setForm({
      nome: String(p.nome || ''),
      localizacao: String(p.localizacao ?? ''),
      latitude: p.latitude != null ? String(p.latitude) : '',
      longitude: p.longitude != null ? String(p.longitude) : '',
    });
    setModalAberto(true);
  };

  const salvar = async () => {
    const nome = (form.nome || '').trim();
    if (!nome) {
      showToast('Nome do POP é obrigatório.', true);
      return;
    }
    setSaving(true);
    try {
      const payload = {
        nome,
        localizacao: (form.localizacao || '').trim() || null,
        latitude: form.latitude ? (parseFloat(form.latitude) || null) : null,
        longitude: form.longitude ? (parseFloat(form.longitude) || null) : null,
      };
      const item = editando
        ? { method: 'PUT', url: api.pop(editando.id), payload }
        : { method: 'POST', url: api.pops(), payload };
      const queue = loadQueue();
      queue.push({ ...item, createdAt: Date.now(), attempts: 0 });
      saveQueue(queue);
      showToast('Alteração em fila. Será salva em breve.');
      setModalAberto(false);
      if (editando) {
        setPops(prev => prev.map(p => p.id === editando.id ? { ...p, ...payload } : p));
      } else {
        setPops(prev => [...prev, { id: `temp-${Date.now()}`, ...payload, equipamentos_count: 0 }]);
      }
      processQueue();
    } catch (e) {
      let msg = e?.message || e?.data?.error || 'Erro ao salvar POP.';
      if (e?.data && typeof e.data === 'object' && !e.data.error) {
        const errs = Object.entries(e.data).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(' ') : v}`);
        if (errs.length) msg = errs.join(' | ');
      }
      showToast(msg, true);
    } finally {
      setSaving(false);
    }
  };

  const excluir = async (p) => {
    const count = p.equipamentos_count ?? 0;
    if (count > 0 && !window.confirm(`O POP "${p.nome}" tem ${count} equipamento(s) vinculado(s). Ao excluir, os equipamentos ficarão sem POP. Continuar?`)) return;
    if (!window.confirm(`Excluir o POP "${p.nome}"?`)) return;
    try {
      await fetchAPI(api.pop(p.id), { method: 'DELETE' });
      showToast('POP excluído.');
      carregar(true);
    } catch (e) {
      const msg = e?.data?.error || e?.data?.detail || 'Erro ao excluir.';
      showToast(msg, true);
    }
  };

  const abrirAdicionarEquipamentos = async (p) => {
    setPopParaAdicionar(p);
    setBuscaEquip('');
    setModalAdicionarAberto(true);
    setLoadingEquipamentos(true);
    try {
      const data = await fetchAPI(api.equipamentos());
      const lista = data?.results || (Array.isArray(data) ? data : []);
      setEquipamentosTodos(lista);
      const jaNoPop = new Set(lista.filter(eq => eq.pop_id === p.id).map(eq => eq.id));
      setSelecionados(jaNoPop);
    } catch (e) {
      setEquipamentosTodos([]);
      setSelecionados(new Set());
      showToast('Erro ao carregar equipamentos.', true);
    } finally {
      setLoadingEquipamentos(false);
    }
  };

  const toggleSelecionado = (id) => {
    setSelecionados(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selecionarTodos = (ids) => {
    setSelecionados(prev => {
      const next = new Set(prev);
      ids.forEach(id => next.add(id));
      return next;
    });
  };

  const desmarcarTodos = () => setSelecionados(new Set());

  const atribuirEmMassa = async () => {
    if (!popParaAdicionar) return;
    setSavingAdicionar(true);
    try {
      const payload = { equipamento_ids: [...selecionados] };
      const queue = loadQueue();
      queue.push({
        method: 'POST',
        url: api.popAdicionarEquipamentos(popParaAdicionar.id),
        payload,
        createdAt: Date.now(),
        attempts: 0,
      });
      saveQueue(queue);
      showToast('Alteração em fila. Será salva em breve.');
      setModalAdicionarAberto(false);
      const n = selecionados.size;
      setPops(prev => prev.map(p => p.id === popParaAdicionar.id ? { ...p, equipamentos_count: n } : p));
      setEquipamentosPop(prev => ({
        ...prev,
        [popParaAdicionar.id]: equipamentosTodos
          .filter(eq => selecionados.has(eq.id))
          .map(eq => ({ ...eq, pop_id: popParaAdicionar.id, pop_nome: popParaAdicionar.nome })),
      }));
      setPopParaAdicionar(null);
      processQueue();
    } catch (e) {
      const msg = e?.data?.error || e?.message || 'Erro ao atribuir equipamentos.';
      showToast(msg, true);
    } finally {
      setSavingAdicionar(false);
    }
  };

  const equipamentosParaMostrar = React.useMemo(() => {
    if (!buscaEquip.trim()) return equipamentosTodos;
    const q = buscaEquip.toLowerCase().trim();
    return equipamentosTodos.filter(
      eq =>
        (eq.nome || '').toLowerCase().includes(q) ||
        (eq.ip || '').toLowerCase().includes(q) ||
        (eq.categoria || '').toLowerCase().includes(q)
    );
  }, [equipamentosTodos, buscaEquip]);

  return (
    <div className="config-section">
      {queueNotice.visible && (
        <div className="queue-notice-container" style={{ position: 'fixed', top: '95px', right: '20px', zIndex: 1060, pointerEvents: 'none' }}>
          <div className={`queue-notice-card ${queueNotice.exiting ? 'queue-notice-exit' : ''} ${queueNotice.type === 'error' ? 'bg-danger' : 'bg-success'} text-white border-0 shadow`} role="alert">
            <div className="toast-body py-2">{queueNotice.message}</div>
          </div>
        </div>
      )}
      <div className="d-flex justify-content-between align-items-center mb-3">
        <h5 className="mb-0"><i className="bi bi-geo-alt me-2"></i> Pontos de Presença (POP)</h5>
        <button type="button" className="btn btn-primary btn-sm" onClick={abrirNovo}>
          <i className="bi bi-plus-circle me-1"></i> Novo POP
        </button>
      </div>
      <p className="text-muted small mb-3">Cadastre POPs para organizar equipamentos por localização física. Cada equipamento pode ter um POP opcional.</p>
      <div className="table-responsive">
        <table className="table table-striped table-hover">
          <thead className="table-light">
            <tr><th>Nome</th><th>Localização</th><th>Equipamentos</th><th>Coordenadas</th><th>Ações</th></tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} className="text-center py-3"><div className="spinner-border spinner-border-sm text-primary"></div> Carregando...</td></tr>
            ) : !pops.length ? (
              <tr><td colSpan={5} className="text-center text-muted">Nenhum POP cadastrado</td></tr>
            ) : (
              pops.map(p => (
                <React.Fragment key={p.id}>
                  <tr>
                    <td><strong>{p.nome}</strong></td>
                    <td>{p.localizacao || '—'}</td>
                    <td>
                      <span className="d-inline-flex align-items-center gap-1">
                        {p.equipamentos_count ?? 0} equipamento(s)
                        <span
                          className="d-inline-block"
                          onMouseEnter={(e) => {
                            if (hidePopoverTimeoutRef.current) {
                              clearTimeout(hidePopoverTimeoutRef.current);
                              hidePopoverTimeoutRef.current = null;
                            }
                            if (!equipamentosPop[p.id]) carregarEquipamentos(p.id);
                            const rect = e.currentTarget.getBoundingClientRect();
                            setPopoverRect({ top: rect.bottom + 4, left: rect.left });
                            setHoverPopId(p.id);
                          }}
                          onMouseLeave={() => {
                            hidePopoverTimeoutRef.current = setTimeout(() => {
                              setHoverPopId(null);
                              setPopoverRect(null);
                              hidePopoverTimeoutRef.current = null;
                            }, 150);
                          }}
                        >
                          <i className="bi bi-info-circle text-muted" style={{ cursor: 'help', fontSize: '0.95rem' }} title="Passe o mouse para ver a lista" />
                        </span>
                      </span>
                    </td>
                    <td>
                      {p.latitude != null && p.longitude != null ? (
                        <a href={`https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=16/${p.latitude}/${p.longitude}`} target="_blank" rel="noopener noreferrer" className="text-decoration-none">
                          {p.latitude}, {p.longitude} <i className="bi bi-box-arrow-up-right small"></i>
                        </a>
                      ) : '—'}
                    </td>
                    <td>
                      <div className="d-inline-flex align-items-center gap-1">
                        <button type="button" className="btn btn-sm btn-outline-success" onClick={() => abrirAdicionarEquipamentos(p)} title="Adicionar equipamentos em massa"><i className="bi bi-plus-circle-dotted" /></button>
                        <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => abrirEditar(p)} title="Editar"><i className="bi bi-pencil" /></button>
                        <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => excluir(p)} title="Excluir"><i className="bi bi-trash" /></button>
                        <div className="dropdown ms-1 position-relative" ref={dropdownRef}>
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary"
                            title="Mais opções"
                            onClick={(e) => { e.stopPropagation(); setDropdownPopId(dropdownPopId === p.id ? null : p.id); }}
                          >
                            <i className="bi bi-three-dots-vertical" />
                          </button>
                          {dropdownPopId === p.id && (
                            <ul className="dropdown-menu dropdown-menu-end show" style={{ position: 'absolute', zIndex: 1050 }}>
                              <li>
                                <button type="button" className="dropdown-item" onClick={() => { setDropdownPopId(null); navigate(`/pop-ping/${p.id}`); }}>
                                  <i className="bi bi-broadcast-pin me-2" /> Ping ordenado
                                </button>
                              </li>
                            </ul>
                          )}
                        </div>
                      </div>
                    </td>
                  </tr>
                </React.Fragment>
              ))
            )}
          </tbody>
        </table>
      </div>

      {hoverPopId && popoverRect && createPortal(
        <div
          className="popover-equipamentos-list shadow border rounded p-2 bg-white"
          style={{
            position: 'fixed',
            top: popoverRect.top,
            left: popoverRect.left,
            minWidth: 200,
            maxWidth: 280,
            maxHeight: 180,
            overflowY: 'auto',
            zIndex: 9999,
            fontSize: '0.72rem',
            pointerEvents: 'auto',
          }}
          onMouseEnter={() => {
            if (hidePopoverTimeoutRef.current) {
              clearTimeout(hidePopoverTimeoutRef.current);
              hidePopoverTimeoutRef.current = null;
            }
          }}
          onMouseLeave={() => {
            setHoverPopId(null);
            setPopoverRect(null);
          }}
        >
          {!equipamentosPop[hoverPopId] ? (
            <div className="text-muted">Carregando...</div>
          ) : !equipamentosPop[hoverPopId].length ? (
            <div className="text-muted">Nenhum equipamento vinculado</div>
          ) : (
            <ul className="mb-0 ps-3" style={{ fontSize: 'inherit' }}>
              {equipamentosPop[hoverPopId].map(eq => (
                <li key={eq.id} style={{ fontSize: 'inherit' }}>
                  {eq.nome}
                  {eq.ip && <code className="ms-1" style={{ fontSize: '0.9em' }}>{eq.ip}</code>}
                  {eq.categoria && <span className="badge bg-light text-muted border ms-1 fw-normal py-0 px-1" style={{ fontSize: '0.75em' }}>{eq.categoria}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>,
        document.body
      )}

      {modalAberto && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1050 }} tabIndex={-1} role="dialog">
          <div className="modal-dialog modal-dialog-centered" onClick={e => e.stopPropagation()}>
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">{editando ? 'Editar POP' : 'Novo POP'}</h5>
                <button type="button" className="btn-close" onClick={() => setModalAberto(false)} aria-label="Fechar" />
              </div>
              <div className="modal-body">
                <div className="mb-3">
                  <label className="form-label">Nome *</label>
                  <input type="text" className="form-control" value={form.nome ?? ''} onChange={e => setForm(f => ({ ...f, nome: e.target.value }))} placeholder="Ex: POP Centro" required autoFocus />
                </div>
                <div className="mb-3">
                  <label className="form-label">Localização (endereço ou descrição)</label>
                  <input type="text" className="form-control" value={form.localizacao ?? ''} onChange={e => setForm(f => ({ ...f, localizacao: e.target.value }))} placeholder="Ex: Rua X, 123 - Bairro" />
                </div>
                <div className="row g-2">
                  <div className="col-md-6">
                    <label className="form-label">Latitude</label>
                    <input type="text" className="form-control" value={form.latitude ?? ''} onChange={e => setForm(f => ({ ...f, latitude: e.target.value }))} placeholder="-23.550520" />
                  </div>
                  <div className="col-md-6">
                    <label className="form-label">Longitude</label>
                    <input type="text" className="form-control" value={form.longitude ?? ''} onChange={e => setForm(f => ({ ...f, longitude: e.target.value }))} placeholder="-46.633308" />
                  </div>
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => setModalAberto(false)}>Cancelar</button>
                <button type="button" className="btn btn-primary" onClick={salvar} disabled={saving}>
                  {saving ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-check-lg me-1" />} Salvar
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}

      {modalAdicionarAberto && popParaAdicionar && createPortal(
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 1055 }} tabIndex={-1} role="dialog">
          <div className="modal-dialog modal-dialog-centered modal-lg" onClick={e => e.stopPropagation()}>
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title"><i className="bi bi-plus-circle-dotted me-2"></i>Adicionar equipamentos ao POP &quot;{popParaAdicionar.nome}&quot;</h5>
                <button type="button" className="btn-close" onClick={() => { setModalAdicionarAberto(false); setPopParaAdicionar(null); }} aria-label="Fechar" />
              </div>
              <div className="modal-body">
                <div className="mb-3">
                  <input type="text" className="form-control form-control-sm" placeholder="Buscar por nome, IP ou categoria..." value={buscaEquip} onChange={e => setBuscaEquip(e.target.value)} />
                </div>
                <div className="d-flex justify-content-between align-items-center mb-2 small">
                  <span>
                    <button type="button" className="btn btn-link btn-sm p-0 me-2" onClick={() => selecionarTodos(equipamentosParaMostrar.map(e => e.id))}>Selecionar todos</button>
                    <button type="button" className="btn btn-link btn-sm p-0" onClick={desmarcarTodos}>Desmarcar</button>
                  </span>
                  <span className="text-muted">{selecionados.size} selecionado(s)</span>
                </div>
                <div className="border rounded" style={{ maxHeight: 320, overflowY: 'auto' }}>
                  {loadingEquipamentos ? (
                    <div className="p-4 text-center text-muted"><div className="spinner-border spinner-border-sm me-2"></div>Carregando equipamentos...</div>
                  ) : !equipamentosParaMostrar.length ? (
                    <div className="p-4 text-center text-muted">Nenhum equipamento encontrado.</div>
                  ) : (
                    <ul className="list-group list-group-flush mb-0">
                      {equipamentosParaMostrar.map(eq => (
                        <li key={eq.id} className="list-group-item list-group-item-action d-flex align-items-center py-2">
                          <input type="checkbox" className="form-check-input me-2 flex-shrink-0" checked={selecionados.has(eq.id)} onChange={() => toggleSelecionado(eq.id)} id={`eq-${eq.id}`} />
                          <label htmlFor={`eq-${eq.id}`} className="mb-0 flex-grow-1" style={{ cursor: 'pointer' }}>
                            <strong>{eq.nome}</strong>
                            {eq.ip && <code className="ms-2 small">{eq.ip}</code>}
                            {eq.categoria && <span className="badge bg-secondary ms-1">{eq.categoria}</span>}
                            {eq.pop_nome && <span className="badge bg-info ms-1">POP: {eq.pop_nome}</span>}
                          </label>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={() => { setModalAdicionarAberto(false); setPopParaAdicionar(null); }}>Cancelar</button>
                <button type="button" className="btn btn-success" onClick={atribuirEmMassa} disabled={savingAdicionar}>
                  {savingAdicionar ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-check-lg me-1" />}
                  Aplicar alterações {selecionados.size > 0 ? `(${selecionados.size} no POP)` : '(remover todos)'}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

const MARCA_OLT_OPCOES = ['ZTE', 'VSOL', 'HUAWEI', 'NOKIA', 'DATACOM'];
const CMD_DEFAULTS = { comando_pon_online: 'show onu online', comando_pon_offline: 'show onu state', comando_transceiver: 'show pon optical transceiver all' };

function TabConexao({ showToast }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [marcaExpandida, setMarcaExpandida] = useState(null);
  const [form, setForm] = useState({
    snmp_community_padrao: 'VERIFICA',
    usuario_telnet: '',
    senha_telnet: '',
    senha_enable_telnet: '',
    usuario_ssh: '',
    senha_ssh: '',
    comandos_por_marca: {},
  });

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAPI(api.configConexao());
      if (data) {
        const cp = data.comandos_por_marca || {};
        setForm(prev => ({
          ...prev,
          snmp_community_padrao: data.snmp_community_padrao ?? 'VERIFICA',
          usuario_telnet: data.usuario_telnet ?? '',
          senha_telnet: data.senha_telnet ?? '',
          senha_enable_telnet: data.senha_enable_telnet ?? '',
          usuario_ssh: data.usuario_ssh ?? '',
          senha_ssh: data.senha_ssh ?? '',
          comandos_por_marca: cp,
        }));
      }
    } catch (e) {
      showToast('Erro ao carregar configuração de conexão.', true);
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => { carregar(); }, [carregar]);

  const getCmdsMarca = (marca) => {
    const cp = form.comandos_por_marca || {};
    const m = cp[marca] || {};
    return {
      comando_pon_online: m.comando_pon_online || CMD_DEFAULTS.comando_pon_online,
      comando_pon_offline: m.comando_pon_offline || CMD_DEFAULTS.comando_pon_offline,
      comando_transceiver: m.comando_transceiver || CMD_DEFAULTS.comando_transceiver,
    };
  };

  const setCmdsMarca = (marca, field, value) => {
    setForm(prev => {
      const cp = { ...(prev.comandos_por_marca || {}) };
      const mOld = cp[marca] || {};
      const m = {
        comando_pon_online: mOld.comando_pon_online || CMD_DEFAULTS.comando_pon_online,
        comando_pon_offline: mOld.comando_pon_offline || CMD_DEFAULTS.comando_pon_offline,
        comando_transceiver: mOld.comando_transceiver || CMD_DEFAULTS.comando_transceiver,
        [field]: value,
      };
      cp[marca] = m;
      return { ...prev, comandos_por_marca: cp };
    });
  };

  const salvar = async () => {
    setSaving(true);
    try {
      const cp = form.comandos_por_marca || {};
      const comandosPorMarca = {};
      MARCA_OLT_OPCOES.forEach(m => {
        const c = cp[m] || getCmdsMarca(m);
        comandosPorMarca[m] = {
          comando_pon_online: (c.comando_pon_online || '').trim() || CMD_DEFAULTS.comando_pon_online,
          comando_pon_offline: (c.comando_pon_offline || '').trim() || CMD_DEFAULTS.comando_pon_offline,
          comando_transceiver: (c.comando_transceiver || '').trim() || CMD_DEFAULTS.comando_transceiver,
        };
      });
      const payload = {
        snmp_community_padrao: (form.snmp_community_padrao || '').trim() || 'VERIFICA',
        usuario_telnet: form.usuario_telnet || '',
        senha_telnet: form.senha_telnet || '',
        senha_enable_telnet: form.senha_enable_telnet || '',
        usuario_ssh: form.usuario_ssh || '',
        senha_ssh: form.senha_ssh || '',
        comandos_por_marca: comandosPorMarca,
      };
      await fetchAPI(api.configConexao(), { method: 'POST', body: JSON.stringify(payload) });
      showToast('Configuração de conexão salva.');
      carregar();
    } catch (e) {
      showToast(e?.data?.error || 'Erro ao salvar.', true);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="config-section">
      <h5 className="mb-3"><i className="bi bi-plug me-2"></i> Conexão</h5>
      <p className="text-muted small mb-4">Usuário e senha padrão para Telnet/SSH, community SNMP padrão e comandos por marca de OLT. Usados pela telemetria e coleta automática. Dados salvos no banco principal.</p>

      {loading ? (
        <div className="text-center py-4"><div className="spinner-border text-primary"></div></div>
      ) : (
        <>
          <div className="card mb-4">
            <div className="card-header py-2"><strong>SNMP</strong></div>
            <div className="card-body">
              <div className="row g-2 align-items-end">
                <div className="col-md-4">
                  <label className="form-label">Community padrão</label>
                  <input type="text" className="form-control form-control-sm" value={form.snmp_community_padrao ?? ''} onChange={e => setForm(f => ({ ...f, snmp_community_padrao: e.target.value }))} placeholder="VERIFICA" />
                  <small className="text-muted">Usado nas consultas SNMP (telemetria)</small>
                </div>
              </div>
            </div>
          </div>

          <div className="card mb-4">
            <div className="card-header py-2"><strong>Telnet (OLT e equipamentos)</strong></div>
            <div className="card-body">
              <div className="row g-2">
                <div className="col-md-4">
                  <label className="form-label">Usuário padrão</label>
                  <input type="text" className="form-control form-control-sm" value={form.usuario_telnet ?? ''} onChange={e => setForm(f => ({ ...f, usuario_telnet: e.target.value }))} placeholder="admin" autoComplete="username" />
                </div>
                <div className="col-md-4">
                  <label className="form-label">Senha</label>
                  <input type="password" className="form-control form-control-sm" value={form.senha_telnet ?? ''} onChange={e => setForm(f => ({ ...f, senha_telnet: e.target.value }))} placeholder="••••••" autoComplete="current-password" />
                </div>
                <div className="col-md-4">
                  <label className="form-label">Senha enable (opcional)</label>
                  <input type="password" className="form-control form-control-sm" value={form.senha_enable_telnet ?? ''} onChange={e => setForm(f => ({ ...f, senha_enable_telnet: e.target.value }))} placeholder="••••••" autoComplete="off" />
                </div>
              </div>
            </div>
          </div>

          <div className="card mb-4">
            <div className="card-header py-2"><strong>SSH</strong></div>
            <div className="card-body">
              <div className="row g-2">
                <div className="col-md-4">
                  <label className="form-label">Usuário padrão</label>
                  <input type="text" className="form-control form-control-sm" value={form.usuario_ssh ?? ''} onChange={e => setForm(f => ({ ...f, usuario_ssh: e.target.value }))} placeholder="admin" autoComplete="username" />
                </div>
                <div className="col-md-4">
                  <label className="form-label">Senha</label>
                  <input type="password" className="form-control form-control-sm" value={form.senha_ssh ?? ''} onChange={e => setForm(f => ({ ...f, senha_ssh: e.target.value }))} placeholder="••••••" autoComplete="current-password" />
                </div>
              </div>
            </div>
          </div>

          <div className="card mb-4">
            <div className="card-header py-2"><strong>Comandos OLT por marca</strong></div>
            <div className="card-body py-2">
              <p className="text-muted small mb-2">Clique na marca para abrir e editar os comandos Telnet.</p>
              <div className="list-group list-group-flush">
                {MARCA_OLT_OPCOES.map(marca => {
                  const aberto = marcaExpandida === marca;
                  const cmds = getCmdsMarca(marca);
                  return (
                    <div key={marca} className="border rounded mb-2 overflow-hidden">
                      <button
                        type="button"
                        className="list-group-item list-group-item-action d-flex align-items-center justify-content-between py-2 px-3 border-0 bg-light w-100 text-start"
                        onClick={() => setMarcaExpandida(aberto ? null : marca)}
                        aria-expanded={aberto}
                      >
                        <span className="fw-medium">{marca}</span>
                        <i className={`bi bi-chevron-${aberto ? 'up' : 'down'} text-muted`}></i>
                      </button>
                      {aberto && (
                        <div className="p-3 bg-white border-top">
                          <div className="row g-2">
                            <div className="col-12">
                              <label className="form-label small">Comando ONU online</label>
                              <input
                                type="text"
                                className="form-control form-control-sm"
                                value={cmds.comando_pon_online}
                                onChange={e => setCmdsMarca(marca, 'comando_pon_online', e.target.value)}
                                placeholder="show onu online"
                              />
                            </div>
                            <div className="col-12">
                              <label className="form-label small">Comando PON/state</label>
                              <input
                                type="text"
                                className="form-control form-control-sm"
                                value={cmds.comando_pon_offline}
                                onChange={e => setCmdsMarca(marca, 'comando_pon_offline', e.target.value)}
                                placeholder="show onu state"
                              />
                            </div>
                            <div className="col-12">
                              <label className="form-label small">Comando transceiver</label>
                              <input
                                type="text"
                                className="form-control form-control-sm"
                                value={cmds.comando_transceiver}
                                onChange={e => setCmdsMarca(marca, 'comando_transceiver', e.target.value)}
                                placeholder="show pon optical transceiver all"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <button type="button" className="btn btn-primary" onClick={salvar} disabled={saving}>
            {saving ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-check-lg me-1" />} Salvar configuração de conexão
          </button>
        </>
      )}
    </div>
  );
}

function TabMonitoramento({ showToast }) {
  const [desconto, setDesconto] = useState(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const MARCA_OLT_OPCOES = ['ZTE', 'VSOL', 'HUAWEI', 'NOKIA', 'DATACOM'];
  const [oltMarcaSelecionada, setOltMarcaSelecionada] = useState('VSOL');
  const [olt, setOlt] = useState({
    comando_pon_online: 'show onu online',
    comando_pon_offline: 'show onu state',
    comando_transceiver: 'show pon optical transceiver all',
    comandos_por_marca: {},
    limite_dbm_alerta: -27,
    limite_temp_pon_alerta: 60,
    usuario_telnet: '',
    senha_telnet: '',
    senha_enable_telnet: '',
  });
  const [oltLoading, setOltLoading] = useState(true);
  const [oltSaving, setOltSaving] = useState(false);

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      const [dataMon, dataOlt] = await Promise.all([
        fetchAPI(api.configMonitoramento()),
        fetchAPI(api.configOlt()),
      ]);
      setDesconto(dataMon?.desconto_latencia_ms ?? 0);
      if (dataOlt) {
        const cp = dataOlt.comandos_por_marca || {};
        const cmds = cp[oltMarcaSelecionada] || {};
        const defs = { comando_pon_online: 'show onu online', comando_pon_offline: 'show onu state', comando_transceiver: 'show pon optical transceiver all' };
        setOlt(prev => ({
          ...prev,
          ...dataOlt,
          comandos_por_marca: cp,
          comando_pon_online: cmds.comando_pon_online || dataOlt.comando_pon_online || defs.comando_pon_online,
          comando_pon_offline: cmds.comando_pon_offline || dataOlt.comando_pon_offline || defs.comando_pon_offline,
          comando_transceiver: cmds.comando_transceiver || dataOlt.comando_transceiver || defs.comando_transceiver,
        }));
      }
    } catch (e) {
      setDesconto(0);
    } finally {
      setLoading(false);
      setOltLoading(false);
    }
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  const cmdDefaults = { comando_pon_online: 'show onu online', comando_pon_offline: 'show onu state', comando_transceiver: 'show pon optical transceiver all' };
  useEffect(() => {
    const cp = olt.comandos_por_marca || {};
    const cmds = cp[oltMarcaSelecionada] || cmdDefaults;
    setOlt(prev => ({
      ...prev,
      comando_pon_online: cmds.comando_pon_online || cmdDefaults.comando_pon_online,
      comando_pon_offline: cmds.comando_pon_offline || cmdDefaults.comando_pon_offline,
      comando_transceiver: cmds.comando_transceiver || cmdDefaults.comando_transceiver,
    }));
  }, [oltMarcaSelecionada]);

  const salvar = async () => {
    const v = Math.max(0, parseInt(desconto, 10) || 0);
    setSaving(true);
    try {
      const data = await fetchAPI(api.configMonitoramento(), { method: 'POST', body: JSON.stringify({ desconto_latencia_ms: v }) });
      setDesconto(data?.desconto_latencia_ms ?? v);
      showToast('Desconto de latência salvo.');
    } catch (e) {
      showToast(e?.data?.error || 'Erro ao salvar.', true);
    } finally {
      setSaving(false);
    }
  };

  const salvarOlt = async () => {
    setOltSaving(true);
    try {
      const payload = { ...olt, marca: oltMarcaSelecionada };
      await fetchAPI(api.configOlt(), { method: 'POST', body: JSON.stringify(payload) });
      showToast('Configuração OLT salva.');
    } catch (e) {
      showToast(e?.data?.error || 'Erro ao salvar OLT.', true);
    } finally {
      setOltSaving(false);
    }
  };

  return (
    <div className="config-section">
      <h5><i className="bi bi-speedometer2 me-2"></i> Desconto de latência (ping)</h5>
      <p className="text-muted small">Valor em ms subtraído da latência exibida. Ex.: ping 8 ms com desconto 6 ms → o sistema exibe 2 ms.</p>
      <div className="row g-3 align-items-end mb-4">
        <div className="col-md-4">
          <label className="form-label">VPS (ms)</label>
          <input type="number" className="form-control" style={{ maxWidth: 120 }} min={0} step={1} value={loading ? '' : desconto} onChange={e => setDesconto(e.target.value)} placeholder="0" disabled={loading} />
        </div>
        <div className="col-md-4">
          <button type="button" className="btn btn-primary" onClick={salvar} disabled={loading || saving}>
            {saving ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-check-lg me-1" />} Salvar
          </button>
        </div>
      </div>

      <hr className="my-4" />

      <h5 className="mb-2"><i className="bi bi-router me-2"></i> OLT – Telnet</h5>
      <p className="text-muted small mb-2">Credenciais para coleta automática (junto com a telemetria). O mesmo usuário/senha será usado em todas as OLTs. Selecione a marca da OLT para configurar os comandos específicos de cada fabricante.</p>
      <div className="row g-2 mb-2">
        <div className="col-md-3">
          <label className="form-label">Marca da OLT</label>
          <select className="form-select form-select-sm" value={oltMarcaSelecionada} onChange={e => setOltMarcaSelecionada(e.target.value)} disabled={oltLoading}>
            {MARCA_OLT_OPCOES.map(m => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
        <div className="col-md-3">
          <label className="form-label">Usuário Telnet (auto)</label>
          <input type="text" className="form-control form-control-sm" value={olt.usuario_telnet ?? ''} onChange={e => setOlt(p => ({ ...p, usuario_telnet: e.target.value }))} placeholder="admin" autoComplete="username" disabled={oltLoading} />
        </div>
        <div className="col-md-3">
          <label className="form-label">Senha Telnet (auto)</label>
          <input type="password" className="form-control form-control-sm" value={olt.senha_telnet ?? ''} onChange={e => setOlt(p => ({ ...p, senha_telnet: e.target.value }))} placeholder="••••••" autoComplete="current-password" disabled={oltLoading} />
        </div>
        <div className="col-md-3">
          <label className="form-label">Senha Enable (auto, opc.)</label>
          <input type="password" className="form-control form-control-sm" value={olt.senha_enable_telnet ?? ''} onChange={e => setOlt(p => ({ ...p, senha_enable_telnet: e.target.value }))} placeholder="••••••" disabled={oltLoading} />
        </div>
        <div className="col-12 mt-2"><strong className="text-primary small">Comandos para {oltMarcaSelecionada}</strong></div>
        <div className="col-md-4">
          <label className="form-label d-flex align-items-center gap-1">
            PON online
            <i className="bi bi-info-circle text-muted" style={{ cursor: 'help', fontSize: '0.85rem' }} title="Comando executado na OLT para listar ONUs online. Ex.: show onu online. O resultado é usado para contagem de ONUs ativas por porta PON." />
          </label>
          <input type="text" className="form-control form-control-sm" value={olt.comando_pon_online} onChange={e => setOlt(p => ({ ...p, comando_pon_online: e.target.value }))} placeholder="show onu online" disabled={oltLoading} />
        </div>
        <div className="col-md-4">
          <label className="form-label d-flex align-items-center gap-1">
            PON offline / state
            <i className="bi bi-info-circle text-muted" style={{ cursor: 'help', fontSize: '0.85rem' }} title="Comando para obter total e working por porta PON. Ex.: show onu state. Retorna quantas ONUs estão online vs offline em cada porta, permitindo identificar perdas." />
          </label>
          <input type="text" className="form-control form-control-sm" value={olt.comando_pon_offline} onChange={e => setOlt(p => ({ ...p, comando_pon_offline: e.target.value }))} placeholder="show onu state" disabled={oltLoading} />
        </div>
        <div className="col-md-4">
          <label className="form-label d-flex align-items-center gap-1">
            Transceiver (temp/dBm)
            <i className="bi bi-info-circle text-muted" style={{ cursor: 'help', fontSize: '0.85rem' }} title="Comando para obter temperatura e potência óptica (TxPower em dBm) por porta PON. Ex.: show pon optical transceiver all. Usado para monitorar saúde do link e gerar alarmes." />
          </label>
          <input type="text" className="form-control form-control-sm" value={olt.comando_transceiver} onChange={e => setOlt(p => ({ ...p, comando_transceiver: e.target.value }))} placeholder="show pon optical transceiver all" disabled={oltLoading} />
        </div>
        <div className="col-md-2">
          <label className="form-label d-flex align-items-center gap-1">
            Limite dBm
            <i className="bi bi-info-circle text-muted" style={{ cursor: 'help', fontSize: '0.85rem' }} title="Potência óptica (dBm) mínima aceitável. Valores ABAIXO deste limite geram alarme. Ex.: -27 significa alarmar se o sinal estiver pior que -27 dBm (ex: -30 dBm). Quanto mais negativo, pior o sinal." />
          </label>
          <input type="number" className="form-control form-control-sm" value={olt.limite_dbm_alerta} onChange={e => setOlt(p => ({ ...p, limite_dbm_alerta: parseFloat(e.target.value) || -27 }))} placeholder="-27" step="0.1" disabled={oltLoading} style={{ maxWidth: 90 }} />
        </div>
        <div className="col-md-2">
          <label className="form-label d-flex align-items-center gap-1">
            Limite temp (°C)
            <i className="bi bi-info-circle text-muted" style={{ cursor: 'help', fontSize: '0.85rem' }} title="Temperatura máxima aceitável do transceiver PON em °C. Valores ACIMA deste limite geram alarme. Ex.: 60 significa alarmar se a temperatura da porta ultrapassar 60°C, indicando possível superaquecimento." />
          </label>
          <input type="number" className="form-control form-control-sm" value={olt.limite_temp_pon_alerta} onChange={e => setOlt(p => ({ ...p, limite_temp_pon_alerta: parseFloat(e.target.value) || 60 }))} placeholder="60" step="0.1" disabled={oltLoading} style={{ maxWidth: 90 }} />
        </div>
        <div className="col-md-2 d-flex align-items-end">
          <button type="button" className="btn btn-primary btn-sm" onClick={salvarOlt} disabled={oltLoading || oltSaving}>
            {oltSaving ? <span className="spinner-border spinner-border-sm me-1" /> : <i className="bi bi-check-lg me-1" />} Salvar OLT
          </button>
        </div>
      </div>
      <p className="text-muted small mb-0">Preencha usuário e senha acima para coleta automática junto com a telemetria. No Dashboard, use &quot;Atualizar&quot; para coleta manual (modal pede credenciais).</p>
    </div>
  );
}

function TabCores({ showToast, onSaved }) {
  const [cores, setCores] = useState({ ...CORES_DEFAULTS });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAPI(api.configCores());
      setCores({ ...CORES_DEFAULTS, ...data });
    } catch (e) {
      setCores({ ...CORES_DEFAULTS });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  const setCor = (key, value) => setCores(prev => ({ ...prev, [key]: value || prev[key] }));

  const salvar = async () => {
    const payload = {
      cor_cabecalho: (cores.cor_cabecalho || CORES_DEFAULTS.cor_cabecalho).trim(),
      cor_fonte: (cores.cor_fonte || CORES_DEFAULTS.cor_fonte).trim(),
      cor_fundo: (cores.cor_fundo || CORES_DEFAULTS.cor_fundo).trim(),
    };
    setSaving(true);
    try {
      await fetchAPI(api.configCores(), { method: 'POST', body: JSON.stringify(payload) });
      onSaved?.();
      showToast('Cores salvas com sucesso.');
    } catch (e) {
      showToast('Erro ao salvar cores.', true);
    } finally {
      setSaving(false);
    }
  };

  const labels = { cor_cabecalho: 'Cabeçalho (navbar)', cor_fonte: 'Fonte (texto)', cor_fundo: 'Fundo (background)' };
  const placeholders = { cor_cabecalho: '#eb8300', cor_fonte: '#212529', cor_fundo: '#f8f9fa' };

  return (
    <div className="config-section">
      <h5><i className="bi bi-palette me-2"></i> Cores principais</h5>
      <p className="text-muted small">Altere as cores do cabeçalho, fonte e fundo do sistema.</p>
      <div className="row g-3">
        {(['cor_cabecalho', 'cor_fonte', 'cor_fundo']).map(key => (
          <div key={key} className="col-md-4">
            <label className="form-label">{labels[key]}</label>
            <div className="d-flex align-items-center gap-2">
              <input type="color" className="form-control form-control-color" style={{ width: 48, height: 38 }} value={cores[key] || ''} onChange={e => setCor(key, e.target.value)} disabled={loading} />
              <input type="text" className="form-control" value={cores[key] || ''} onChange={e => setCores(p => ({ ...p, [key]: e.target.value }))} maxLength={20} placeholder={placeholders[key]} disabled={loading} />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-3">
        <button type="button" className="btn btn-primary" onClick={salvar} disabled={loading || saving}>
          {saving ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-check-lg me-1" />} Salvar cores
        </button>
      </div>
    </div>
  );
}

function TabAlertas({ showToast }) {
  const [telegramBotToken, setTelegramBotToken] = useState('');
  const [telegramChatId, setTelegramChatId] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testando, setTestando] = useState(false);

  const carregar = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchAPI(api.configAlertas());
      setTelegramBotToken(data?.telegram_bot_token || '');
      setTelegramChatId(data?.telegram_chat_id || '');
    } catch (e) {
      setTelegramBotToken('');
      setTelegramChatId('');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { carregar(); }, [carregar]);

  const salvar = async () => {
    setSaving(true);
    try {
      await fetchAPI(api.configAlertas(), {
        method: 'POST',
        body: JSON.stringify({ telegram_bot_token: telegramBotToken.trim(), telegram_chat_id: telegramChatId.trim() }),
      });
      showToast('Configuração de alertas (Telegram) salva.');
    } catch (e) {
      showToast(e?.data?.error || 'Erro ao salvar.', true);
    } finally {
      setSaving(false);
    }
  };

  const testar = async () => {
    setTestando(true);
    try {
      await fetchAPI(api.configAlertasTest(), { method: 'POST', body: JSON.stringify({}) });
      showToast('Mensagem de teste enviada para o Telegram.');
    } catch (e) {
      showToast(e?.data?.error || 'Falha ao enviar mensagem de teste.', true);
    } finally {
      setTestando(false);
    }
  };

  return (
    <div className="config-section">
      <h5><i className="bi bi-bell me-2"></i> Notificações no Telegram</h5>
      <p className="text-muted small">Configure o bot do Telegram para enviar alertas do sistema (equipamento offline, latência, etc.). Crie um bot com <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a> e obtenha o token; use o ID do chat (grupo ou usuário) para onde as mensagens serão enviadas.</p>
      <div className="row g-3">
        <div className="col-md-8">
          <label className="form-label">Token do bot</label>
          <input type="password" className="form-control" value={telegramBotToken} onChange={e => setTelegramBotToken(e.target.value)} placeholder="Ex.: 123456789:AAH..." autoComplete="off" disabled={loading} />
        </div>
        <div className="col-md-8">
          <label className="form-label">ID do chat (ou do bot)</label>
          <input type="text" className="form-control" value={telegramChatId} onChange={e => setTelegramChatId(e.target.value)} placeholder="Ex.: -1001234567890 ou 123456789" autoComplete="off" disabled={loading} />
        </div>
        <div className="col-12 d-flex gap-2">
          <button type="button" className="btn btn-primary" onClick={salvar} disabled={loading || saving}>
            {saving ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-check-lg me-1" />} Salvar
          </button>
          <button type="button" className="btn btn-outline-secondary" onClick={testar} disabled={loading || testando}>
            {testando ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-telegram me-1" />} Testar envio
          </button>
        </div>
      </div>
    </div>
  );
}

function TabRoles() {
  return (
    <div className="config-section">
      <h5><i className="bi bi-shield-lock me-2"></i> Permissões (Roles)</h5>
      <div className="card">
        <div className="card-body">
          <p className="mb-2"><strong>Admin</strong> – Pode modificar configurações, executar monitoramentos, cadastrar/editar/excluir equipamentos e gerenciar usuários.</p>
          <p className="mb-0"><strong>Usuário</strong> – Apenas visualização. Não pode alterar dados, executar monitoramentos nem acessar Configurações.</p>
        </div>
      </div>
      <p className="text-muted small mt-2">Altere o role de cada usuário na aba <strong>Usuários</strong> (campo Admin).</p>
    </div>
  );
}
