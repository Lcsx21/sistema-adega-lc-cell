// Página do cliente online (GitHub Pages) <-> sistema da loja, pelo Supabase (projeto lc-cell-site).
// A cada minuto: envia a tabela de preços pública (se mudou) e busca os pedidos novos do site,
// grava no banco local e só então tira da caixa do Supabase. A senha (site_secret) fica em integrations,
// tabela que nenhuma rota devolve; no Supabase fica só o hash dela.
import crypto from 'node:crypto';
import { getSetting, one, run } from './db.js';
import { nowLocal } from './util.js';
import { cellSiteData } from './routes/storefront.js';

const INTERVAL_MS = 60e3;
let lastHash = '';
let running = false;

const integ = key => one('SELECT value FROM integrations WHERE key = ?', key)?.value || '';
const setSetting = (k, v) => run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);

export function siteConfig() {
  return { url: integ('site_url'), key: integ('site_key'), secret: integ('site_secret') };
}
export const siteConfigured = () => { const c = siteConfig(); return !!(c.url && c.key && c.secret); };

/** Limpa e valida um pedido (do site online ou da página local). Devolve null se não der para aceitar. */
export function cleanRequest(b) {
  const s = (v, max) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
  const r = {
    name: s(b.name, 80), phone: s(b.phone, 30), model: s(b.model, 60), service: s(b.service, 60),
    option_label: s(b.option_label, 60) || null, notes: s(b.notes, 500) || null,
    price: b.price == null || b.price === '' ? null : Number(b.price),
    preferred_date: /^\d{4}-\d{2}-\d{2}$/.test(String(b.preferred_date || '')) ? String(b.preferred_date) : null,
  };
  const digits = r.phone.replace(/\D/g, '');
  if (r.name.length < 2 || digits.length < 10 || digits.length > 13 || r.model.length < 2 || r.service.length < 2) return null;
  if (r.price !== null && !(Number.isFinite(r.price) && r.price >= 0 && r.price < 100000)) r.price = null;
  return r;
}

export function saveRequest(r, { remoteId = null, source = 'site', sentAt = null } = {}) {
  const now = nowLocal();
  return run(`INSERT OR IGNORE INTO site_requests (remote_id, source, name, phone, model, service, option_label, price, preferred_date, notes, sent_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, remoteId, source, r.name, r.phone, r.model, r.service, r.option_label, r.price, r.preferred_date, r.notes, sentAt || now, now);
}

async function rpc(fn, body) {
  const c = siteConfig();
  const res = await fetch(`${c.url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: c.key, 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ p_secret: c.secret, ...body }),
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try { msg = JSON.parse(text).message || text; } catch { /* texto puro */ }
    throw new Error(`Supabase recusou (${res.status}): ${String(msg).slice(0, 160)}`);
  }
  return text ? JSON.parse(text) : null;
}

/** Data/hora do Supabase (UTC, ISO) -> horário local do sistema. */
const localFromIso = iso => { const d = new Date(iso); return Number.isNaN(+d) ? null : nowLocal(d); };

/** Uma rodada: envia os preços (se mudaram) e traz os pedidos. Devolve um resumo. */
export async function syncSite({ force = false } = {}) {
  if (!siteConfigured()) return { ok: false, skipped: true, msg: 'Página online não configurada.' };
  if (running) return { ok: false, skipped: true, msg: 'Já está sincronizando.' };
  running = true;
  const out = { ok: true, pushed: false, imported: 0 };
  try {
    const { updated_at, ...data } = cellSiteData();
    const hash = crypto.createHash('sha1').update(JSON.stringify(data)).digest('hex');
    if (force || hash !== lastHash) {
      await rpc('site_push_prices', { p_data: { ...data, updated_at } });
      lastHash = hash;
      out.pushed = true;
    }
    const rows = (await rpc('site_pull', {})) || [];
    const done = [];
    for (const row of rows) {
      const r = cleanRequest(row);
      // Gravado no computador (ou já existia, ou inválido): pode sair da caixa do Supabase.
      // Se a gravação der erro, a exceção interrompe antes do site_ack e o pedido fica para a próxima rodada.
      if (r && Number(saveRequest(r, { remoteId: Number(row.id), sentAt: localFromIso(row.created_at) }).changes)) out.imported += 1;
      done.push(Number(row.id));
    }
    if (done.length) await rpc('site_ack', { p_ids: done });
    setSetting('site_last_sync', nowLocal());
    setSetting('site_last_error', '');
  } catch (e) {
    out.ok = false;
    out.msg = e.message;
    setSetting('site_last_error', `${nowLocal()} · ${e.message}`.slice(0, 300));
  } finally {
    running = false;
  }
  return out;
}

export function startSiteSync() {
  const tick = () => syncSite().then(r => { if (r.imported) console.log(`Página do LC Cell: ${r.imported} pedido(s) novo(s).`); }).catch(() => {});
  setTimeout(tick, 5000).unref();
  setInterval(tick, INTERVAL_MS).unref();
}

export const siteStatus = () => ({
  configured: siteConfigured(),
  public_url: getSetting('site_public_url') || '',
  last_sync: getSetting('site_last_sync') || '',
  last_error: getSetting('site_last_error') || '',
});
