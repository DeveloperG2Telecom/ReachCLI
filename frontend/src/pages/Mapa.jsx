import React, { useState, useEffect, useRef, useCallback } from 'react';
import L from 'leaflet';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';

// Plugin de clusters espera L global
if (typeof window !== 'undefined') window.L = L;
import 'leaflet/dist/leaflet.css';
import 'leaflet.markercluster/dist/MarkerCluster.css';
import 'leaflet.markercluster/dist/MarkerCluster.Default.css';
import 'leaflet.markercluster/dist/leaflet.markercluster.js';

function applyJitterForDuplicates(list) {
  const byKey = new Map();
  for (const eq of list) {
    const k = eq.latitude.toFixed(6) + ',' + eq.longitude.toFixed(6);
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(eq);
  }
  const out = [];
  const jitter = 0.00008;
  for (const group of byKey.values()) {
    if (group.length === 1) {
      out.push({ ...group[0], _lat: group[0].latitude, _lng: group[0].longitude });
      continue;
    }
    group.forEach((eq, i) => {
      const angle = (i / group.length) * 2 * Math.PI;
      out.push({
        ...eq,
        _lat: eq.latitude + Math.cos(angle) * jitter,
        _lng: eq.longitude + Math.sin(angle) * jitter,
      });
    });
  }
  return out;
}

function escapeHtml(s) {
  if (s == null) return '';
  const div = document.createElement('div');
  div.textContent = String(s);
  return div.innerHTML;
}

function createPopupContent(eq) {
  const nome = escapeHtml(eq.nome || 'Sem nome');
  const ip = eq.ip ? '<div>IP: ' + escapeHtml(eq.ip) + '</div>' : '';
  const cat = eq.categoria ? '<div><span class="text-muted small">' + escapeHtml(eq.categoria) + '</span></div>' : '';
  return (
    '<div class="popup-equipamento">' +
    '<strong>' + nome + '</strong>' +
    ip +
    cat +
    '</div>'
  );
}

const VIEW_CENTER = [-14.235, -51.9253];
const VIEW_ZOOM = 4;

