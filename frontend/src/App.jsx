import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { ThemeProvider } from './context/ThemeContext';
import { EquipmentsProvider } from './context/EquipmentsContext';
import { MonitoringProvider } from './context/MonitoringContext';
import { LoadingProvider } from './components/LoadingOverlay';
import Layout from './components/Layout';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const Monitoramento = lazy(() => import('./pages/Monitoramento'));
const Equipamentos = lazy(() => import('./pages/Equipamentos'));
const Alertas = lazy(() => import('./pages/Alertas'));
const Mapa = lazy(() => import('./pages/Mapa'));
const Relatorios = lazy(() => import('./pages/Relatorios'));
const Configuracoes = lazy(() => import('./pages/Configuracoes'));
const TesteSnmp = lazy(() => import('./pages/TesteSnmp'));
const HttpHttps = lazy(() => import('./pages/HttpHttps'));
const Dns = lazy(() => import('./pages/Dns'));
const Realtime = lazy(() => import('./pages/Realtime'));
const PopPingOrdem = lazy(() => import('./pages/PopPingOrdem'));

function PageLoader() {
  return (
    <div className="d-flex justify-content-center align-items-center py-5">
      <div className="spinner-border text-primary" role="status"><span className="visually-hidden">Carregando...</span></div>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter basename="/">
      <AuthProvider>
        <ThemeProvider>
          <EquipmentsProvider>
            <MonitoringProvider>
            <LoadingProvider>
              <Suspense fallback={<PageLoader />}>
              <Routes>
                <Route path="/" element={<Layout />}>
                  <Route index element={<Dashboard />} />
                  <Route path="dashboard" element={<Navigate to="/" replace />} />
                  <Route path="monitoramento" element={<Monitoramento />} />
                  <Route path="equipamentos" element={<Equipamentos />} />
                  <Route path="alertas" element={<Alertas />} />
                  <Route path="mapa" element={<Mapa />} />
                  <Route path="relatorios" element={<Relatorios />} />
                  <Route path="configuracoes" element={<Configuracoes />} />
                  <Route path="teste-snmp" element={<TesteSnmp />} />
                  <Route path="http-https" element={<HttpHttps />} />
                  <Route path="dns" element={<Dns />} />
                  <Route path="realtime" element={<Realtime />} />
                  <Route path="pop-ping/:popId" element={<PopPingOrdem />} />
                </Route>
              </Routes>
              </Suspense>
            </LoadingProvider>
            </MonitoringProvider>
          </EquipmentsProvider>
        </ThemeProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
