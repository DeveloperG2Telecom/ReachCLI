import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';
import { useAuth } from '../context/AuthContext';
import { useEquipments } from '../context/EquipmentsContext';

export default function Equipamentos() {
  const { user } = useAuth();
  const { loadEquipments } = useEquipments();
  const [equipamentos, setEquipamentos] = useState([]);
  const [filtrados, setFiltrados] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [busca, setBusca] = useState('');
  const [filtroCategoria, setFiltroCategoria] = useState('');
  const [filtroOperacao, setFiltroOperacao] = useState('');
  const [filtroMarca, setFiltroMarca] = useState('');
  const [ordemColuna, setOrdemColuna] = useState('nome');
  const [ordemReversa, setOrdemReversa] = useState(false);

  const [toast, setToast] = useState({ visible: false, exiting: false, message: '' });
  const [queueNotice, setQueueNotice] = useState({ visible: false, exiting: false, type: 'success', message: '' });

  const [detalhe, setDetalhe] = useState(null);
  const [editando, setEditando] = useState(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({});
  const [pops, setPops] = useState([]);
  const queueProcessingRef = useRef(false);
  const lastQueueLenRef = useRef(0);

  const QUEUE_KEY = 'equipamentos-save-queue';
  const QUEUE_MAX_RETRY = 3;

  const loadQueue = () => {
    try {
      const raw = localStorage.getItem(QUEUE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  };

  const saveQueue = (queue) => {
    try {
      localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
    } catch (_) {}
  };

  const showQueueNotice = (message, type = 'success') => {
    setQueueNotice({ visible: true, exiting: false, type, message });
    setTimeout(() => setQueueNotice(prev => ({ ...prev, exiting: true })), 3000);
    setTimeout(() => setQueueNotice(prev => ({ ...prev, visible: false, exiting: false })), 3280);
  };

  const showToast = (message) => {
    setToast({ visible: true, exiting: false, message });
    setTimeout(() => setToast(prev => ({ ...prev, exiting: true })), 2500);
    setTimeout(() => setToast(prev => ({ ...prev, visible: false, exiting: false })), 2780);
  };

  const copiarParaClipboard = (texto) => {
    const str = texto != null && texto !== '' ? String(texto) : null;
    if (str) {
      navigator.clipboard.writeText(str).then(() => showToast('Copiado!')).catch(() => showToast('Erro ao copiar.'));
    }
  };

  const recarregar = useCallback(async (silent = false, forcarSupabase = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      let results = [];
      if (forcarSupabase) {
        try {
          const data = await fetchAPI(api.recarregarSupabase(), {
            method: 'POST',
            body: JSON.stringify({}),
            showLoading: false,
          });
          if (!data?.error && data?.success && Array.isArray(data?.equipamentos)) {
            results = data.equipamentos;
            showToast(`Recarregados ${results.length} equipamentos do Supabase`);
          } else {
            const fallback = await fetchAPI(api.equipamentos(), { showLoading: false });
            results = fallback?.results || (Array.isArray(fallback) ? fallback : []);
            if (data?.error) showToast('Supabase indisponível. Exibindo cache local.');
          }
        } catch (e) {
          const fallback = await fetchAPI(api.equipamentos(), { showLoading: false });
          results = fallback?.results || (Array.isArray(fallback) ? fallback : []);
          showToast('Erro ao conectar. Exibindo cache local.');
        }
      } else {
        const data = await fetchAPI(api.equipamentos(), { showLoading: false });
        results = data?.results || (Array.isArray(data) ? data : []);
      }
      setEquipamentos(results);
      loadEquipments(true).catch(() => {});
    } catch (e) {
      setEquipamentos([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [loadEquipments]);

  const processQueue = useCallback(async () => {
    if (queueProcessingRef.current) return;
    queueProcessingRef.current = true;
    try {
      let queue = loadQueue();
      if (!queue.length) {
        if (lastQueueLenRef.current > 0) {
          showQueueNotice('Atualizações salvas com sucesso.', 'success');
        }
        lastQueueLenRef.current = 0;
        return;
      }
      lastQueueLenRef.current = queue.length;
      const item = queue[0];
      try {
        await fetchAPI(item.url, { method: item.method, body: JSON.stringify(item.payload), showLoading: false });
        queue = queue.slice(1);
        saveQueue(queue);
        await recarregar(true);
      } catch (e) {
        const attempts = (item.attempts || 0) + 1;
        if (attempts >= QUEUE_MAX_RETRY) {
          queue = queue.slice(1);
          saveQueue(queue);
          showQueueNotice('Erro ao salvar atualização no banco principal.', 'error');
        } else {
          queue[0] = { ...item, attempts };
          saveQueue(queue);
        }
      }
    } finally {
      queueProcessingRef.current = false;
    }
  }, [recarregar]);

  useEffect(() => {
    processQueue();
    const timer = setInterval(processQueue, 1500);
    return () => clearInterval(timer);
  }, [processQueue]);

  useEffect(() => {
    recarregar();
  }, [recarregar]);

  const carregarPops = useCallback(async () => {
    try {
      const data = await fetchAPI(api.pops());
      setPops(Array.isArray(data) ? data : []);
    } catch (_) {
      setPops([]);
    }
  }, []);

  useEffect(() => {
    if (editando !== null) carregarPops();
  }, [!!editando, carregarPops]);

  // Marcas distintas
  const marcas = useMemo(
    () =>
      Array.from(
        new Set(
          equipamentos
            .map(e => e.marca)
            .filter(Boolean),
        ),
      ).sort(),
    [equipamentos],
  );

  // Aplicar filtros + ordenação
  useEffect(() => {
    let lista = [...equipamentos];

    if (busca.trim()) {
      const b = busca.trim().toLowerCase();
      lista = lista.filter(eq => {
        const campos = [
          eq.nome,
          eq.ip,
          eq.mac,
          eq.numero_serie,
          eq.modelo,
          eq.marca,
        ]
          .join(' ')
          .toLowerCase();
        return campos.includes(b);
      });
    }

    if (filtroCategoria) {
      lista = lista.filter(eq => eq.categoria === filtroCategoria);
    }

    if (filtroOperacao) {
      lista = lista.filter(eq => (eq.operacao || 'ATIVO') === filtroOperacao);
    }

    if (filtroMarca) {
      lista = lista.filter(eq => eq.marca === filtroMarca);
    }

    // Ordenação
    lista.sort((a, b) => {
      let valA = a[ordemColuna] ?? '';
      let valB = b[ordemColuna] ?? '';

      if (ordemColuna === 'ip') {
        const ipToNum = (ip) =>
          String(ip || '0.0.0.0')
            .split('.')
            .reduce((acc, oct) => acc * 256 + parseInt(oct, 10), 0);
        valA = ipToNum(valA);
        valB = ipToNum(valB);
      } else if (ordemColuna === 'data_aquisicao') {
        valA = valA ? new Date(valA).getTime() : 0;
        valB = valB ? new Date(valB).getTime() : 0;
      } else if (ordemColuna === 'monitorar' || ordemColuna === 'snmp') {
        valA = a[ordemColuna] !== false ? 1 : 0;
        valB = b[ordemColuna] !== false ? 1 : 0;
      } else if (typeof valA === 'string') {
        valA = valA.toLowerCase();
        valB = String(valB).toLowerCase();
      }

      if (valA < valB) return ordemReversa ? 1 : -1;
      if (valA > valB) return ordemReversa ? -1 : 1;
      return 0;
    });

    setFiltrados(lista);
  }, [equipamentos, busca, filtroCategoria, filtroOperacao, filtroMarca, ordemColuna, ordemReversa]);

  const stats = useMemo(() => {
    const total = equipamentos.length;
    const ativos = equipamentos.filter(e => (e.operacao || 'ATIVO') === 'ATIVO').length;
    const inativos = equipamentos.filter(e => e.operacao === 'INATIVO').length;
    const manutencao = equipamentos.filter(e => e.operacao === 'MANUTENCAO').length;
    const reserva = equipamentos.filter(e => e.operacao === 'RESERVA').length;
    const categorias = new Set(
      equipamentos
        .map(e => e.categoria)
        .filter(Boolean),
    ).size;
    return { total, ativos, inativos, manutencao, reserva, categorias };
  }, [equipamentos]);

  const ordenarPor = (coluna) => {
    if (ordemColuna === coluna) {
      setOrdemReversa(v => !v);
    } else {
      setOrdemColuna(coluna);
      setOrdemReversa(false);
    }
  };

  const exportarExcel = () => {
    if (!filtrados.length) {
      showToast('Nenhum equipamento para exportar.');
      return;
    }

    const headers = [
      'Categoria',
      'Nome',
      'IP',
      'Status',
      'Modo Acesso',
      'Monitorar',
      'SNMP',
      'MAC',
      'Marca',
      'Modelo',
      'S/N',
      'Versão',
      'Operação',
      'Data Aquisição',
      'POP',
      'Latitude',
      'Longitude',
    ];
    const rows = filtrados.map(eq => [
      eq.categoria || '',
      eq.nome || '',
      eq.ip || '',
      eq.status_equipamento || 'NORMAL',
      eq.modo_acesso || '',
      eq.monitorar !== false ? 'Sim' : 'Não',
      eq.snmp !== false ? 'Sim' : 'Não',
      eq.mac || '',
      eq.marca || '',
      eq.modelo || '',
      eq.numero_serie || '',
      eq.versao_software || '',
      eq.operacao || 'ATIVO',
      eq.data_aquisicao || '',
      eq.pop_nome || '',
      eq.latitude || '',
      eq.longitude || '',
    ]);

    let csv = headers.join(';') + '\n';
    rows.forEach(row => {
      csv += row.map(cell => `"${cell}"`).join(';') + '\n';
    });

    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `equipamentos_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    URL.revokeObjectURL(url);

    showToast(`${filtrados.length} equipamento(s) exportado(s) para CSV.`);
  };

  const verDetalhes = (eq) => setDetalhe(eq);
  const fecharDetalhes = () => setDetalhe(null);

  const abrirEdicao = (eq) => {
    if (eq) {
      setForm({
        id: eq.id,
        categoria: eq.categoria || '',
        nome: eq.nome || '',
        ip: eq.ip || '',
        status_equipamento: eq.status_equipamento || 'NORMAL',
        operacao: eq.operacao || 'ATIVO',
        modo_acesso: eq.modo_acesso || '',
        monitorar: eq.monitorar !== false,
        snmp: eq.snmp !== false,
        latitude: eq.latitude || '',
        longitude: eq.longitude || '',
        marca: eq.marca || '',
        modelo: eq.modelo || '',
        mac: eq.mac || '',
        numero_serie: eq.numero_serie || '',
        versao_software: eq.versao_software || '',
        data_aquisicao: eq.data_aquisicao || '',
        usuario_telnet: eq.usuario_telnet || '',
        senha_telnet: eq.senha_telnet || '',
        senha_enable_telnet: eq.senha_enable_telnet || '',
        pop_id: eq.pop_id ?? null,
      });
    } else {
      setForm({
        id: '',
        categoria: '',
        nome: '',
        ip: '',
        status_equipamento: 'NORMAL',
        operacao: 'ATIVO',
        modo_acesso: '',
        monitorar: true,
        snmp: true,
        latitude: '',
        longitude: '',
        marca: '',
        modelo: '',
        mac: '',
        numero_serie: '',
        versao_software: '',
        data_aquisicao: '',
        usuario_telnet: '',
        senha_telnet: '',
        senha_enable_telnet: '',
        pop_id: null,
      });
    }
    setEditando(eq || {});
    setDetalhe(null);
  };
  const fecharEdicao = () => setEditando(null);
  const setFormField = (field, value) => setForm((f) => ({ ...f, [field]: value }));

  const salvarEquipamento = async () => {
    if (!form.nome || !form.categoria) {
      showToast('Preencha nome e categoria.');
      return;
    }
    if (form.operacao === 'INATIVO' && form.ip?.trim()) {
      showToast('Equipamentos inativos não podem ter IP.');
      return;
    }
    if (form.status_equipamento !== 'BRIDGE' && form.operacao !== 'INATIVO' && !form.ip?.trim()) {
      showToast('IP é obrigatório quando status não é Bridge e operação não é Inativo.');
      return;
    }
    setSaving(true);
    try {
      const ipVal = form.operacao === 'INATIVO' ? null : (form.status_equipamento === 'BRIDGE' && !form.ip?.trim() ? null : (form.ip?.trim() || null));
      const payload = {
        categoria: form.categoria,
        nome: form.nome,
        ip: ipVal,
        status_equipamento: form.status_equipamento,
        operacao: form.operacao,
        modo_acesso: form.modo_acesso || null,
        monitorar: !!form.monitorar,
        snmp: !!form.snmp,
        latitude: form.latitude || null,
        longitude: form.longitude || null,
        marca: form.marca || null,
        modelo: form.modelo || null,
        mac: form.mac || null,
        numero_serie: form.numero_serie || null,
        versao_software: form.versao_software || null,
        data_aquisicao: form.data_aquisicao || null,
        usuario_telnet: form.categoria === 'OLT' ? (form.usuario_telnet || null) : null,
        senha_telnet: form.categoria === 'OLT' ? (form.senha_telnet || null) : null,
        senha_enable_telnet: form.categoria === 'OLT' ? (form.senha_enable_telnet || null) : null,
        pop_id: form.pop_id || null,
      };
      const item = form.id
        ? { method: 'PATCH', url: api.equipamento(form.id), payload }
        : { method: 'POST', url: api.equipamentos(), payload };
      const queue = loadQueue();
      queue.push({ ...item, createdAt: Date.now(), attempts: 0 });
      saveQueue(queue);

      const eqOtimi = {
        ...payload,
        pop_nome: payload.pop_id != null ? (pops.find(p => p.id == payload.pop_id)?.nome || null) : null,
      };
      if (form.id) {
        setEquipamentos(prev => prev.map(e => e.id === form.id ? { ...e, ...eqOtimi } : e));
      } else {
        setEquipamentos(prev => [...prev, { id: `temp-${Date.now()}`, ...eqOtimi }]);
      }
      showToast('Alteração salva. Sincronizando em segundo plano...');
      fecharEdicao();
      processQueue();
    } catch (e) {
      showToast(e.message || 'Erro ao salvar equipamento.');
    } finally {
      setSaving(false);
    }
  };

  const deletarEquipamento = async (eq) => {
    const ident = eq.ip ? ` (${eq.ip})` : '';
    if (!window.confirm(`Tem certeza que deseja deletar o equipamento "${eq.nome}"${ident}?`)) return;
    if (String(eq.id || '').startsWith('temp-')) {
      setEquipamentos(prev => prev.filter(e => e.id !== eq.id));
      showToast('Equipamento removido.');
      return;
    }
    const anterior = [...equipamentos];
    setEquipamentos(prev => prev.filter(e => e.id !== eq.id));
    try {
      await fetchAPI(api.equipamento(eq.id), { method: 'DELETE' });
      showToast('Equipamento removido.');
      recarregar(true);
    } catch (e) {
      setEquipamentos(anterior);
      showToast(e?.data?.error || 'Erro ao deletar equipamento.');
    }
  };

  const CATEGORIAS = ['CONCENTRADOR', 'ENERGIA', 'MIKROTIK', 'OLT', 'RADIO', 'SERVIDOR', 'OUTROS'];
  const MARCA_OLT_OPCOES = ['ZTE', 'VSOL', 'HUAWEI', 'NOKIA', 'DATACOM'];
  const MODOS_ACESSO = ['', 'SSH', 'WEB', 'WINBOX', 'TELNET', 'SFTP'];

  return (
    <div className="equipamentos-content">
      <div className="page-header py-2">
        <div>
          <h4 className="mb-0 fw-bold">
            <i className="bi bi-hdd-stack me-2"></i>Equipamentos
          </h4>
          <p className="subtitle mb-0 small text-muted">Gerenciamento completo do inventário de equipamentos de rede</p>
        </div>
      </div>

      {/* Cards de estatísticas */}
      <div className="row mb-4">
        <div className="col-md-2">
          <div className="stat-card bg-white shadow-sm p-3 rounded">
            <div className="stat-number text-primary">{stats.total}</div>
            <div className="stat-label text-muted">Total</div>
          </div>
        </div>
        <div className="col-md-2">
          <div className="stat-card bg-white shadow-sm p-3 rounded">
            <div className="stat-number text-success">{stats.ativos}</div>
            <div className="stat-label text-muted">Ativos</div>
          </div>
        </div>
        <div className="col-md-2">
          <div className="stat-card bg-white shadow-sm p-3 rounded">
            <div className="stat-number text-danger">{stats.inativos}</div>
            <div className="stat-label text-muted">Inativos</div>
          </div>
        </div>
        <div className="col-md-2">
          <div className="stat-card bg-white shadow-sm p-3 rounded">
            <div className="stat-number text-warning">{stats.manutencao}</div>
            <div className="stat-label text-muted">Manutenção</div>
          </div>
        </div>
        <div className="col-md-2">
          <div className="stat-card bg-white shadow-sm p-3 rounded">
            <div className="stat-number text-secondary">{stats.reserva}</div>
            <div className="stat-label text-muted">Reserva</div>
          </div>
        </div>
        <div className="col-md-2">
          <div className="stat-card bg-white shadow-sm p-3 rounded">
            <div className="stat-number text-info">{stats.categorias}</div>
            <div className="stat-label text-muted">Categorias</div>
          </div>
        </div>
      </div>

      {/* Filtros e ações */}
      <div className="card mb-3">
        <div className="card-body">
          <div className="row align-items-end g-3">
            <div className="col-md-3">
              <label className="form-label">Buscar</label>
              <input
                type="text"
                className="form-control"
                placeholder="Nome, IP, MAC, S/N..."
                value={busca}
                onChange={e => setBusca(e.target.value)}
              />
            </div>
            <div className="col-md-2">
              <label className="form-label">Categoria</label>
              <select
                className="form-select"
                value={filtroCategoria}
                onChange={e => setFiltroCategoria(e.target.value)}
              >
                <option value="">Todas</option>
                <option value="CONCENTRADOR">CONCENTRADOR</option>
                <option value="ENERGIA">ENERGIA</option>
                <option value="MIKROTIK">MIKROTIK</option>
                <option value="OLT">OLT</option>
                <option value="RADIO">RADIO</option>
                <option value="SERVIDOR">SERVIDOR</option>
                <option value="OUTROS">OUTROS</option>
              </select>
            </div>
            <div className="col-md-2">
              <label className="form-label">Operação</label>
              <select
                className="form-select"
                value={filtroOperacao}
                onChange={e => setFiltroOperacao(e.target.value)}
              >
                <option value="">Todas</option>
                <option value="ATIVO">Ativo</option>
                <option value="INATIVO">Inativo</option>
                <option value="MANUTENCAO">Manutenção</option>
                <option value="RESERVA">Reserva</option>
              </select>
            </div>
            <div className="col-md-2">
              <label className="form-label">Marca</label>
              <select
                className="form-select"
                value={filtroMarca}
                onChange={e => setFiltroMarca(e.target.value)}
              >
                <option value="">Todas</option>
                {marcas.map(m => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div className="col-md-3">
              <div className="d-flex gap-2 justify-content-end">
                {user?.isStaff && (
                  <button
                    className="btn btn-primary"
                    type="button"
                    onClick={() => abrirEdicao(null)}
                    disabled={loading}
                  >
                    <i className="bi bi-plus-circle"></i> Adicionar
                  </button>
                )}
                <button
                  className="btn btn-success"
                  type="button"
                  onClick={exportarExcel}
                  disabled={!filtrados.length}
                >
                  <i className="bi bi-file-earmark-excel"></i> Exportar
                </button>
                <button
                  className="btn btn-secondary"
                  type="button"
                  onClick={() => recarregar(true, true)}
                  disabled={loading || refreshing}
                  title="Recarregar do Supabase (atualiza lista completa)"
                >
                  {refreshing ? <span className="spinner-border spinner-border-sm" /> : <i className="bi bi-arrow-clockwise" />}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Tabela de equipamentos */}
      <div className="card">
        <div className="card-header d-flex justify-content-between align-items-center">
          <h5 className="mb-0">
            <i className="bi bi-table"></i> Lista de Equipamentos
          </h5>
          <span className="badge bg-primary">
            {filtrados.length} equipamento{filtrados.length === 1 ? '' : 's'}
          </span>
        </div>
        <div className="card-body p-0">
          <div className="table-responsive" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
            <table className="table table-striped table-hover mb-0">
              <thead className="table-light">
                <tr>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, cursor: 'pointer', backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }} onClick={() => ordenarPor('categoria')}>
                    Categoria
                  </th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, cursor: 'pointer', backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }} onClick={() => ordenarPor('nome')}>
                    Nome
                  </th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, cursor: 'pointer', backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }} onClick={() => ordenarPor('ip')}>
                    IP
                  </th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Status</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Modo</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Monitorar</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>SNMP</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>MAC</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Marca</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Operação</th>
                  <th style={{ position: 'sticky', top: 0, zIndex: 2, backgroundColor: 'var(--bs-table-bg)', boxShadow: '0 1px 0 0 var(--bs-table-border-color)' }}>Ações</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={11} className="text-center py-4">
                      <div className="spinner-border text-primary" />
                    </td>
                  </tr>
                ) : !filtrados.length ? (
                  <tr>
                    <td colSpan={11} className="text-center py-4 text-muted">
                      Nenhum equipamento encontrado
                    </td>
                  </tr>
                ) : (
                  filtrados.map(eq => {
                    let badgeClass = 'bg-success';
                    let operacaoText = 'Ativo';
                    if (eq.operacao === 'INATIVO') {
                      badgeClass = 'bg-danger';
                      operacaoText = 'Inativo';
                    } else if (eq.operacao === 'MANUTENCAO') {
                      badgeClass = 'bg-warning text-dark';
                      operacaoText = 'Manutenção';
                    } else if (eq.operacao === 'RESERVA') {
                      badgeClass = 'bg-secondary';
                      operacaoText = 'Reserva';
                    }
                    const statusEq = eq.status_equipamento || 'NORMAL';
                    const statusBadge =
                      statusEq === 'BRIDGE' ? (
                        <span className="badge bg-primary">Bridge</span>
                      ) : (
                        <span className="badge bg-secondary">Normal</span>
                      );
                    const modoAcessoMap = {
                      SSH: 'SSH',
                      WEB: 'Web',
                      WINBOX: 'Winbox',
                      TELNET: 'Telnet',
                      SFTP: 'SFTP',
                    };
                    const modoAcesso = modoAcessoMap[eq.modo_acesso] || '-';
                    const monitorarText = eq.monitorar !== false ? 'Sim' : 'Não';
                    const snmpText = eq.snmp !== false ? 'Sim' : 'Não';

                    return (
                      <tr key={eq.id}>
                        <td>{eq.categoria || '-'}</td>
                        <td>
                          <strong>{eq.nome}</strong>
                        </td>
                        <td>
                          {eq.ip ? (
                            <a href={`http://${eq.ip}`} target="_blank" rel="noopener noreferrer" className="text-primary text-decoration-none"><code>{eq.ip}</code></a>
                          ) : (
                            <code>—</code>
                          )}
                        </td>
                        <td>{statusBadge}</td>
                        <td>{modoAcesso}</td>
                        <td>{monitorarText}</td>
                        <td>{snmpText}</td>
                        <td>
                          <code>{eq.mac || '-'}</code>
                        </td>
                        <td>{eq.marca || '-'}</td>
                        <td>
                          <span className={`badge ${badgeClass}`}>{operacaoText}</span>
                        </td>
                        <td>
                          <div className="btn-group btn-group-sm">
                            <button
                              type="button"
                              className="btn btn-outline-info"
                              title="Detalhes"
                              onClick={() => verDetalhes(eq)}
                            >
                              <i className="bi bi-eye" />
                            </button>
                            {user?.isStaff && (
                              <>
                                <button
                                  type="button"
                                  className="btn btn-outline-primary"
                                  title="Editar"
                                  onClick={() => abrirEdicao(eq)}
                                >
                                  <i className="bi bi-pencil" />
                                </button>
                                <button
                                  type="button"
                                  className="btn btn-outline-danger"
                                  title="Deletar"
                                  onClick={() => deletarEquipamento(eq)}
                                >
                                  <i className="bi bi-trash" />
                                </button>
                              </>
                            )}
                          </div>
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

      {/* Modal Detalhes - Tela cheia */}
      {detalhe && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.6)' }} tabIndex={-1}>
          <div className="modal-dialog modal-fullscreen">
            <div className="modal-content h-100">
              <div className="modal-header border-bottom bg-light">
                <h4 className="modal-title d-flex align-items-center gap-2">
                  <i className="bi bi-hdd-network text-primary"></i>
                  {detalhe.nome || 'Equipamento'}
                  <span className={`badge ms-2 ${detalhe.operacao === 'INATIVO' ? 'bg-danger' : detalhe.operacao === 'MANUTENCAO' ? 'bg-warning text-dark' : detalhe.operacao === 'RESERVA' ? 'bg-secondary' : 'bg-success'}`}>
                    {detalhe.operacao || 'ATIVO'}
                  </span>
                  {detalhe.categoria && <span className="badge bg-info">{detalhe.categoria}</span>}
                </h4>
                <div className="d-flex gap-2">
                  {user?.isStaff && (
                    <button type="button" className="btn btn-primary" onClick={() => { abrirEdicao(detalhe); fecharDetalhes(); }}>
                      <i className="bi bi-pencil"></i> Editar
                    </button>
                  )}
                  <button type="button" className="btn btn-secondary" onClick={fecharDetalhes}>
                    <i className="bi bi-x-lg"></i> Fechar
                  </button>
                </div>
              </div>
              <div className="modal-body overflow-auto p-4">
                <div className="row g-4">
                  {/* Coluna esquerda: blocos de informações */}
                  <div className="col-lg-7">
                    <div className="row g-3">
                      <div className="col-12">
                        <div className="card h-100 shadow-sm">
                          <div className="card-header bg-primary text-white py-2">
                            <i className="bi bi-info-circle me-2"></i> Informações de Rede e Acesso
                          </div>
                          <div className="card-body">
                            <div className="row g-2">
                              <div className="col-md-4">
                                <strong>Endereço IP</strong><br />
                                <span className="d-inline-flex align-items-center gap-1">
                                  {detalhe.ip ? (
                                    <>
                                      <a href={`http://${detalhe.ip}`} target="_blank" rel="noopener noreferrer" className="text-primary text-decoration-none"><code className="fs-6">{detalhe.ip}</code></a>
                                      <button type="button" className="btn btn-link btn-sm p-0 text-secondary" title="Copiar IP" onClick={() => copiarParaClipboard(detalhe.ip)}><i className="bi bi-clipboard" /></button>
                                    </>
                                  ) : (
                                    <code className="fs-6">—</code>
                                  )}
                                </span>
                              </div>
                              <div className="col-md-4"><strong>Status</strong><br />{(detalhe.status_equipamento || 'NORMAL') === 'BRIDGE' ? 'Bridge' : 'Normal'}</div>
                              <div className="col-md-4"><strong>Modo de Acesso</strong><br />{({ SSH: 'SSH', WEB: 'Web', WINBOX: 'Winbox', TELNET: 'Telnet', SFTP: 'SFTP' })[detalhe.modo_acesso] || detalhe.modo_acesso || '—'}</div>
                              <div className="col-md-4"><strong>Monitorar</strong><br />{detalhe.monitorar !== false ? 'Sim' : 'Não'}</div>
                              <div className="col-md-4"><strong>SNMP</strong><br />{detalhe.snmp !== false ? 'Sim' : 'Não'}</div>
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="col-12">
                        <div className="card h-100 shadow-sm">
                          <div className="card-header bg-secondary text-white py-2">
                            <i className="bi bi-upc-scan me-2"></i> Identificação do Equipamento
                          </div>
                          <div className="card-body">
                            <div className="row g-2">
                              <div className="col-md-4"><strong>Marca</strong><br />{detalhe.marca || '—'}</div>
                              <div className="col-md-4">
                                <strong>Modelo</strong><br />
                                <span className="d-inline-flex align-items-center gap-1">
                                  {detalhe.modelo || '—'}
                                  {detalhe.modelo && <button type="button" className="btn btn-link btn-sm p-0 text-secondary" title="Copiar modelo" onClick={() => copiarParaClipboard(detalhe.modelo)}><i className="bi bi-clipboard" /></button>}
                                </span>
                              </div>
                              <div className="col-md-4">
                                <strong>Endereço MAC</strong><br />
                                <span className="d-inline-flex align-items-center gap-1">
                                  <code>{detalhe.mac || '—'}</code>
                                  {detalhe.mac && <button type="button" className="btn btn-link btn-sm p-0 text-secondary" title="Copiar MAC" onClick={() => copiarParaClipboard(detalhe.mac)}><i className="bi bi-clipboard" /></button>}
                                </span>
                              </div>
                              <div className="col-md-4">
                                <strong>Número de Série</strong><br />
                                <span className="d-inline-flex align-items-center gap-1">
                                  {detalhe.numero_serie || '—'}
                                  {detalhe.numero_serie && <button type="button" className="btn btn-link btn-sm p-0 text-secondary" title="Copiar número de série" onClick={() => copiarParaClipboard(detalhe.numero_serie)}><i className="bi bi-clipboard" /></button>}
                                </span>
                              </div>
                              <div className="col-md-4"><strong>Versão do Software</strong><br />{detalhe.versao_software || '—'}</div>
                              <div className="col-md-4"><strong>Data de Aquisição</strong><br />{detalhe.data_aquisicao ? new Date(detalhe.data_aquisicao + 'T00:00:00').toLocaleDateString('pt-BR') : '—'}</div>
                              <div className="col-md-4"><strong>POP</strong><br />{detalhe.pop_nome || '—'}</div>
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="col-12">
                        <div className="card h-100 shadow-sm">
                          <div className="card-header bg-dark text-white py-2">
                            <i className="bi bi-geo-alt me-2"></i> Coordenadas
                          </div>
                          <div className="card-body">
                            <div className="row g-2">
                              <div className="col-md-6"><strong>Latitude</strong><br />{detalhe.latitude ?? '—'}</div>
                              <div className="col-md-6"><strong>Longitude</strong><br />{detalhe.longitude ?? '—'}</div>
                              {detalhe.latitude && detalhe.longitude && (
                                <div className="col-12 mt-2">
                                  <a
                                    href={`https://www.openstreetmap.org/?mlat=${detalhe.latitude}&mlon=${detalhe.longitude}#map=16/${detalhe.latitude}/${detalhe.longitude}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="btn btn-sm btn-outline-primary"
                                  >
                                    <i className="bi bi-box-arrow-up-right me-1"></i> Abrir no OpenStreetMap
                                  </a>
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                  {/* Coluna direita: mapa */}
                  <div className="col-lg-5">
                    <div className="card h-100 shadow-sm sticky-top" style={{ top: '1rem' }}>
                      <div className="card-header bg-success text-white py-2">
                        <i className="bi bi-map me-2"></i> Localização
                      </div>
                      <div className="card-body p-0 position-relative" style={{ minHeight: '320px' }}>
                        {detalhe.latitude && detalhe.longitude ? (
                          <iframe
                            title="Mapa de localização do equipamento"
                            src={`https://www.openstreetmap.org/export/embed.html?bbox=${Number(detalhe.longitude) - 0.02}%2C${Number(detalhe.latitude) - 0.02}%2C${Number(detalhe.longitude) + 0.02}%2C${Number(detalhe.latitude) + 0.02}&layer=mapnik&marker=${detalhe.latitude}%2C${detalhe.longitude}`}
                            style={{ border: 0, width: '100%', height: '100%', minHeight: '320px' }}
                            allowFullScreen
                            loading="lazy"
                            referrerPolicy="no-referrer-when-downgrade"
                          />
                        ) : (
                          <div className="d-flex flex-column align-items-center justify-content-center text-muted py-5">
                            <i className="bi bi-geo-x text-secondary" style={{ fontSize: '3rem' }}></i>
                            <p className="mt-2 mb-0">Localização não informada</p>
                            <small>Preencha latitude e longitude no equipamento para exibir o mapa.</small>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal Adicionar/Editar */}
      {editando !== null && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.5)' }} tabIndex={-1}>
          <div className="modal-dialog modal-lg">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">{form.id ? 'Editar Equipamento' : 'Adicionar Equipamento'}</h5>
                <button type="button" className="btn-close" onClick={fecharEdicao} aria-label="Fechar" />
              </div>
              <div className="modal-body">
                <div className="row g-2">
                  <div className="col-md-4">
                    <label className="form-label">Categoria *</label>
                    <select className="form-select" value={form.categoria || ''} onChange={e => setFormField('categoria', e.target.value)} required>
                      <option value="">Selecione...</option>
                      {CATEGORIAS.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Nome *</label>
                    <input type="text" className="form-control" value={form.nome || ''} onChange={e => setFormField('nome', e.target.value)} required />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">
                      {form.operacao === 'INATIVO' ? 'IP (não permitido para inativos)' : form.status_equipamento === 'BRIDGE' ? 'IP (opcional)' : 'IP *'}
                    </label>
                    <input
                      type="text"
                      className="form-control"
                      value={form.operacao === 'INATIVO' ? '' : (form.ip || '')}
                      onChange={e => form.operacao !== 'INATIVO' && setFormField('ip', e.target.value)}
                      placeholder="192.168.1.1"
                      disabled={form.operacao === 'INATIVO'}
                    />
                  </div>
                  <div className="col-md-3">
                    <label className="form-label">Status Equipamento</label>
                    <select className="form-select" value={form.status_equipamento || 'NORMAL'} onChange={e => setFormField('status_equipamento', e.target.value)}>
                      <option value="NORMAL">Normal</option>
                      <option value="BRIDGE">Bridge</option>
                    </select>
                  </div>
                  <div className="col-md-3">
                    <label className="form-label">Operação</label>
                    <select className="form-select" value={form.operacao || 'ATIVO'} onChange={e => {
                      const v = e.target.value;
                      setFormField('operacao', v);
                      if (v === 'INATIVO') setFormField('ip', '');
                    }}>
                      <option value="ATIVO">Ativo</option>
                      <option value="INATIVO">Inativo</option>
                      <option value="MANUTENCAO">Em Manutenção</option>
                      <option value="RESERVA">Reserva</option>
                    </select>
                  </div>
                  <div className="col-md-3">
                    <label className="form-label">Modo de Acesso</label>
                    <select className="form-select" value={form.modo_acesso || ''} onChange={e => setFormField('modo_acesso', e.target.value)}>
                      {MODOS_ACESSO.map(m => <option key={m || 'vazio'} value={m}>{m || '—'}</option>)}
                    </select>
                  </div>
                  <div className="col-md-3 d-flex align-items-end">
                    <div className="form-check">
                      <input type="checkbox" className="form-check-input" id="edit-monitorar" checked={!!form.monitorar} onChange={e => setFormField('monitorar', e.target.checked)} />
                      <label className="form-check-label" htmlFor="edit-monitorar">Monitorar</label>
                    </div>
                  </div>
                  <div className="col-md-3">
                    <div className="form-check">
                      <input type="checkbox" className="form-check-input" id="edit-snmp" checked={!!form.snmp} onChange={e => setFormField('snmp', e.target.checked)} />
                      <label className="form-check-label" htmlFor="edit-snmp">SNMP</label>
                    </div>
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Latitude</label>
                    <input type="text" className="form-control" value={form.latitude || ''} onChange={e => setFormField('latitude', e.target.value)} placeholder="-23.550520" />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Longitude</label>
                    <input type="text" className="form-control" value={form.longitude || ''} onChange={e => setFormField('longitude', e.target.value)} placeholder="-46.633308" />
                  </div>
                  <hr className="my-2" />
                  <div className="col-md-4">
                    <label className="form-label">Marca</label>
                    {form.categoria === 'OLT' ? (
                      <select className="form-select" value={form.marca || ''} onChange={e => setFormField('marca', e.target.value)}>
                        <option value="">Selecione...</option>
                        {MARCA_OLT_OPCOES.map(m => <option key={m} value={m}>{m}</option>)}
                      </select>
                    ) : (
                      <input type="text" className="form-control" value={form.marca || ''} onChange={e => setFormField('marca', e.target.value)} placeholder="Fabricante" />
                    )}
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Modelo</label>
                    <input type="text" className="form-control" value={form.modelo || ''} onChange={e => setFormField('modelo', e.target.value)} />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">MAC</label>
                    <input type="text" className="form-control" value={form.mac || ''} onChange={e => setFormField('mac', e.target.value)} />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Nº Série</label>
                    <input type="text" className="form-control" value={form.numero_serie || ''} onChange={e => setFormField('numero_serie', e.target.value)} />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Versão Software</label>
                    <input type="text" className="form-control" value={form.versao_software || ''} onChange={e => setFormField('versao_software', e.target.value)} />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">Data Aquisição</label>
                    <input type="date" className="form-control" value={form.data_aquisicao || ''} onChange={e => setFormField('data_aquisicao', e.target.value)} />
                  </div>
                  <div className="col-md-4">
                    <label className="form-label">POP (opcional)</label>
                    <select className="form-select" value={form.pop_id || ''} onChange={e => setFormField('pop_id', e.target.value ? parseInt(e.target.value, 10) : null)}>
                      <option value="">— Nenhum —</option>
                      {pops.map(p => (
                        <option key={p.id} value={p.id}>{p.nome}</option>
                      ))}
                    </select>
                  </div>
                  {form.categoria === 'OLT' && (
                    <>
                      <hr className="my-2" />
                      <div className="col-12"><strong className="text-primary"><i className="bi bi-terminal me-1"></i> Credenciais Telnet (para coleta de dados no Dashboard)</strong></div>
                      <div className="col-md-4">
                        <label className="form-label">Usuário Telnet</label>
                        <input type="text" className="form-control" value={form.usuario_telnet || ''} onChange={e => setFormField('usuario_telnet', e.target.value)} placeholder="admin" />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label">Senha Telnet</label>
                        <input type="password" className="form-control" value={form.senha_telnet || ''} onChange={e => setFormField('senha_telnet', e.target.value)} placeholder="Senha de login" />
                      </div>
                      <div className="col-md-4">
                        <label className="form-label">Senha Enable</label>
                        <input type="password" className="form-control" value={form.senha_enable_telnet || ''} onChange={e => setFormField('senha_enable_telnet', e.target.value)} placeholder="Se diferente da senha de login" />
                      </div>
                    </>
                  )}
                </div>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={fecharEdicao}>Cancelar</button>
                <button type="button" className="btn btn-primary" onClick={salvarEquipamento} disabled={saving}>
                  {saving ? <span className="spinner-border spinner-border-sm me-2" /> : <i className="bi bi-check-lg me-1" />}
                  Salvar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Notificações: fila salva / toast - posicionadas abaixo do cabeçalho */}
      <div className="queue-notice-container" style={{ position: 'fixed', top: '95px', right: '20px', zIndex: 1050, pointerEvents: 'none' }}>
        {queueNotice.visible && (
          <div className={`queue-notice-card ${queueNotice.exiting ? 'queue-notice-exit' : ''}`} style={{ backgroundColor: queueNotice.type === 'error' ? '#ef4444' : '#22c55e' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <i className={`bi ${queueNotice.type === 'error' ? 'bi-x-circle' : 'bi-check-circle'}`} />
              <span>{queueNotice.message}</span>
            </div>
          </div>
        )}
        {toast.visible && (
          <div className={`queue-notice-card queue-notice-toast ${toast.exiting ? 'queue-notice-exit' : ''}`} style={{ backgroundColor: '#f97316' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <i className="bi bi-clipboard-check" />
              <span>{toast.message}</span>
            </div>
          </div>
        )}
      </div>
      <style>{`
        .queue-notice-container .queue-notice-card {
          min-width: 260px;
          max-width: 340px;
          color: #fff;
          padding: 10px 16px;
          border-radius: 8px;
          box-shadow: 0 4px 16px rgba(0,0,0,0.2);
          margin-bottom: 8px;
          pointer-events: auto;
          font-size: 0.9rem;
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
        .equipamentos-content .table,
        .equipamentos-content table,
        .equipamentos-content tbody,
        .equipamentos-content td,
        .equipamentos-content th,
        .equipamentos-content .badge,
        .equipamentos-content .btn,
        .equipamentos-content .btn-group,
        .equipamentos-content .form-control,
        .equipamentos-content .form-select,
        .equipamentos-content .form-label,
        .equipamentos-content .stat-card,
        .equipamentos-content .stat-label,
        .equipamentos-content .stat-number,
        .equipamentos-content .subtitle,
        .equipamentos-content .text-muted,
        .equipamentos-content .card-body {
          font-size: 0.92em;
        }
        .equipamentos-content code {
          font-size: inherit;
        }
      `}</style>
    </div>
  );
}
