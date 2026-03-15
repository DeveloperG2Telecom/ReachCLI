import { getCookie } from '../utils/cookies';

/** Fetch com timeout opcional (ms). Retorna reject se estourar o tempo. */
export async function fetchWithTimeout(url, options = {}, timeoutMs = 0) {
  if (timeoutMs <= 0) {
    return fetch(url, options);
  }
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    clearTimeout(id);
    return res;
  } catch (e) {
    clearTimeout(id);
    throw e;
  }
}

/** Fetch com CSRF, credentials e tratamento de erros. options.timeout = ms para abortar após o tempo. */
export async function fetchAPI(url, options = {}) {
  const { timeout, ...restOptions } = options;
  const csrftoken = getCookie('csrftoken');
  const headers = {
    'Content-Type': 'application/json',
    ...restOptions.headers,
  };
  if (csrftoken && ['POST', 'PUT', 'DELETE', 'PATCH'].includes((restOptions.method || 'GET').toUpperCase())) {
    headers['X-CSRFToken'] = csrftoken;
  }

  const fetchFn = timeout > 0
    ? () => fetchWithTimeout(url, { ...restOptions, headers, credentials: 'include' }, timeout)
    : () => fetch(url, { ...restOptions, headers, credentials: 'include' });
  const res = await fetchFn();

  if (!res.ok) {
    if (res.status === 503) return { error: 'Banco de dados indisponível' };
    const err = new Error(`HTTP ${res.status}`);
    try {
      err.data = await res.json();
    } catch (_) {}
    throw err;
  }
  if (res.status === 204) return null;
  return res.json();
}
