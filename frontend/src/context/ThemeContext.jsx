import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { fetchAPI } from '../api/client';
import { api } from '../api/endpoints';

const DEFAULTS = { corCabecalho: '#eb8300', corFundo: '#f8f9fa', corFonte: '#212529' };

const ThemeContext = createContext({
  ...DEFAULTS,
  refreshTheme: () => {},
});

export function ThemeProvider({ children }) {
  const [theme, setTheme] = useState(DEFAULTS);

  const refreshTheme = useCallback(() => {
    fetchAPI(api.configCores(), { showLoading: false })
      .then(data => {
        if (data && !data.error) {
          setTheme({
            corCabecalho: data.cor_cabecalho || DEFAULTS.corCabecalho,
            corFundo: data.cor_fundo || DEFAULTS.corFundo,
            corFonte: data.cor_fonte || DEFAULTS.corFonte,
          });
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshTheme();
  }, [refreshTheme]);

  return (
    <ThemeContext.Provider value={{ ...theme, refreshTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
