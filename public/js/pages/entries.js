// Entrada de estoque: aba dentro da tela de Estoque. Usa a API de compras
// (/api/purchases), que define o custo de cada garrafa e alimenta o custo médio.
import { api } from '../api.js';
import { icon } from '../icons.js';
import {
  $, date, datetime, debounce, emptyRow, esc, int, isoDate, money, openModal, periodControl, reasonDialog,
  round2, statusTag, submitting, toNum, toast, toastError, variantPicker,
} from '../ui.js';

/** Mesmo rateio do servidor: frete/despesas proporcionais ao valor de cada item. */
function compute(lines, freight, other) {
  const itemsTotal = round2(lines.reduce((s, l) => s + toNum(l.qty) * toNum(l.price), 0));
  const extra = round2(freight + other);
  const units = lines.reduce((s, l) => s + toNum(l.qty), 0);
  let allocated = 0;
  const items = lines.map((l, i) => {
    const value = toNum(l.qty) * toNum(l.price);
    const alloc = i === lines.length - 1 ? round2(extra - allocated) : round2(itemsTotal > 0 ? extra * (value / itemsTotal) : (units ? extra * (toNum(l.qty) / units) : 0));
    allocated = round2(allocated + alloc);
    return { value, alloc, unitCost: toNum(l.qty) > 0 ? (value + alloc) / toNum(l.qty) : 0 };
  });
  return { itemsTotal, extra, total: round2(itemsTotal + extra), units, avg: units ? (itemsTotal + extra) / units : 0, items };
}

function quickSupplier() {
  return new Promise(resolve => {
    let id = null;
    const m = openModal({
      title: 'Novo fornecedor',
      body: `<label class="field"><span>Nome <b>*</b></span><input data-n maxlength="100"></label>
        <label class="field"><span>Telefone</span><input data-p maxlength="30"></label>
        <div class="form-error" data-err></div>`,
      foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>',
    });
    m.el.querySelector('[data-ok]').addEventListener('click', async e => {
      await submitting(e.currentTarget, async () => {
        try {
          const r = await api.post('/api/suppliers', { name: m.el.querySelector('[data-n]').value, phone: m.el.querySelector('[data-p]').value });
          id = r.id;
          m.close();
        } catch (ex) { m.el.querySelector('[data-err]').textContent = ex.message; }
      });
    });
    m.onClose(() => resolve(id));
  });
}

/**
 * Monta a aba "Entrada de estoque" em `el`.
 * onSaved: chamado depois de registrar ou cancelar uma entrada (para recarregar a posição de estoque).
 */
