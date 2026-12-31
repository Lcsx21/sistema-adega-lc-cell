// LC Cell: peças comuns às telas da assistência (cálculo de preço, situações, modelos e cliente).
import { api } from './api.js';
import { icon } from './icons.js';
import { custCode } from './receipt.js';
import { esc, int, money, round2, toNum } from './ui.js';

export const STATUS = {
  orcamento: { label: 'Orçamento', cls: 'info' },
  aprovado: { label: 'Aprovado', cls: 'warn' },
  em_conserto: { label: 'Em conserto', cls: 'warn' },
  pronto: { label: 'Pronto para retirada', cls: 'pos' },
  entregue: { label: 'Entregue', cls: 'muted' },
  cancelado: { label: 'Cancelado', cls: 'neg' },
};
export const OPEN = ['orcamento', 'aprovado', 'em_conserto', 'pronto'];
export const osTag = s => `<span class="tag os-${s} ${STATUS[s]?.cls || ''}">${STATUS[s]?.label || s}</span>`;
export const osNum = id => String(id).padStart(6, '0');

/** Modelos sugeridos no campo do aparelho (pode digitar qualquer outro). */
export const MODELS = [
  'iPhone 17 Pro Max', 'iPhone 17 Pro', 'iPhone Air', 'iPhone 17', 'iPhone 16e',
  'iPhone 16 Pro Max', 'iPhone 16 Pro', 'iPhone 16 Plus', 'iPhone 16',
  'iPhone 15 Pro Max', 'iPhone 15 Pro', 'iPhone 15 Plus', 'iPhone 15',
  'iPhone 14 Pro Max', 'iPhone 14 Pro', 'iPhone 14 Plus', 'iPhone 14',
  'iPhone 13 Pro Max', 'iPhone 13 Pro', 'iPhone 13', 'iPhone 13 mini',
  'iPhone 12 Pro Max', 'iPhone 12 Pro', 'iPhone 12', 'iPhone 12 mini',
  'iPhone 11 Pro Max', 'iPhone 11 Pro', 'iPhone 11', 'iPhone SE (3ª geração)', 'iPhone SE (2ª geração)',
  'iPhone XS Max', 'iPhone XS', 'iPhone XR', 'iPhone X', 'iPhone 8 Plus', 'iPhone 8',
];
export const modelsDatalist = id => `<datalist id="${id}">${MODELS.map(m => `<option value="${m}">`).join('')}</datalist>`;

// ---------- Preço ----------
/** Preço de um serviço: peça + mão de obra. */
export const itemPrice = l => round2(toNum(l.part_cost) + toNum(l.labor));

/** Valor a cobrar no cartão para receber o mesmo valor líquido (taxa repassada ao cliente). */
export const withFee = (total, pct) => (pct > 0 ? round2(total / (1 - pct / 100)) : round2(total));

/** Tabela de valores no cartão a partir das taxas configuradas. */
export function cardTable(total, cfg) {
  const rows = [];
  if (cfg.cell_debit_fee > 0) rows.push({ label: 'Débito', n: 1, pct: cfg.cell_debit_fee, value: withFee(total, cfg.cell_debit_fee) });
  (cfg.cell_card_fees || []).forEach((pct, i) => {
    if (pct > 0) rows.push({ label: `Crédito ${i + 1}x`, n: i + 1, pct, value: withFee(total, pct) });
  });
  return rows;
}

export function cardTableHtml(total, cfg, { empty = '' } = {}) {
  const rows = cardTable(total, cfg);
  if (!total || !rows.length) return empty;
  return `<table class="card-table"><thead><tr><th>No cartão</th><th class="num">Taxa</th><th class="num">Parcela</th><th class="num">Cobrar</th></tr></thead>
    <tbody>${rows.map(r => `<tr><td>${r.label}</td><td class="num muted">${String(r.pct).replace('.', ',')}%</td>
      <td class="num">${r.n > 1 ? `${r.n}x ${money(r.value / r.n)}` : '—'}</td><td class="num"><b>${money(r.value)}</b></td></tr>`).join('')}</tbody></table>`;
}

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
export const isCredit = m => norm(m).includes('credito');
export const isDebit = m => norm(m).includes('debito');

// ---------- Mão de obra sugerida ----------
/**
 * Sugestão de mão de obra: % do valor da peça (do serviço, ou o padrão para "Outro serviço"),
 * nunca abaixo do mínimo do serviço. Arredonda para cima em múltiplos de R$ 5.
 */
