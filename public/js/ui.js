import { icon } from './icons.js';

// ---------- Texto e números ----------
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const money = v => (v === null || v === undefined || v === '' ? '—' : brl.format(Number(v)));
export const moneyCell = v => `<span class="${Number(v) < 0 ? 'neg' : ''}">${money(v)}</span>`;
export const plural = (n, one, many) => `${Number(n || 0).toLocaleString('pt-BR')} ${Number(n) === 1 ? one : many}`;
export const int = v => (v === null || v === undefined ? '—' : Number(v).toLocaleString('pt-BR'));
export const pct = v => (v === null || v === undefined ? '—' : `${Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);
export const date = s => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—');
export const datetime = s => (s ? `${date(s)} ${String(s).slice(11, 16)}` : '—');
export const toNum = v => { const n = Number(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const pad = n => String(n).padStart(2, '0');
export const isoDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isoDateTimeLocal = (d = new Date()) => `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

// ---------- Toasts ----------
export function toast(message, type = 'ok') {
  const box = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'error' : ''}`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `<span class="t-ico">${icon(type === 'error' ? 'alert' : 'check')}</span><span class="t-txt"></span>`;
  el.querySelector('.t-txt').textContent = message;
  box.appendChild(el);
  setTimeout(() => { el.classList.add('leaving'); setTimeout(() => el.remove(), 220); }, type === 'error' ? 6000 : 3500);
}
export const toastError = err => toast(err?.message || 'Algo deu errado.', 'error');

// ---------- Modal ----------
export function openModal({ title, body = '', foot = '', size = '' }) {
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.innerHTML = `
    <div class="modal ${size}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="modal-head"><h3>${esc(title)}</h3><button class="btn ghost sm icon" data-close aria-label="Fechar">${icon('x')}</button></div>
      <div class="modal-body">${body}</div>
      ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
    </div>`;
  const prevFocus = document.activeElement;
  let closed = false;
  const handlers = [];
  const close = () => {
    if (closed) return;
    closed = true;
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    handlers.forEach(h => h());
    prevFocus?.focus?.();
  };
  const onKey = e => { if (e.key === 'Escape' && document.querySelectorAll('.overlay').length && overlay === [...document.querySelectorAll('.overlay')].pop()) close(); };
  overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
  overlay.addEventListener('click', e => { if (e.target.closest('[data-close]')) close(); });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(overlay);
  setTimeout(() => {
    if (overlay.contains(document.activeElement)) return; // o usuário já está num campo
    (overlay.querySelector('[autofocus]') || overlay.querySelector('.modal-body input:not([type=hidden]), .modal-body select, .modal-body textarea, .btn.primary'))?.focus();
  }, 30);
  return { el: overlay.querySelector('.modal'), close, onClose: fn => handlers.push(fn) };
}

export function confirmDialog({ title = 'Confirmar', message, confirmLabel = 'Confirmar', danger = false }) {
  return new Promise(resolve => {
    let answered = false;
    const m = openModal({
      title,
      body: `<p style="margin:0">${message}</p>`,
      foot: `<button class="btn" data-close>Voltar</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(confirmLabel)}</button>`,
    });
    m.el.querySelector('[data-ok]').addEventListener('click', () => { answered = true; m.close(); resolve(true); });
    m.onClose(() => { if (!answered) resolve(false); });
  });
}

export function reasonDialog({ title, message = '', label = 'Motivo', confirmLabel = 'Confirmar', danger = true }) {
  return new Promise(resolve => {
    let value = null;
    const m = openModal({
      title,
      body: `${message ? `<p style="margin:0" class="muted">${message}</p>` : ''}
        <label class="field"><span>${esc(label)} <b>*</b></span><textarea maxlength="300" data-reason autofocus></textarea></label>
        <div class="form-error" data-err></div>`,
      foot: `<button class="btn" data-close>Voltar</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(confirmLabel)}</button>`,
    });
    m.el.querySelector('[data-ok]').addEventListener('click', () => {
      const v = m.el.querySelector('[data-reason]').value.trim();
      if (!v) { m.el.querySelector('[data-err]').textContent = 'Informe o motivo.'; return; }
      value = v;
      m.close();
    });
    m.onClose(() => resolve(value));
  });
}

// ---------- Períodos ----------
export const PERIODS = [
  ['hoje', 'Hoje'], ['7d', 'Últimos 7 dias'], ['30d', 'Últimos 30 dias'], ['mes', 'Este mês'],
  ['mes_anterior', 'Mês anterior'], ['ano', 'Este ano'], ['tudo', 'Todo o período'], ['custom', 'Período personalizado'],
];

export function periodRange(key, custom = {}) {
  const now = new Date();
  const today = isoDate(now);
  const back = n => { const d = new Date(now); d.setDate(d.getDate() - n); return isoDate(d); };
  switch (key) {
    case 'hoje': return { from: today, to: today };
    case '7d': return { from: back(6), to: today };
    case '30d': return { from: back(29), to: today };
    case 'mes': return { from: today.slice(0, 8) + '01', to: today };
    case 'mes_anterior': {
      const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const last = new Date(now.getFullYear(), now.getMonth(), 0);
      return { from: isoDate(first), to: isoDate(last) };
    }
    case 'ano': return { from: `${now.getFullYear()}-01-01`, to: today };
    case 'tudo': return { from: '', to: today };
    case 'custom': return { from: custom.from || back(29), to: custom.to || today };
    default: return { from: back(29), to: today };
  }
}

export function periodLabel(key, r) {
  if (key !== 'custom') return PERIODS.find(p => p[0] === key)?.[1] || '';
  return `${date(r.from)} a ${date(r.to)}`;
}

/**
 * Controle de período (seleção rápida + datas personalizadas).
 * onChange recebe { key, from, to }.
 */
export function periodControl(container, { value = '30d', onChange, compact = false }) {
  let key = value;
  let r = periodRange(key);
  const options = PERIODS.map(([k, l]) => `<option value="${k}" ${k === key ? 'selected' : ''}>${l}</option>`).join('');
  container.innerHTML = compact
    ? `<select data-p aria-label="Período">${options}</select>
       <input type="date" data-from data-c hidden aria-label="Data inicial">
       <input type="date" data-to data-c hidden aria-label="Data final">`
    : `<label class="field"><span>Período</span><select data-p>${options}</select></label>
       <label class="field" data-c hidden><span>De</span><input type="date" data-from></label>
       <label class="field" data-c hidden><span>Até</span><input type="date" data-to></label>`;
  const sel = container.querySelector('[data-p]');
  const from = container.querySelector('[data-from]');
  const to = container.querySelector('[data-to]');
  const sync = () => {
    container.querySelectorAll('[data-c]').forEach(e => { e.hidden = key !== 'custom'; });
    from.value = r.from; to.value = r.to;
  };
  sync();
  sel.addEventListener('change', () => { key = sel.value; r = periodRange(key, { from: from.value, to: to.value }); sync(); onChange({ key, ...r }); });
  const custom = () => {
    if (!from.value || !to.value) return;
    if (from.value > to.value) { toast('A data inicial deve ser anterior à final.', 'error'); return; }
    r = { from: from.value, to: to.value };
    onChange({ key, ...r });
  };
  from.addEventListener('change', custom);
  to.addEventListener('change', custom);
  return { get: () => ({ key, ...r }) };
}

// ---------- Nível da garrafa ----------
/** Medidor vertical de estoque: cheio com 3× o mínimo; vermelho quando no mínimo ou abaixo. */
export function level(qty, min, { low } = {}) {
  const isLow = low ?? qty <= min;
  const full = Math.max(min * 3, 6);
  const ratio = Math.max(0, Math.min(1, qty / full));
  const h = Math.round(ratio * 22);
  return `<span class="level ${isLow ? 'low' : ''} ${qty <= 0 ? 'zero' : ''}" title="Disponível: ${qty} · Mínimo: ${min}">
    <span class="level-tube"><span class="level-fill" style="height:${h}px"></span></span>
    <span><span class="level-qty ${qty < 0 ? 'neg' : ''}">${int(qty)}</span> <span class="level-min">mínimo ${int(min)}</span></span>
  </span>`;
}

// ---------- Seletor de produto/volume ----------
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Busca instantânea de itens (produto + volume) num input.
 * items: array ou função que retorna array de variantes; onPick(variant).
 */
export function variantPicker(input, { items, onPick, meta, inStockFirst = false }) {
  const wrap = document.createElement('div');
  wrap.className = 'picker';
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  const list = document.createElement('div');
  list.className = 'picker-list';
  list.hidden = true;
  wrap.appendChild(list);
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('role', 'combobox');
  let results = [];
  let idx = 0;

  const render = () => {
    const src = typeof items === 'function' ? items() : items;
    const terms = norm(input.value).split(/\s+/).filter(Boolean);
    results = src.filter(v => {
      const hay = norm(`${v.full_name} ${v.sku || ''} ${v.category}`);
      return terms.every(t => hay.includes(t));
    });
    if (inStockFirst) results.sort((a, b) => (b.qty > 0) - (a.qty > 0));
    results = results.slice(0, 60);
    idx = 0;
    list.innerHTML = results.length
      ? results.map((v, i) => `<div class="picker-item ${i === 0 ? 'on' : ''}" data-i="${i}">
          <span>${esc(v.full_name)}</span><span class="pi-meta">${meta ? meta(v) : ''}</span></div>`).join('')
      : '<div class="picker-empty">Nenhum item encontrado. Cadastre o produto/volume em Produtos.</div>';
    list.hidden = false;
  };
  const pick = i => {
    const v = results[i];
    if (!v) return;
    list.hidden = true;
    input.value = '';
    onPick(v);
  };
  const highlight = () => {
    list.querySelectorAll('.picker-item').forEach((el, i) => el.classList.toggle('on', i === idx));
    list.querySelector('.picker-item.on')?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', render);
  input.addEventListener('focus', render);
  input.addEventListener('keydown', e => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { idx = Math.min(idx + 1, results.length - 1); highlight(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { idx = Math.max(idx - 1, 0); highlight(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(idx); }
    else if (e.key === 'Escape') { list.hidden = true; e.stopPropagation(); }
  });
  list.addEventListener('mousedown', e => {
    const it = e.target.closest('.picker-item');
    if (it) { e.preventDefault(); pick(Number(it.dataset.i)); }
  });
  input.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== input) list.hidden = true; }, 120));
}

// ---------- Formulários ----------
export function formValues(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else out[el.name] = el.value.trim();
  }
  return out;
}

/** Marca o formulário como enviando (evita clique duplo) e mostra erros. */
export async function submitting(button, fn) {
  if (button.disabled) return;
  button.disabled = true;
  try { return await fn(); } finally { button.disabled = false; }
}

export function emptyRow(cols, text, ico = 'layers') {
  return `<tr><td colspan="${cols}" class="empty-cell">${emptyState(text, ico)}</td></tr>`;
}

/** Estado vazio com ícone; title em destaque e texto opcional abaixo. */
export function emptyState(title, ico = 'layers', text = '') {
  return `<div class="empty-state"><span class="es-ico">${icon(ico)}</span><b>${esc(title)}</b>${text ? `<span>${esc(text)}</span>` : ''}</div>`;
}

export function statusTag(status) {
  return status === 'cancelada' ? '<span class="tag neg">cancelada</span>' : '<span class="tag pos">ativa</span>';
}

/** Variação percentual em relação ao período anterior (null quando não há base de comparação). */
export function deltaPct(cur, prev) {
  if (prev === null || prev === undefined) return null;
  if (!prev) return cur ? null : 0;
  return ((cur - prev) / Math.abs(prev)) * 100;
}
export function deltaBadge(d, { invert = false, neutral = false, tip = '' } = {}) {
  if (d === null || d === undefined || !Number.isFinite(d)) return '';
  const flat = Math.abs(d) < 0.05;
  const good = invert ? d < 0 : d > 0;
  const cls = flat || neutral ? 'flat' : good ? 'up' : 'down';
  const ico = flat ? 'minus' : d > 0 ? 'arrowUp' : 'arrowDown';
  const txt = `${d > 0 ? '+' : ''}${d.toLocaleString('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}%`;
  return `<span class="delta ${cls}" ${tip ? `data-tip="${esc(tip)}"` : ''}>${icon(ico)}${txt}</span>`;
}

/** Card de indicador: ícone, rótulo, valor em destaque, nota e comparação opcional. */
export function kpiCard({ label, value, note = '', ico = 'layers', tone = '', hero = false, delta = '', tip = '' }) {
  return `<div class="kpi ${hero ? 'hero' : ''}">
    <div class="k-top"><span class="k-icon ${tone}">${icon(ico)}</span>${delta}</div>
    <span class="k-label">${label}${tip ? ` <span class="tip-ico" data-tip="${esc(tip)}">${icon('info')}</span>` : ''}</span>
    <span class="k-value">${value}</span>
    ${note ? `<span class="k-note">${note}</span>` : ''}
  </div>`;
}

/** Esqueleto exibido enquanto a tela carrega. */
export function skeleton() {
  return `<div class="loading" aria-label="Carregando"><div class="skel-row">${'<div class="skel kpi-s"></div>'.repeat(4)}</div><div class="skel block"></div></div>`;
}