export async function mountEntries(el, ctx, { onSaved } = {}) {
  const canCreate = ctx.can('purchases.create');
  const canView = ctx.can('purchases.view');
  const showCost = ctx.can('costs.view');
  let suppliers = [];
  let variants = [];
  let lines = [];
  const filters = { q: '', supplier_id: '', status: '' };

  el.innerHTML = `
    ${canCreate ? `<div class="panel-body entry-form">
      <div class="grid g3">
        <label class="field"><span>Adicionar produto</span><input data-search placeholder="Ex.: red label 1 litro"></label>
        <label class="field"><span>Fornecedor</span><div class="row" style="flex-wrap:nowrap">
          <select data-sup><option value="">Sem fornecedor</option></select>
          ${ctx.can('suppliers.edit') ? `<button class="btn icon" data-newsup title="Cadastrar fornecedor" aria-label="Cadastrar fornecedor">${icon('plus')}</button>` : ''}</div></label>
        <label class="field"><span>Data da entrada <b>*</b></span><input type="date" data-date value="${isoDate()}" max="${isoDate()}"></label>
      </div>
      <div class="lines" data-lines></div>
      <div class="entry-bottom">
        <div class="grid" style="align-content:start">
          <div class="grid g2">
            <label class="field"><span>Frete (R$)</span><input type="number" min="0" step="0.01" data-freight></label>
            <label class="field"><span>Despesas adicionais (R$)</span><input type="number" min="0" step="0.01" data-other></label>
          </div>
          <small class="faint">Frete e despesas são rateados entre os itens, proporcionalmente ao valor, e entram no custo de cada garrafa.</small>
          <label class="field"><span>Observações</span><textarea data-notes maxlength="1000"></textarea></label>
        </div>
        <div>
          <div class="summary" data-summary></div>
          <div class="row entry-actions"><button class="btn" data-clear>Limpar</button><button class="btn primary" data-save>${icon('check')}Registrar entrada</button></div>
        </div>
      </div>
    </div>` : ''}
    ${canView ? `<div class="panel-body entry-list-head"><div class="filters">
        <div class="filters" data-period></div>
        <label class="field search"><span>Pesquisar entradas</span><input data-lq placeholder="Produto, fornecedor ou observação"></label>
        <label class="field"><span>Fornecedor</span><select data-lsup><option value="">Todos</option></select></label>
        <label class="field"><span>Situação</span><select data-lstatus><option value="">Todas</option><option value="ativa">Ativas</option><option value="cancelada">Canceladas</option></select></label>
      </div><div class="sub muted" data-count></div></div>
      <div class="panel-body flush table-wrap" data-list></div>` : ''}`;

  const q = s => el.querySelector(s);

  async function loadSuppliers() {
    suppliers = await api.get('/api/suppliers');
    const opts = suppliers.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
    if (q('[data-lsup]')) { q('[data-lsup]').innerHTML = '<option value="">Todos</option>' + opts; q('[data-lsup]').value = filters.supplier_id; }
    if (q('[data-sup]')) {
      const cur = q('[data-sup]').value;
      q('[data-sup]').innerHTML = '<option value="">Sem fornecedor</option>' + suppliers.filter(s => s.active).map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('');
      q('[data-sup]').value = cur;
    }
  }

  async function loadList() {
    if (!canView) return;
    const rows = await api.get('/api/purchases', { from: filters.from, to: filters.to, q: filters.q, supplier_id: filters.supplier_id, status: filters.status });
    const active = rows.filter(r => r.status === 'ativa');
    q('[data-count]').textContent = `${rows.length} entrada(s) no período · ${int(active.reduce((s, r) => s + r.units, 0))} garrafas · ${money(active.reduce((s, r) => s + r.total, 0))}`;
    q('[data-list]').innerHTML = `<table>
      <thead><tr><th>Nº</th><th>Data</th><th>Itens</th><th class="hide-sm">Fornecedor</th><th class="num">Garrafas</th>
      <th class="num hide-sm">Frete/desp.</th><th class="num">Total</th><th class="hide-sm">Registrado por</th><th>Situação</th></tr></thead>
      <tbody>${rows.length ? rows.map(r => `<tr class="clickable ${r.status === 'cancelada' ? 'canceled' : ''}" data-id="${r.id}">
        <td>${r.id}</td><td class="nowrap">${date(r.purchase_date)}</td><td class="cell-title items">${esc(r.items_desc || '')}</td>
        <td class="hide-sm">${esc(r.supplier || '—')}</td><td class="num">${int(r.units)}</td>
        <td class="num hide-sm">${money(r.freight + r.other_costs)}</td><td class="num">${money(r.total)}</td>
        <td class="hide-sm muted">${esc(r.user_name || '')}</td><td class="keep">${statusTag(r.status)}</td></tr>`).join('') : emptyRow(9, 'Nenhuma entrada no período.')}</tbody></table>`;
  }

  // ---- formulário ----
  const lineSub = (l, i, c) => `estoque ${int(l.v.qty)} → ${int(l.v.qty + toNum(l.qty))} · total ${money(c.items[i].value)}${showCost && l.v.avg_cost ? ` · custo médio atual ${money(l.v.avg_cost)}` : ''}`;
  const calc = () => compute(lines, toNum(q('[data-freight]').value), toNum(q('[data-other]').value));
  const render = () => {
    const c = calc();
    q('[data-lines]').innerHTML = lines.length
      ? `<div class="line line-head"><span>Produto</span><span class="right">Qtd</span><span class="right">Custo unit. (R$)</span><span class="right">Custo final</span><span></span></div>` +
        lines.map((l, i) => `<div class="line" data-i="${i}">
          <div class="l-name"><span class="cell-title">${esc(l.v.full_name)}</span>
            <span class="cell-sub">${lineSub(l, i, c)}</span></div>
          <input type="number" min="1" step="1" value="${esc(l.qty)}" data-f="qty" aria-label="Quantidade">
          <input type="number" min="0" step="0.01" value="${esc(l.price)}" data-f="price" class="l-price" placeholder="${showCost && l.v.avg_cost ? esc(String(round2(l.v.avg_cost)).replace('.', ',')) : '0,00'}" aria-label="Quanto pagou por garrafa">
          <span class="right l-total" title="Custo unitário + parcela do frete e despesas">${money(c.items[i].unitCost)}</span>
          <button class="btn ghost sm icon" data-rm aria-label="Remover">${icon('x')}</button></div>`).join('')
      : '<div class="empty">Pesquise acima e adicione os produtos que estão entrando no estoque.</div>';
    renderSummary(c);
  };
  const renderSummary = (c = calc()) => {
    q('[data-summary]').innerHTML = `
      <div><span class="muted">Garrafas</span><span>${int(c.units)}</span></div>
      <div><span class="muted">Mercadorias</span><span>${money(c.itemsTotal)}</span></div>
      <div><span class="muted">Frete e despesas</span><span>${money(c.extra)}</span></div>
      <div><span>Total da entrada</span><span class="total">${money(c.total)}</span></div>
      <div><span class="muted">Custo médio por garrafa</span><span>${money(c.avg)}</span></div>`;
    el.querySelectorAll('.line[data-i]').forEach((row, i) => {
      const t = row.querySelector('.l-total');
      if (t && c.items[i]) t.textContent = money(c.items[i].unitCost);
      const sub = row.querySelector('.l-name .cell-sub');
      if (sub && c.items[i]) sub.textContent = lineSub(lines[i], i, c);
    });
  };
  const resetForm = () => {
    lines = [];
    for (const s of ['[data-freight]', '[data-other]', '[data-notes]', '[data-search]']) q(s).value = '';
    q('[data-sup]').value = '';
    q('[data-date]').value = isoDate();
    render();
  };

  if (canCreate) {
    variants = await api.get('/api/variants');
    variantPicker(q('[data-search]'), {
      items: () => variants,
      meta: v => `estoque ${int(v.qty)}${showCost && v.avg_cost ? ` · custo ${money(v.avg_cost)}` : ''}`,
      onPick: v => {
        if (!lines.find(l => l.v.id === v.id)) lines.push({ v, qty: 1, price: '' });
        render();
        const i = lines.findIndex(l => l.v.id === v.id);
        const inp = q(`.line[data-i="${i}"] [data-f="qty"]`);
        inp?.focus(); inp?.select();
      },
    });
    q('[data-lines]').addEventListener('input', e => {
      const row = e.target.closest('.line[data-i]');
      if (!row || !e.target.dataset.f) return;
      lines[Number(row.dataset.i)][e.target.dataset.f] = e.target.value;
      renderSummary();
    });
    q('[data-lines]').addEventListener('click', e => {
      const rm = e.target.closest('[data-rm]');
      if (rm) { lines.splice(Number(rm.closest('.line').dataset.i), 1); render(); }
    });
    q('[data-freight]').addEventListener('input', () => renderSummary());
    q('[data-other]').addEventListener('input', () => renderSummary());
    q('[data-clear]').addEventListener('click', resetForm);
    q('[data-newsup]')?.addEventListener('click', async () => {
      const id = await quickSupplier();
      if (!id) return;
      await loadSuppliers();
      q('[data-sup]').value = String(id);
    });
    q('[data-save]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      if (!lines.length) { toast('Adicione pelo menos um produto.', 'error'); return; }
      for (const l of lines) {
        if (!Number.isInteger(toNum(l.qty)) || toNum(l.qty) < 1) { toast(`Quantidade inválida em ${l.v.full_name}.`, 'error'); return; }
        if (l.price === '' || toNum(l.price) < 0) { toast(`Informe quanto pagou por garrafa de ${l.v.full_name}.`, 'error'); return; }
      }
      try {
        const r = await api.post('/api/purchases', {
          supplier_id: q('[data-sup]').value || null,
          purchase_date: q('[data-date]').value,
          freight: q('[data-freight]').value || 0,
          other_costs: q('[data-other]').value || 0,
          notes: q('[data-notes]').value,
          items: lines.map(l => ({ variant_id: l.v.id, qty: toNum(l.qty), unit_price: toNum(l.price) })),
        });
        toast(`Entrada nº ${r.id} registrada: ${int(r.totalUnits)} garrafa(s), ${money(r.total)}.`);
        variants = await api.get('/api/variants');
        resetForm();
        ctx.refreshNotifications?.();
        onSaved?.();
        loadList().catch(toastError);
      } catch (ex) { toastError(ex); }
    }));
    render();
  }

  // ---- lista ----
  async function openEntry(id) {
    const p = await api.get(`/api/purchases/${id}`);
    const canCancel = ctx.can('purchases.cancel') && p.status === 'ativa';
    const m = openModal({
      title: `Entrada nº ${p.id}`,
      size: 'wide',
      body: `
        <dl class="kv">
          <dt>Data</dt><dd>${date(p.purchase_date)}</dd>
          <dt>Fornecedor</dt><dd>${esc(p.supplier || '—')}</dd>
          <dt>Situação</dt><dd>${statusTag(p.status)}${p.status === 'cancelada' ? ` <span class="muted">em ${datetime(p.canceled_at)} por ${esc(p.canceled_by_name || '')} — ${esc(p.cancel_reason || '')}</span>` : ''}</dd>
          <dt>Registrada por</dt><dd>${esc(p.user_name || '')} em ${datetime(p.created_at)}</dd>
          ${p.notes ? `<dt>Observações</dt><dd>${esc(p.notes)}</dd>` : ''}
        </dl>
        <div class="table-wrap"><table>
          <thead><tr><th>Produto</th><th class="num">Qtd</th><th class="num">Custo unit.</th><th class="num">Total</th><th class="num">Frete/desp. rateado</th><th class="num">Custo final/garrafa</th></tr></thead>
          <tbody>${p.items.map(i => `<tr><td>${esc(i.full_name)}</td><td class="num">${int(i.qty)}</td><td class="num">${money(i.unit_price)}</td>
            <td class="num">${money(i.total)}</td><td class="num">${money(i.extra_alloc)}</td><td class="num">${money(i.unit_cost)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><td>Total</td><td class="num">${int(p.items.reduce((s, i) => s + i.qty, 0))}</td><td></td><td class="num">${money(p.items_total)}</td>
            <td class="num">${money(p.freight + p.other_costs)}</td><td class="num">${money(p.total)}</td></tr></tfoot>
        </table></div>`,
      foot: `${canCancel ? `<button class="btn danger left" data-cancel>${icon('ban')}Cancelar entrada</button>` : ''}<button class="btn" data-close>Fechar</button>`,
    });
    m.el.querySelector('[data-cancel]')?.addEventListener('click', async () => {
      const reason = await reasonDialog({ title: `Cancelar entrada nº ${p.id}`, message: 'As garrafas desta entrada saem do estoque pelo mesmo custo com que entraram. Só é possível se elas ainda estiverem em estoque.', confirmLabel: 'Cancelar entrada' });
      if (!reason) return;
      try {
        await api.post(`/api/purchases/${p.id}/cancel`, { reason });
        toast(`Entrada nº ${p.id} cancelada.`);
        m.close();
        ctx.refreshNotifications?.();
        onSaved?.();
        loadList().catch(toastError);
      } catch (e) { toastError(e); }
    });
  }

  if (canView) {
    const pc = periodControl(q('[data-period]'), { value: '30d', onChange: p => { Object.assign(filters, p); loadList().catch(toastError); } });
    Object.assign(filters, pc.get());
    q('[data-lq]').addEventListener('input', debounce(e => { filters.q = e.target.value.trim(); loadList().catch(toastError); }));
    q('[data-lsup]').addEventListener('change', e => { filters.supplier_id = e.target.value; loadList().catch(toastError); });
    q('[data-lstatus]').addEventListener('change', e => { filters.status = e.target.value; loadList().catch(toastError); });
    q('[data-list]').addEventListener('click', e => {
      const tr = e.target.closest('tr[data-id]');
      if (tr) openEntry(tr.dataset.id).catch(toastError);
    });
  }
  await loadSuppliers();
  await loadList();
}
