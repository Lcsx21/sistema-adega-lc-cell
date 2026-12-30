export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

const pad = n => String(n).padStart(2, '0');

/** Data/hora local no formato 'YYYY-MM-DD HH:MM:SS'. */
export function nowLocal(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export function todayLocal(d = new Date()) {
  return nowLocal(d).slice(0, 10);
}

/** Normaliza datas vindas de inputs (date / datetime-local). */
export function normDateTime(v, fallback = nowLocal()) {
  if (!v) return fallback;
  const s = String(v).trim().replace('T', ' ');
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s} ${nowLocal().slice(11)}`;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s)) return `${s}:00`;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) return s;
  throw new HttpError(400, 'Data inválida.');
}
export function normDate(v, fallback = todayLocal()) {
  if (!v) return fallback;
  const s = String(v).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) throw new HttpError(400, 'Data inválida.');
  return s;
}

export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const round4 = n => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;

export function num(v, field, { min = 0, allowZero = true } = {}) {
  const n = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  if (v === '' || v === null || v === undefined || !Number.isFinite(n)) throw new HttpError(400, `${field}: informe um número válido.`);
  if (n < min || (!allowZero && n === 0)) throw new HttpError(400, `${field}: valor deve ser ${allowZero ? 'maior ou igual a' : 'maior que'} ${min}.`);
  return n;
}
export function int(v, field, opts) {
  const n = num(v, field, opts);
  if (!Number.isInteger(n)) throw new HttpError(400, `${field}: informe um número inteiro.`);
  return n;
}
export function str(v, field, { required = false, max = 500 } = {}) {
  const s = v === undefined || v === null ? '' : String(v).trim();
  if (required && !s) throw new HttpError(400, `${field} é obrigatório.`);
  if (s.length > max) throw new HttpError(400, `${field}: máximo de ${max} caracteres.`);
  return s || null;
}

/** Intervalo de datas a partir da query (?from=YYYY-MM-DD&to=YYYY-MM-DD). */
export function range(q) {
  const to = q.to ? normDate(q.to) : todayLocal();
  const from = q.from ? normDate(q.from) : '2000-01-01';
  if (from > to) throw new HttpError(400, 'A data inicial deve ser anterior à final.');
  return { from, to };
}

export const wrap = fn => (req, res, next) => {
  try {
    const out = fn(req, res, next);
    if (out && typeof out.then === 'function') out.catch(next);
  } catch (e) { next(e); }
};
