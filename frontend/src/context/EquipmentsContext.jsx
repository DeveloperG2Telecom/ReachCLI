import React, { createContext, useContext, useState, useCallback, useRef, useEffect } from 'react';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';

const EquipmentsContext = createContext(null);

export function EquipmentsProvider({ children }) {
  const [equipments, setEquipments] = useState([]);
  const [equipmentsLista, setEquipmentsLista] = useState([]);
  const [loading, setLoading] = useState(false);
  const equipmentsRef = useRef([]);
  equipmentsRef.current = equipments;

  const versaoRef = useRef(null);

  const loadEquipments = useCallback(async (forceRefresh = false) => {
    if (!forceRefresh && equipmentsRef.current.length > 0) return equipmentsRef.current;
    setLoading(true);
    try {
      const data = await fetchAPI(api.equipamentosMonitoramento(), { showLoading: false });
      const list = data?.results || (Array.isArray(data) ? data : []);
      setEquipments(list);
      equipmentsRef.current = list;
      if (data?.versao != null) versaoRef.current = data.versao;
      return list;
    } catch (e) {
      return [];
    } finally {
      setLoading(false);
    }
  }, []);

  const loadEquipmentsLista = useCallback(async () => {
    try {
      const data = await fetchAPI(api.equipamentosLista(), { showLoading: false });
      const list = data?.results || (Array.isArray(data) ? data : []);
      setEquipmentsLista(list);
      if (data?.versao != null) versaoRef.current = data.versao;
      return list;
    } catch (e) {
      return [];
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const syncFromSupabase = async () => {
      try {
        await fetchAPI(api.recarregarSupabase(), {
          method: 'POST',
          body: JSON.stringify({}),
          showLoading: false,
        });
      } catch (_) {}
      if (!cancelled) {
        loadEquipments(true);
        loadEquipmentsLista();
      }
    };
    syncFromSupabase();
    return () => { cancelled = true; };
  }, [loadEquipments, loadEquipmentsLista]);

  useEffect(() => {
    const pollVersao = async () => {
      if (document.hidden) return;
      try {
        const data = await fetchAPI(api.versaoBanco(), { showLoading: false });
        const v = data?.versao;
        if (v != null && versaoRef.current != null && v !== versaoRef.current) {
          loadEquipments(true);
          loadEquipmentsLista();
        }
      } catch (_) {}
    };
    const id = setInterval(pollVersao, 10000);
    return () => clearInterval(id);
  }, [loadEquipments, loadEquipmentsLista]);

  const updateFromMonitoramento = useCallback((novos) => {
    if (!novos?.length) return;
    setEquipments(prev => {
      const map = new Map(prev.map(e => [e.id, { ...e }]));
      novos.forEach(n => {
        const existing = map.get(n.id);
        if (existing) {
          map.set(n.id, { ...existing, ...n });
        } else {
          map.set(n.id, n);
        }
      });
      return Array.from(map.values());
    });
  }, []);

  return (
    <EquipmentsContext.Provider value={{
      equipments,
      equipmentsLista,
      loading,
      loadEquipments,
      loadEquipmentsLista,
      updateFromMonitoramento,
      setEquipments,
      setEquipmentsLista,
    }}>
      {children}
    </EquipmentsContext.Provider>
  );
}

export function useEquipments() {
  return useContext(EquipmentsContext);
}