export default function Mapa() {
  const [equipamentos, setEquipamentos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [localizarId, setLocalizarId] = useState('');
  const mapRef = useRef(null);
  const mapInstance = useRef(null);
  const clusterGroupRef = useRef(null);
  const markersByIdRef = useRef(new Map());

  const recarregar = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    else setRefreshing(true);
    try {
      const data = await fetchAPI(api.mapaEquipamentos(), { showLoading: false });
      const list = Array.isArray(data) ? data : [];
      setEquipamentos(list.filter(e => e.latitude && e.longitude));
    } catch (e) {
      setEquipamentos([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    recarregar();
  }, [recarregar]);

  // Construir mapa e camada de clusters
  useEffect(() => {
    if (!mapRef.current) return;
    if (mapInstance.current) {
      mapInstance.current.remove();
      mapInstance.current = null;
      clusterGroupRef.current = null;
      markersByIdRef.current.clear();
    }
    const map = L.map(mapRef.current, { preferCanvas: true }).setView(VIEW_CENTER, VIEW_ZOOM);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap',
    }).addTo(map);
    const clusterGroup = L.markerClusterGroup({
      chunkedLoading: true,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      maxClusterRadius: 50,
    });
    map.addLayer(clusterGroup);
    mapInstance.current = map;
    clusterGroupRef.current = clusterGroup;
    return () => {
      map.remove();
      mapInstance.current = null;
      clusterGroupRef.current = null;
      markersByIdRef.current.clear();
    };
  }, []);

  // Atualizar marcadores quando equipamentos ou loading mudam
  useEffect(() => {
    if (loading || !mapInstance.current || !clusterGroupRef.current) return;
    const clusterGroup = clusterGroupRef.current;
    const markersById = markersByIdRef.current;
    clusterGroup.clearLayers();
    markersById.clear();
    const withJitter = applyJitterForDuplicates(equipamentos);
    for (const eq of withJitter) {
      const lat = eq._lat ?? eq.latitude;
      const lng = eq._lng ?? eq.longitude;
      const m = L.marker([lat, lng]).bindPopup(createPopupContent(eq));
      clusterGroup.addLayer(m);
      if (eq.id != null) markersById.set(String(eq.id), m);
    }
    if (equipamentos.length > 0) {
      const layers = clusterGroup.getLayers();
      const g = L.featureGroup(layers);
      mapInstance.current.fitBounds(g.getBounds().pad(0.08));
    } else {
      mapInstance.current.setView(VIEW_CENTER, VIEW_ZOOM);
    }
  }, [loading, equipamentos]);

  // Localizar equipamento (select ou "Ver todos")
  useEffect(() => {
    if (!localizarId || !mapInstance.current || !clusterGroupRef.current) return;
    const markersById = markersByIdRef.current;
    const clusterGroup = clusterGroupRef.current;
    const m = markersById.get(String(localizarId));
    if (!m) {
      if (clusterGroup.getLayers().length > 0) {
        const g = L.featureGroup(clusterGroup.getLayers());
        mapInstance.current.fitBounds(g.getBounds().pad(0.08));
      }
      return;
    }
    clusterGroup.zoomToShowLayer(m, () => {
      mapInstance.current.flyTo(m.getLatLng(), 16, { duration: 0.4 });
      m.openPopup();
    });
  }, [localizarId]);

  const fitAllMarkers = useCallback(() => {
    setLocalizarId('');
    if (!mapInstance.current || !clusterGroupRef.current) return;
    const clusterGroup = clusterGroupRef.current;
    const layers = clusterGroup.getLayers();
    if (layers.length === 0) {
      mapInstance.current.setView(VIEW_CENTER, VIEW_ZOOM);
      return;
    }
    const g = L.featureGroup(layers);
    mapInstance.current.fitBounds(g.getBounds().pad(0.08));
  }, []);

  const equipamentosOrdenados = [...equipamentos].sort((a, b) =>
    (a.nome || '').localeCompare(b.nome || '')
  );

  return (
    <div>
      {/* Header compacto */}
      <div className="page-header py-2">
        <div>
          <h4 className="mb-0 fw-bold">
            <i className="bi bi-geo-alt me-2"></i> Mapa
          </h4>
          <p className="subtitle mb-0 small text-muted">
            Localização dos equipamentos com coordenadas cadastradas.
          </p>
        </div>
      </div>

      {/* Toolbar igual ao HTML */}
      <div className="card mb-3">
        <div className="card-body py-2">
          <div className="d-flex flex-wrap align-items-center gap-2">
            <label htmlFor="select-localizar" className="form-label mb-0 text-muted small">
              <i className="bi bi-search"></i> Localizar:
            </label>
            <select
              id="select-localizar"
              className="form-select form-select-sm"
              style={{ maxWidth: 280 }}
              value={localizarId}
              onChange={e => {
                const v = e.target.value;
                if (v === '') fitAllMarkers();
                else setLocalizarId(v);
              }}
            >
              <option value="">— Ver todos —</option>
              {equipamentosOrdenados.map(eq => (
                <option key={eq.id} value={eq.id}>
                  {eq.nome || 'Sem nome'}
                  {eq.ip ? ` (${eq.ip})` : ''}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-outline-primary btn-sm"
              title="Exibir todos no mapa"
              onClick={fitAllMarkers}
            >
              <i className="bi bi-globe"></i> Ver todos
            </button>
            <button
              type="button"
              className="btn btn-outline-secondary btn-sm"
              title="Recarregar equipamentos"
              onClick={() => recarregar(true)}
              disabled={loading || refreshing}
            >
              {loading || refreshing ? (
                <span className="spinner-border spinner-border-sm me-1"></span>
              ) : (
                <i className="bi bi-arrow-clockwise me-1"></i>
              )}
              Atualizar
            </button>
            <span className="text-muted small ms-auto">
              {equipamentos.length === 0
                ? 'Nenhum equipamento com coordenadas.'
                : `${equipamentos.length} equipamento(s) no mapa.`}
            </span>
          </div>
        </div>
      </div>

      {/* Card do mapa */}
      <div className="card">
        <div className="card-body p-0 position-relative">
          <div
            ref={mapRef}
            id="mapa-container"
            style={{
              height: 'calc(100vh - 220px)',
              minHeight: 400,
              borderRadius: 10,
              border: '1px solid #e9ecef',
              background: '#eef2f4',
            }}
          />
          {loading && (
            <div className="position-absolute top-50 start-50 translate-middle text-muted">
              <div className="spinner-border" role="status"></div>
              <div className="mt-2 small">Carregando mapa...</div>
            </div>
          )}
        </div>
      </div>

      <style>{`
        .leaflet-popup-content { margin: 10px 14px; min-width: 160px; }
        .popup-equipamento { font-size: 0.875rem; }
        .popup-equipamento strong { display: block; margin-bottom: 4px; }
        .leaflet-marker-icon.leaflet-interactive { cursor: pointer; }
      `}</style>
    </div>
  );
}