export function suggestLabor(service, partCost, defaultPct = 0) {
  const pctV = service ? toNum(service.labor_pct) : toNum(defaultPct);
  const min = service ? toNum(service.labor) : 0;
  const byPct = toNum(partCost) * pctV / 100;
  const raw = Math.max(min, byPct);
  const value = raw > 0 ? Math.ceil(round2(raw) / 5) * 5 : 0;
  const reason = !raw ? '' : byPct >= min ? `${String(pctV).replace('.', ',')}% da peça` : 'mínimo do serviço';
  return { value, reason, pct: pctV, min };
}

// ---------- Editor de serviços (calculadora e ordem de serviço) ----------
/**
 * Linhas de serviço: escolha do serviço, custo da peça, mão de obra (sugerida a partir da peça) e preço.
 * onChange é chamado a cada alteração com as linhas atuais.
 */
export function serviceLines(box, { services, lines, onChange, showCost = true, editablePrice = false, defaultPct = 0 }) {
  const svcOf = l => services.find(s => String(s.id) === String(l.service_id)) || null;
  const sugg = l => suggestLabor(svcOf(l), l.part_cost, defaultPct);
  const opts = sel => `<option value="">Outro serviço…</option>${services.map(s => `<option value="${s.id}" ${String(s.id) === String(sel) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}`;
  // Texto embaixo do serviço: de onde veio a mão de obra, e como voltar para a sugestão.
  const hintHtml = l => {
    const g = sugg(l);
    if (!g.pct && !g.min) return l.service_id ? '<span class="sl-warn">defina a % ou o mínimo deste serviço em Serviços e preços</span>' : '';
    if (!toNum(l.part_cost) && !g.min) return `<span class="sl-hint">mão de obra sugerida: ${String(g.pct).replace('.', ',')}% do valor da peça</span>`;
    if (l.laborEdited && toNum(l.labor) !== g.value) return `<span class="sl-hint">sugestão: <b>${money(g.value)}</b> (${g.reason}) <button type="button" class="link-btn" data-use-sugg>usar sugestão</button></span>`;
    return `<span class="sl-hint ok">${icon('sparkle')}mão de obra sugerida: <b>${money(g.value)}</b> (${g.reason})</span>`;
  };
  const render = () => {
    box.innerHTML = `<div class="sl-head ${showCost ? '' : 'no-cost'}"><span>Serviço</span>${showCost ? '<span class="right">Custo da peça</span><span class="right">Mão de obra</span>' : ''}<span class="right">Preço</span><span></span></div>
      ${lines.map((l, i) => `<div class="sl-row ${showCost ? '' : 'no-cost'}" data-i="${i}">
        <div class="sl-svc"><select data-f="service_id" aria-label="Serviço">${opts(l.service_id)}</select>
          ${l.service_id ? '' : `<input data-f="description" value="${esc(l.description || '')}" maxlength="120" placeholder="Descreva o serviço" aria-label="Descrição do serviço">`}
          <div class="sl-note" data-hint>${showCost ? hintHtml(l) : ''}</div></div>
        ${showCost ? `<label class="sl-in"><span>Custo da peça</span><input type="number" min="0" step="0.01" data-f="part_cost" value="${esc(l.part_cost)}" placeholder="0,00" aria-label="Custo da peça"></label>
        <label class="sl-in"><span>Mão de obra</span><input type="number" min="0" step="0.01" data-f="labor" value="${esc(l.labor)}" placeholder="0,00" class="${l.laborEdited ? 'edited' : 'suggested'}" aria-label="Mão de obra"></label>` : ''}
        ${editablePrice
          ? `<label class="sl-in"><span>Preço</span><input type="number" min="0" step="0.01" data-f="price" value="${esc(l.price)}" class="${l.priceEdited ? 'edited' : ''}" aria-label="Preço cobrado"></label>`
          : `<span class="right sl-price" data-price>${money(itemPrice(l))}</span>`}
        <button class="btn ghost sm icon" data-rm aria-label="Remover serviço" ${lines.length < 2 ? 'disabled' : ''}>×</button>
      </div>`).join('')}`;
  };
  const priceOf = l => (editablePrice ? toNum(l.price) : itemPrice(l));
  const applySugg = l => { if (!l.laborEdited) { const v = sugg(l).value; l.labor = v || ''; } };
  /** Atualiza mão de obra, preço e dica de uma linha sem redesenhar (o cursor continua no campo). */
  const refreshRow = (row, l, skip) => {
    const lab = row.querySelector('[data-f="labor"]');
    if (lab && skip !== 'labor') lab.value = l.labor;
    if (lab) lab.className = l.laborEdited ? 'edited' : 'suggested';
    if (!l.priceEdited) {
      l.price = itemPrice(l);
      const pi = row.querySelector('[data-f="price"]');
      if (pi && skip !== 'price') pi.value = l.price;
    }
    const p = row.querySelector('[data-price]');
    if (p) p.textContent = money(itemPrice(l));
    const h = row.querySelector('[data-hint]');
    if (h && showCost) h.innerHTML = hintHtml(l);
  };
  box.addEventListener('change', e => {
    const row = e.target.closest('.sl-row');
    if (!row || e.target.dataset.f !== 'service_id') return;
    const l = lines[Number(row.dataset.i)];
    const s = services.find(x => String(x.id) === e.target.value);
    l.service_id = s ? s.id : null;
    l.description = s ? s.name : '';
    l.warranty_days = s ? s.warranty_days : l.warranty_days;
    l.laborEdited = false;
    applySugg(l);
    if (!l.priceEdited) l.price = itemPrice(l);
    render();
    onChange(lines);
    if (s) box.querySelector(`.sl-row[data-i="${row.dataset.i}"] [data-f="part_cost"]`)?.focus();
  });
  box.addEventListener('input', e => {
    const row = e.target.closest('.sl-row');
    const f = e.target.dataset.f;
    if (!row || !f || f === 'service_id') return;
    const l = lines[Number(row.dataset.i)];
    l[f] = e.target.value;
    if (f === 'price') { l.priceEdited = true; e.target.classList.add('edited'); }
    if (f === 'labor') l.laborEdited = e.target.value !== '' && toNum(e.target.value) !== sugg(l).value;
    if (f === 'part_cost') applySugg(l);
    refreshRow(row, l, f);
    onChange(lines);
  });
  box.addEventListener('click', e => {
    const use = e.target.closest('[data-use-sugg]');
    if (use) {
      const row = use.closest('.sl-row');
      const l = lines[Number(row.dataset.i)];
      l.laborEdited = false;
      applySugg(l);
      refreshRow(row, l);
      onChange(lines);
      return;
    }
    const rm = e.target.closest('[data-rm]');
    if (!rm || lines.length < 2) return;
    lines.splice(Number(rm.closest('.sl-row').dataset.i), 1);
    render();
    onChange(lines);
  });
  lines.forEach(l => { if (l.laborEdited === undefined) l.laborEdited = false; applySugg(l); if (!l.priceEdited && (l.part_cost !== '' || l.labor !== '')) l.price = itemPrice(l); });
  render();
  return {
    add(l = {}) { const n = { service_id: null, description: '', part_cost: '', labor: '', price: '', warranty_days: '', laborEdited: false, ...l }; applySugg(n); lines.push(n); render(); onChange(lines); },
    /** Preenche a primeira linha vazia (sem peça e sem mão de obra) ou acrescenta uma nova; a mão de obra volta a ser a sugerida. */
    fill(l) {
      const n = { service_id: null, description: '', part_cost: '', labor: '', price: '', warranty_days: '', ...l, laborEdited: false, priceEdited: false };
      applySugg(n);
      const i = lines.findIndex(x => !toNum(x.part_cost) && !toNum(x.labor));
      if (i >= 0) lines[i] = n; else lines.push(n);
      render();
      onChange(lines);
    },
    reset(l) { const n = { service_id: null, description: '', part_cost: '', labor: '', price: '', warranty_days: '', laborEdited: false, ...l }; applySugg(n); lines.splice(0, lines.length, n); render(); onChange(lines); },
    total: () => round2(lines.reduce((s, l) => s + priceOf(l), 0)),
    parts: () => round2(lines.reduce((s, l) => s + toNum(l.part_cost), 0)),
    labor: () => round2(lines.reduce((s, l) => s + toNum(l.labor), 0)),
    render,
  };
}

// ---------- Cliente ----------
/**
 * Campo de cliente com busca nos cadastrados. Nome novo vira cadastro ao salvar.
 * Retorna { get(): { customer, customer_id } }.
 */
export async function customerField(input, hint, { initial = null, onPick } = {}) {
  let customers = [];
  try { customers = await api.get('/api/customers', { biz: 'cell' }); } catch { customers = []; }
  let chosen = initial;
  const nm = s => norm(s);
  const wrap = document.createElement('div');
  wrap.className = 'picker';
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  const list = document.createElement('div');
  list.className = 'picker-list';
  list.hidden = true;
  wrap.appendChild(list);
  input.setAttribute('autocomplete', 'off');
  let results = [];
  let idx = -1;
  const match = () => {
    const v = nm(input.value);
    if (chosen && nm(chosen.name) === v) return chosen;
    return customers.filter(c => c.active && nm(c.name) === v).sort((a, b) => a.code - b.code)[0] || null;
  };
  const paintHint = () => {
    if (!hint) return;
    const c = match();
    const next = customers.reduce((m, x) => Math.max(m, x.code), 0) + 1;
    hint.innerHTML = !input.value.trim() ? '<span class="muted">Sem cliente.</span>'
      : c ? `<span class="cus-code">${custCode(c.code)}</span> cliente cadastrado${c.phone ? ` · ${esc(c.phone)}` : ''}`
        : `<span class="cus-code new">${custCode(next)}</span> cliente novo: será cadastrado com este código`;
  };
  const render = () => {
    const terms = nm(input.value).split(/\s+/).filter(Boolean);
    if (!terms.length) { list.hidden = true; results = []; return; }
    results = customers.filter(c => c.active && terms.every(t => nm(`${c.name} ${custCode(c.code)} ${c.phone || ''}`).includes(t))).slice(0, 8);
    idx = -1;
    list.innerHTML = results.map((c, i) => `<div class="picker-item" data-i="${i}"><span><span class="cus-code">${custCode(c.code)}</span> ${esc(c.name)}</span>
      <span class="pi-meta">${c.phone ? esc(c.phone) : `${int(c.purchases)} serviço(s)`}</span></div>`).join('');
    list.hidden = !results.length;
  };
  const pick = i => {
    const c = results[i];
    if (!c) return;
    chosen = c;
    input.value = c.name;
    list.hidden = true;
    paintHint();
    onPick?.(c);
  };
  input.addEventListener('input', () => { if (chosen && nm(chosen.name) !== nm(input.value)) chosen = null; render(); paintHint(); });
  input.addEventListener('focus', render);
  input.addEventListener('keydown', e => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { idx = Math.min(idx + 1, results.length - 1); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { idx = Math.max(idx - 1, 0); e.preventDefault(); }
    else if (e.key === 'Enter' && idx >= 0) { e.preventDefault(); pick(idx); return; }
    else if (e.key === 'Escape') { list.hidden = true; e.stopPropagation(); return; }
    list.querySelectorAll('.picker-item').forEach((n, i) => n.classList.toggle('on', i === idx));
  });
  list.addEventListener('mousedown', e => {
    const it = e.target.closest('.picker-item');
    if (it) { e.preventDefault(); pick(Number(it.dataset.i)); }
  });
  input.addEventListener('blur', () => setTimeout(() => { list.hidden = true; }, 120));
  paintHint();
  return { get: () => ({ customer: input.value.trim(), customer_id: match()?.id ?? null }) };
}

/** Link do WhatsApp para o cliente (número do Brasil). */
export function whatsLink(phone, text) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return `https://wa.me/${d && d.length >= 12 ? d : ''}?text=${encodeURIComponent(text)}`;
}


