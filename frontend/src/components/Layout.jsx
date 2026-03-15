import React, { useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import Navbar from './Navbar';
import { useTheme } from '../context/ThemeContext';
import { useLoading } from './LoadingOverlay';

export default function Layout() {
  const theme = useTheme();
  const loading = useLoading();
  useEffect(() => {
    const unlockAudio = () => {
      const audio = document.getElementById('alertaOfflineGlobal');
      if (audio) {
        const playPromise = audio.play();
        if (playPromise && typeof playPromise.then === 'function') {
          playPromise
            .then(() => {
              audio.pause();
              audio.currentTime = 0;
            })
            .catch(() => {});
        }
      }
    };
    document.addEventListener('click', unlockAudio, { once: true });
    document.addEventListener('touchstart', unlockAudio, { once: true });
    return () => {
      document.removeEventListener('click', unlockAudio);
      document.removeEventListener('touchstart', unlockAudio);
    };
  }, []);

  return (
    <div style={{
      minHeight: '100vh',
      backgroundColor: theme.corFundo,
      color: theme.corFonte,
    }}>
      <style>{`
        main.app-content {
          font-size: 85%;
        }
        main.app-content h1,
        main.app-content h2,
        main.app-content h3,
        main.app-content h4,
        main.app-content h5,
        main.app-content h6 {
          font-size: revert;
        }
      `}</style>
      <Navbar />
      <main className="container-fluid mt-3 mb-4 app-content">
        <Outlet />
      </main>
      {loading?.visible && (
        <div className="position-fixed top-0 start-0 w-100 h-100 d-flex align-items-center justify-content-center" style={{ backgroundColor: 'rgba(0,0,0,0.7)', zIndex: 9999, transition: 'opacity 0.3s ease' }}>
          <div className="text-center text-white" style={{
            background: 'linear-gradient(145deg, rgba(255,255,255,0.12) 0%, rgba(255,255,255,0.05) 100%)',
            backdropFilter: 'blur(12px)',
            borderRadius: 16,
            padding: '2rem 2.5rem',
            boxShadow: '0 8px 32px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.15)',
            border: '1px solid rgba(255,255,255,0.2)',
            maxWidth: 320,
          }}>
            {loading.message?.toLowerCase().includes('deslig') ? (
              <>
                <div style={{ fontSize: '3rem', marginBottom: '1rem', animation: 'shutdown-pulse 1.5s ease-in-out infinite' }}>
                  <i className="bi bi-power" style={{ color: '#ff6b6b' }}></i>
                </div>
                <div style={{ fontSize: '1.25rem', fontWeight: 600, marginBottom: '0.5rem' }}>Desligando</div>
                <div style={{ fontSize: '0.875rem', opacity: 0.85 }}>Encerrando todos os serviços...</div>
                <div className="mt-3">
                  <div className="spinner-border spinner-border-sm text-light" role="status" style={{ opacity: 0.9 }}>
                    <span className="visually-hidden">Aguarde</span>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="spinner-border mb-3" role="status" style={{ width: '2.5rem', height: '2.5rem' }}></div>
                <div style={{ fontSize: '1rem', fontWeight: 500 }}>{loading.message}</div>
              </>
            )}
          </div>
          <style>{`
            @keyframes shutdown-pulse {
              0%, 100% { opacity: 0.7; transform: scale(1); }
              50% { opacity: 1; transform: scale(1.05); }
            }
          `}</style>
        </div>
      )}
    </div>
  );
}
