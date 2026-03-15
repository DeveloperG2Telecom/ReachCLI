/**
 * Context de monitoramento.
 * Os dados exibidos vêm do backend (fonte única) para garantir exibição igual em todos os clientes.
 */
import React, { createContext, useContext, useState, useCallback, useRef } from 'react';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';
import { getEquipamentosParaMonitorar } from '../utils/equipments';
import { useEquipments } from './EquipmentsContext';

function _isErroSemInternet(e) {
  if (!e) return false;
  const msg = String(e.message || '').toLowerCase();
  const name = String(e.name || '').toLowerCase();
  return (
    name === 'typeerror' ||
    msg.includes('failed to fetch') ||
    msg.includes('network error') ||
    msg.includes('networkrequestfailed') ||
    msg.includes('load failed')
  );
}

const MonitoringContext = createContext(null);

export function MonitoringProvider({ children }) {
  const { equipments, updateFromMonitoramento } = useEquipments();
  const [monitorando, setMonitorando] = useState(false);
  const [modo, setModo] = useState('ping');
  const [intervalo, setIntervalo] = useState(60);
  const [progressText, setProgressText] = useState('');
  const [ultimaColetaAt, setUltimaColetaAt] = useState(0);
  const [countdownSegundos, setCountdownSegundos] = useState(0);
  const [modalSemInternet, setModalSemInternet] = useState(false);
  const ignorarSemInternetRef = useRef(false);
  const lastTelemetriaAtRef = useRef(0);
  const statusAnteriorRef = useRef({});
  const ciclosCompletadosRef = useRef(0);
  const intervalRef = useRef(null);
  const countdownRef = useRef(null);
  const modoRef = useRef('ping');
  const intervaloRef = useRef(60);
  const executarCicloRef = useRef(() => {});
  modoRef.current = modo;
  intervaloRef.current = intervalo;

  const executarCiclo = useCallback(async () => {
    const modoAtual = modoRef.current;
    const eqs = getEquipamentosParaMonitorar(equipments);
    if (!eqs.length) return;

    if (ciclosCompletadosRef.current === 0) {
      eqs.forEach((e) => {
        if (e.id != null && e.status) {
          statusAnteriorRef.current[e.id] = e.status;
        }
      });
    }

    setProgressText('Pingando...');
    const novosOffline = [];
    const novosOnline = [];

    try {
      const data = await fetchAPI(api.monitorarLote(), {
        method: 'POST',
        body: JSON.stringify({ equipamentos: eqs }),
      });
      const resultados = data?.resultados || [];
      const map = new Map(equipments.map((e) => [e.id, { ...e }]));
      resultados.forEach((r) => {
        const existing = map.get(r.id);
        if (existing) {
          const prev = statusAnteriorRef.current[r.id];
          if (r.status === 'Offline' && prev === 'Online') {
            novosOffline.push({ nome: existing.nome, ip: existing.ip });
          }
          if (r.status === 'Online' && prev === 'Offline') {
            novosOnline.push({ nome: existing.nome, ip: existing.ip });
          }
          statusAnteriorRef.current[r.id] = r.status;
          map.set(r.id, {
            ...existing,
            status: r.status,
            latencia: r.latencia,
            ultima_verificacao: r.ultima_verificacao,
          });
        }
      });
    if (modoAtual === 'completo') {
        const agora = Date.now();
        const deveColetarTelemetria = (agora - lastTelemetriaAtRef.current) >= (5 * 60 * 1000);
        if (!deveColetarTelemetria) {
          setProgressText('Pingando...');
        }
        if (deveColetarTelemetria) {
          setProgressText('Coletando telemetria...');
        try {
          const telemetria = await fetchAPI(api.telemetriaColetarTodos(), {
            method: 'POST',
            body: JSON.stringify({}),
          });
          (telemetria?.resultados || []).forEach((t) => {
            const existing = map.get(t.equipamento);
            if (existing) {
              map.set(t.equipamento, {
                ...existing,
                cpu: t.cpu,
                temperatura: t.temperatura,
                memoria: t.memoria,
                uptime: t.uptime,
              });
            }
          });
          lastTelemetriaAtRef.current = Date.now();
        } catch (_) {}
        }
      }
      updateFromMonitoramento(Array.from(map.values()));
      setUltimaColetaAt(Date.now());

      setProgressText(
        `${resultados.length}/${eqs.length} (${(data?.tempo_execucao || 0).toFixed(1)}s)`
      );
      ciclosCompletadosRef.current += 1;
      if (novosOffline.length > 0) {
        window.dispatchEvent(
          new CustomEvent('monitoramento-novos-offline', { detail: novosOffline })
        );
        const audio = document.getElementById('alertaOfflineGlobal');
        if (audio) {
          audio.currentTime = 0;
          audio.play().catch((e) => console.warn('[ReachCLI] Som offline bloqueado:', e.message));
        }
      }
      if (novosOnline.length > 0) {
        window.dispatchEvent(
          new CustomEvent('monitoramento-novos-online', { detail: novosOnline })
        );
      }
    } catch (e) {
      setProgressText('Erro!');
      if (_isErroSemInternet(e) && !ignorarSemInternetRef.current) {
        setModalSemInternet(true);
      }
    }
  }, [equipments, updateFromMonitoramento]);

  executarCicloRef.current = executarCiclo;

  const iniciarComModo = useCallback((modoEscolhido, intervaloSeg = 60) => {
    ignorarSemInternetRef.current = false;
    ciclosCompletadosRef.current = 0;
    setModo(modoEscolhido);
    modoRef.current = modoEscolhido;
    setIntervalo(intervaloSeg);
    intervaloRef.current = intervaloSeg;
    setMonitorando(true);
    setCountdownSegundos(intervaloSeg);
    setProgressText('Iniciando...');

    if (intervalRef.current) clearInterval(intervalRef.current);
    executarCicloRef.current();
    intervalRef.current = setInterval(() => {
      executarCicloRef.current();
      setCountdownSegundos(intervaloSeg);
    }, intervaloSeg * 1000);

    if (countdownRef.current) clearInterval(countdownRef.current);
    countdownRef.current = setInterval(() => {
      setCountdownSegundos((prev) => {
        if (prev <= 1) return intervaloSeg;
        return prev - 1;
      });
    }, 1000);
  }, [executarCiclo]);

  const parar = useCallback(() => {
    setMonitorando(false);
    setProgressText('');
    setCountdownSegundos(0);
    setModalSemInternet(false);
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
    if (countdownRef.current) {
      clearInterval(countdownRef.current);
      countdownRef.current = null;
    }
  }, []);

  const setIntervaloValue = useCallback((v) => {
    setIntervalo(v);
    intervaloRef.current = v;
  }, []);

  const handleSemInternetContinuar = useCallback(() => {
    ignorarSemInternetRef.current = true;
    setModalSemInternet(false);
  }, []);

  const handleSemInternetParar = useCallback(() => {
    parar();
  }, [parar]);

  return (
    <MonitoringContext.Provider
      value={{
        monitorando,
        modo,
        intervalo,
        progressText,
        countdownSegundos,
        ultimaColetaAt,
        iniciarComModo,
        parar,
        setIntervalo: setIntervaloValue,
      }}
    >
      {children}
      {modalSemInternet && (
        <div className="modal fade show d-block" style={{ backgroundColor: 'rgba(0,0,0,0.6)', zIndex: 9999 }} tabIndex={-1}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header border-warning">
                <h5 className="modal-title text-warning">
                  <i className="bi bi-wifi-off me-2"></i> Sem acesso à internet
                </h5>
              </div>
              <div className="modal-body">
                <p className="mb-0">
                  Não foi possível conectar ao servidor. O monitoramento precisa de internet para funcionar.
                </p>
              </div>
              <div className="modal-footer">
                <button type="button" className="btn btn-secondary" onClick={handleSemInternetParar}>
                  <i className="bi bi-stop-circle me-1"></i> Parar monitoramento
                </button>
                <button type="button" className="btn btn-warning" onClick={handleSemInternetContinuar}>
                  <i className="bi bi-arrow-right-circle me-1"></i> Continuar desse mesmo jeito
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </MonitoringContext.Provider>
  );
}

export function useMonitoring() {
  return useContext(MonitoringContext);
}
