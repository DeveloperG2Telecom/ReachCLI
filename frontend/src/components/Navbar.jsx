import React, { useState, useRef, useEffect } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useMonitoring } from '../context/MonitoringContext';
import { useLoading } from './LoadingOverlay';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';

export default function Navbar() {
  const theme = useTheme();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const { monitorando, progressText, parar } = useMonitoring();
  const { show: showLoading, hide: hideLoading } = useLoading();
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);

  useEffect(() => {
    const h = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) setDropdownOpen(false);
    };
    document.addEventListener('click', h);
    return () => document.removeEventListener('click', h);
  }, []);

  const handleDesligarServidor = async () => {
    showLoading('Desligando');
    try {
      await fetchAPI(api.shutdown(), {
        method: 'POST',
        body: JSON.stringify({}),
        showLoading: false,
      });
    } catch (_) {}
    hideLoading();
    setTimeout(() => {
      try {
        window.close();
      } catch (_) {}
      if (!window.closed) {
        navigate('/login/', { replace: true });
        window.location.reload();
      }
    }, 800);
  };

  const navStyle = {
    backgroundColor: theme.corCabecalho,
    color: '#fff',
    fontSize: '0.8rem',
  };

  return (
    <nav className="navbar navbar-expand-lg navbar-dark shadow-sm" style={navStyle}>
      <style>{`
        .badge-orange {
          background-color: #eb8300;
          color: #fff;
        }
        .navbar-brand {
          font-size: 1rem;
        }
        .navbar .nav-link.active {
          background-color: rgba(255, 255, 255, 0.18);
          border: 1px solid rgba(255, 255, 255, 0.35);
          border-radius: 999px;
          padding: 0.25rem 0.65rem;
        }
      `}</style>
      <div className="container-fluid">
        <NavLink className="navbar-brand d-flex align-items-center" to="/">
          <i className="bi bi-wifi me-2" style={{ fontSize: '1.4rem' }}></i>
          <span className="fw-bold">ReachCLI</span>
        </NavLink>
        <button className="navbar-toggler" type="button" data-bs-toggle="collapse" data-bs-target="#navbarNav" aria-controls="navbarNav" aria-expanded="false" aria-label="Toggle navigation">
          <span className="navbar-toggler-icon"></span>
        </button>
        <div className="collapse navbar-collapse" id="navbarNav">
          <ul className="navbar-nav me-auto mb-2 mb-lg-0">
            <li className="nav-item">
              <NavLink className={({ isActive }) => "nav-link" + (isActive ? " active" : "")} to="/" end><i className="bi bi-speedometer2 me-1"></i> Dashboard</NavLink>
            </li>
            <li className="nav-item">
              <NavLink className={({ isActive }) => "nav-link" + (isActive ? " active" : "")} to="/monitoramento"><i className="bi bi-hdd-network me-1"></i> Monitoramento</NavLink>
            </li>
            <li className="nav-item">
              <NavLink className={({ isActive }) => "nav-link" + (isActive ? " active" : "")} to="/equipamentos"><i className="bi bi-hdd-stack me-1"></i> Equipamentos</NavLink>
            </li>
            <li className="nav-item">
              <NavLink className={({ isActive }) => "nav-link" + (isActive ? " active" : "")} to="/http-https"><i className="bi bi-globe me-1"></i> HTTP/HTTPS</NavLink>
            </li>
            <li className="nav-item">
              <NavLink className={({ isActive }) => "nav-link" + (isActive ? " active" : "")} to="/dns"><i className="bi bi-diagram-3 me-1"></i> DNS</NavLink>
            </li>
            <li className="nav-item">
              <NavLink className={({ isActive }) => "nav-link" + (isActive ? " active" : "")} to="/teste-snmp"><i className="bi bi-cpu me-1"></i> Teste SNMP</NavLink>
            </li>
            <li className="nav-item">
              <NavLink className={({ isActive }) => "nav-link" + (isActive ? " active" : "")} to="/relatorios"><i className="bi bi-file-text me-1"></i> Relatórios</NavLink>
            </li>
            <li className="nav-item">
              <NavLink className={({ isActive }) => "nav-link" + (isActive ? " active" : "")} to="/alertas"><i className="bi bi-bell me-1"></i> Alertas</NavLink>
            </li>
            <li className="nav-item">
              <NavLink className={({ isActive }) => "nav-link" + (isActive ? " active" : "")} to="/mapa"><i className="bi bi-geo-alt me-1"></i> Mapa</NavLink>
            </li>
          </ul>
          <div className="d-flex align-items-center">
            {monitorando && (
              <div className="d-flex align-items-center me-3">
                <span className="badge badge-orange" title="Monitoramento ativo em background">
                  <i className="bi bi-broadcast-pin me-1"></i> {progressText || 'Monitorando...'}
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-outline-light ms-1 py-0 px-1"
                  title="Parar monitoramento"
                  onClick={parar}
                  aria-label="Parar monitoramento"
                >
                  <i className="bi bi-stop-fill"></i>
                </button>
              </div>
            )}
            <div className="dropdown position-relative" ref={dropdownRef}>
              <button
                className="btn btn-link nav-link text-decoration-none d-flex align-items-center py-0 px-2"
                type="button"
                aria-expanded={dropdownOpen}
                aria-haspopup="true"
                onClick={(e) => { e.stopPropagation(); setDropdownOpen(!dropdownOpen); }}
                style={{ color: 'rgba(255,255,255,0.9)' }}
              >
                <i className="bi bi-person-circle me-1"></i>
                {user?.username || 'Usuário'}
                <i className="bi bi-chevron-down ms-1 small" style={{ transition: 'transform 0.2s', transform: dropdownOpen ? 'rotate(180deg)' : 'rotate(0deg)' }}></i>
              </button>
              {dropdownOpen && (
              <ul className="dropdown-menu dropdown-menu-end show" style={{ position: 'absolute', right: 0, left: 'auto', zIndex: 1050, marginTop: '0.25rem' }}>
                <li>
                  <NavLink className="dropdown-item" to="/configuracoes" onClick={() => setDropdownOpen(false)}>
                    <i className="bi bi-gear me-2"></i> Configurações
                  </NavLink>
                </li>
                <li>
                  <button type="button" className="dropdown-item" onClick={() => { setDropdownOpen(false); logout(); }}>
                    <i className="bi bi-box-arrow-right me-2"></i> Logout
                  </button>
                </li>
                <li><hr className="dropdown-divider" /></li>
                <li>
                  <button type="button" className="dropdown-item text-danger" onClick={() => { setDropdownOpen(false); handleDesligarServidor(); }}>
                    <i className="bi bi-power me-2"></i> Desligar o servidor
                  </button>
                </li>
              </ul>
              )}
            </div>
          </div>
        </div>
      </div>
    </nav>
  );
}