// ---------- Link de acompanhamento e aviso de aparelho pronto ----------
/** Endereço público do sistema na internet (Configurações → Catálogo online → Link público). Vazio = só neste computador. */
export const publicBase = settings => String(settings?.catalog_public_url || '').trim().replace(/\/+$/, '');
/** Link para o cliente acompanhar a OS. */
export function osTrackUrl(o, settings) {
  const base = publicBase(settings);
  return base ? `${base}/os/${o.public_token}` : `${location.origin}/acompanhar/?t=${o.public_token}`;
}
export const DEFAULT_READY_MSG = 'Olá, {nome}! Seu {aparelho} está pronto para retirada na {loja}. Valor: {valor}.\nAcompanhe a ordem de serviço {os}: {link}';
/** Mensagem de aparelho pronto com os dados da ordem. Sem link público, a linha do link sai da mensagem. */
export function readyMessage(o, cfg, settings) {
  const brl = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const hasLink = !!publicBase(settings);
  let tpl = String(cfg.cell_ready_msg || DEFAULT_READY_MSG);
  if (!hasLink) tpl = tpl.split('\n').filter(l => !l.includes('{link}')).join('\n').replace(/\s*\{link\}/g, '');
  const map = {
    nome: String(o.customer || '').trim().split(/\s+/)[0] || 'tudo bem',
    aparelho: o.device_model || 'aparelho', os: osNum(o.id), valor: brl(o.total),
    link: osTrackUrl(o, settings), loja: cfg.cell_name || 'LC Cell', endereco: cfg.cell_address || '',
  };
  return tpl.replace(/\{(nome|aparelho|os|valor|link|loja|endereco)\}/g, (_, k) => map[k]).replace(/Olá, tudo bem!/, 'Olá!').trim();
}
