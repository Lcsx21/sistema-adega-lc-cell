export class ApiError extends Error {
  constructor(status, data) {
    super(data?.error || `Erro ${status}`);
    this.status = status;
    this.data = data || {};
  }
}

let onUnauthorized = () => {};
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

async function request(method, url, body, { raw = false } = {}) {
  const opts = { method, headers: { 'X-Requested-With': 'gestao-bebidas' }, credentials: 'same-origin' };
  if (body instanceof Blob || body instanceof ArrayBuffer) {
    opts.body = body;
    opts.headers['Content-Type'] = 'application/octet-stream';
  } else if (body !== undefined) {
    opts.body = JSON.stringify(body);
    opts.headers['Content-Type'] = 'application/json';
  }
  let res;
  try {
    res = await fetch(url, opts);
  } catch {
    throw new ApiError(0, { error: 'Sem conexão com o servidor.' });
  }
  if (raw && res.ok) return res;
  const data = (res.headers.get('content-type') || '').includes('json') ? await res.json() : null;
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) onUnauthorized();
    throw new ApiError(res.status, data);
  }
  return data;
}

const qs = params => {
  const p = Object.entries(params || {}).filter(([, v]) => v !== '' && v !== null && v !== undefined);
  return p.length ? '?' + new URLSearchParams(p).toString() : '';
};

export const api = {
  get: (url, params) => request('GET', url + qs(params)),
  post: (url, body) => request('POST', url, body ?? {}),
  put: (url, body) => request('PUT', url, body ?? {}),
  del: url => request('DELETE', url),
  upload: (url, blob) => request('POST', url, blob),
  qs,
  /** Baixa um arquivo gerado pelo servidor (PDF, Excel, backup). */
  async download(url, params) {
    const res = await request('GET', url + qs(params), undefined, { raw: true });
    const disp = res.headers.get('content-disposition') || '';
    const name = (disp.match(/filename="?([^";]+)"?/) || [])[1] || 'arquivo';
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  },
};
