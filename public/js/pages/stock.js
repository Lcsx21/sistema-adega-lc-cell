import { api } from '../api.js';
import { icon } from '../icons.js';
import { mountEntries } from './entries.js';
import { mountRestock } from './restock.js';
import {
  $, datetime, kpiCard, debounce, emptyRow, esc, int, isoDateTimeLocal, level, money, openModal, pct, periodControl,
  submitting, toNum, toast, toastError,
} from '../ui.js';

const movTypeTag = (type, label) => {
  const cls = { venda: '', compra: 'amber', entrada_venda: 'amber', perda: 'neg', ajuste_saida: 'neg', estorno_compra: 'neg', estorno_entrada_venda: 'neg' }[type] ?? '';
  return `<span class="tag ${cls}">${esc(label)}</span>`;
};

export function movementsTable(rows, { showCost, showItem = true }) {
  const cols = 6 + (showItem ? 1 : 0) + (showCost ? 2 : 0);
  return `<table><thead><tr><th>Data</th><th>Tipo</th>${showItem ? '<th>Produto</th>' : ''}<th class="num">Qtd</th><th class="num">Saldo</th>
    ${showCost ? '<th class="num">Custo unit.</th><th class="num">Custo médio após</th>' : ''}<th class="hide-sm">Origem / motivo</th><th class="hide-sm">Usuário</th></tr></thead>
    <tbody>${rows.length ? rows.map(m => `<tr>
      <td class="nowrap">${datetime(m.movement_date)}</td><td>${movTypeTag(m.type, m.type_label)}</td>
      ${showItem ? `<td class="cell-title mov-prod">${esc(m.full_name)}</td>` : ''}
      <td class="num ${m.qty < 0 ? 'neg' : ''}">${m.qty > 0 ? '+' : ''}${int(m.qty)}</td>
      <td class="num">${int(m.qty_before)} → ${int(m.qty_after)}</td>
      ${showCost ? `<td class="num">${money(m.unit_cost)}</td><td class="num">${money(m.avg_after)}</td>` : ''}
      <td class="hide-sm">${m.ref_id ? `<span class="muted">${esc(m.ref_type === 'compra' ? 'entrada' : m.ref_type)} nº ${m.ref_id}</span> ` : ''}${esc(m.reason || '')}</td>
      <td class="hide-sm muted">${esc(m.user_name || '')}</td></tr>`).join('') : emptyRow(cols, 'Nenhuma movimentação.')}</tbody></table>`;
}

export default async function stock(el, ctx) {
  const showCost = ctx.can('costs.view');
  const canAdjust = ctx.can('stock.adjust');
  const canEdit = ctx.can('products.edit');
  const f = { q: '', category_id: '', brand_id: '', size_id: '', show: 'worked' };
  const mf = { q: '', type: '' };
  const canEntry = ctx.can('purchases.create') || ctx.can('purchases.view');
  let tab = 'pos';
  let entriesMounted = false;
  let restock = null;

  const [categories, brands, sizes, types] = await Promise.all([
    api.get('/api/categories'), api.get('/api/brands'), api.get('/api/sizes'), api.get('/api/stock/movement-types'),
  ]);

  el.innerHTML = `
    <div id="sNeg"></div>
    <div class="kpis" id="sKpis" style="--cols:${ctx.can('costs.view') ? 4 : 3}"></div>
    <section class="panel">
      <div class="tabs"><button class="on" data-tab="pos">Posição de estoque</button>${canEntry ? `<button data-tab="ent">${icon('plus')}Entrada de estoque</button>` : ''}<button data-tab="mov">Movimentações</button><button data-tab="rep">${icon('purchases')}Reposição</button></div>
      <div data-pane="pos">
        <div class="panel-body"><div class="filters">
          <label class="field search"><span>Pesquisar</span><input id="sQ" placeholder="Marca, produto, volume ou código"></label>
          <label class="field"><span>Categoria</span><select id="sCat"><option value="">Todas</option>${categories.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
          <label class="field"><span>Marca</span><select id="sBrand"><option value="">Todas</option>${brands.map(b => `<option value="${b.id}">${esc(b.name)}</option>`).join('')}</select></label>
          <label class="field"><span>Volume</span><select id="sSize"><option value="">Todos</option>${sizes.map(s => `<option value="${s.id}">${esc(s.label)}</option>`).join('')}</select></label>
          <label class="field"><span>Mostrar</span><select id="sShow">
            <option value="worked">Itens que a loja trabalha</option><option value="in_stock">Com saldo</option>
            <option value="low">Estoque baixo</option><option value="all">Todo o catálogo</option></select></label>
        </div></div>
        <div class="panel-body flush table-wrap" id="sTable"></div>
      </div>
      ${canEntry ? '<div data-pane="ent" hidden></div>' : ''}
      <div data-pane="rep" hidden></div>
      <div data-pane="mov" hidden>
        <div class="panel-body"><div class="filters">
          <div class="filters" id="mPeriod"></div>
          <label class="field search"><span>Pesquisar</span><input id="mQ" placeholder="Produto, motivo ou usuário"></label>
          <label class="field"><span>Tipo</span><select id="mType"><option value="">Todos</option>${Object.entries(types).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
        </div></div>
        <div class="panel-body flush table-wrap" id="mTable"></div>
      </div>
    </section>`;

  const acts = ctx.setActions(`${canAdjust ? `<button class="btn" data-adj>${icon('adjust')}Ajuste / perda</button>` : ''}${ctx.can('purchases.create') ? `<button class="btn primary" data-ent>${icon('plus')}Entrada de estoque</button>` : ''}`);
  acts.querySelector('[data-adj]')?.addEventListener('click', () => adjust(null).catch(toastError));
  acts.querySelector('[data-ent]')?.addEventListener('click', () => showTab('ent'));

  // Aviso de estoque negativo, com regularização em um clique
  async function checkNegatives() {
    const box = $('#sNeg', el);
    if (!box) return;
    const neg = (await api.get('/api/variants')).filter(v => v.qty < 0);
    if (!neg.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="callout neg neg-fix">
      <div><b>${neg.length === 1 ? '1 produto está' : `${neg.length} produtos estão`} com estoque negativo</b>
        <span>${neg.map(v => `${esc(v.full_name)} (${int(v.qty)})`).join(' · ')}</span>
        <span class="faint">Isso acontece quando uma venda é registrada sem a garrafa no estoque. A regularização registra a entrada que faltou, com o custo usado em cada venda, e deixa o estoque em zero. Não altera vendas nem lucro.</span></div>
      ${ctx.can('stock.adjust') ? `<button class="btn primary" data-regularize>${icon('check')}Regularizar estoque</button>` : ''}
    </div>`;
    box.querySelector('[data-regularize]')?.addEventListener('click', e => submitting(e.currentTarget, async () => {
      try {
        const r = await api.post('/api/stock/regularize', {});
        toast(`Estoque regularizado: ${r.items.map(i => `${i.name} +${i.qty}`).join(', ')}.`);
        ctx.refreshNotifications?.();
        await Promise.all([checkNegatives(), loadPos()]);
      } catch (err) { toastError(err); }
    }));
  }

  let rows = [];
  async function loadPos() {
    const params = { q: f.q, category_id: f.category_id, brand_id: f.brand_id, size_id: f.size_id };
    if (f.show === 'worked') params.worked = 1;
    if (f.show === 'in_stock') params.in_stock = 1;
    if (f.show === 'low') params.low = 1;
    rows = await api.get('/api/variants', params);
    const pos = rows.filter(v => v.qty > 0);
    $('#sKpis', el).innerHTML = `
      ${kpiCard({ label: 'Garrafas em estoque', value: int(pos.reduce((s, v) => s + v.qty, 0)), note: 'nos itens filtrados', ico: 'bottle', tone: 'gold', hero: true })}
      ${showCost ? kpiCard({ label: 'Valor investido (custo)', value: money(pos.reduce((s, v) => s + v.stock_value, 0)), note: 'custo médio ponderado', ico: 'wallet', tone: 'info' }) : ''}
      ${kpiCard({ label: 'Valor a preço de venda', value: money(pos.reduce((s, v) => s + v.qty * v.sale_price, 0)), note: 'preços cadastrados', ico: 'coins', tone: 'gold' })}
      ${kpiCard({ label: 'Itens com estoque baixo', value: `<span class="${rows.some(v => v.low) ? 'neg' : ''}">${int(rows.filter(v => v.low).length)}</span>`, note: 'no mínimo ou abaixo', ico: 'alert', tone: rows.some(v => v.low) ? 'neg' : '' })}`;
    const cols = 6 + (showCost ? 3 : 0);
    $('#sTable', el).innerHTML = `<table>
      <thead><tr><th>Produto</th><th class="hide-sm">Categoria</th><th>Estoque</th>
      ${showCost ? '<th class="num">Custo médio</th>' : ''}<th class="num">Preço de venda</th>
      ${showCost ? '<th class="num">Valor investido</th><th class="num">Margem est.</th>' : ''}<th class="num hide-sm">Código</th><th></th></tr></thead>
      <tbody>${rows.length ? rows.map(v => `<tr data-id="${v.id}">
        <td><div class="cell-title">${esc(v.brand)} ${esc(v.product)}</div><div class="cell-sub">${esc(v.size)}${v.active ? '' : ' · inativo'}</div></td>
        <td class="hide-sm muted">${esc(v.category)}</td>
        <td>${level(v.qty, v.min_stock, { low: v.low })}</td>
        ${showCost ? `<td class="num">${v.avg_cost ? money(v.avg_cost) : '—'}</td>` : ''}
        <td class="num">${v.sale_price ? money(v.sale_price) : '<span class="faint">sem preço</span>'}</td>
        ${showCost ? `<td class="num">${money(v.stock_value)}</td><td class="num">${v.margin == null ? '—' : `<span class="${v.margin < 0 ? 'neg' : ''}">${pct(v.margin)}</span>`}</td>` : ''}
        <td class="num hide-sm muted">${esc(v.sku || '')}</td>
        <td class="num nowrap">
          ${canEdit ? `<button class="btn ghost sm icon" data-act="edit" title="Preço e estoque mínimo" aria-label="Editar preço e mínimo">${icon('edit')}</button>` : ''}
          ${canAdjust ? `<button class="btn ghost sm icon" data-act="adjust" title="Ajuste / perda" aria-label="Ajustar estoque">${icon('adjust')}</button>` : ''}
          <button class="btn ghost sm icon" data-act="history" title="Histórico" aria-label="Histórico de movimentações">${icon('history')}</button>
        </td></tr>`).join('') : emptyRow(cols, f.show === 'worked' && !f.q ? 'Nenhum item movimentado ainda. Use a aba Entrada de estoque para lançar o que você tem, ou escolha "Todo o catálogo".' : 'Nenhum item encontrado.')}</tbody></table>`;
  }

  async function loadMov() {
    const data = await api.get('/api/stock/movements', { from: mf.from, to: mf.to, q: mf.q, type: mf.type });
    $('#mTable', el).innerHTML = movementsTable(data, { showCost });
  }

  async function adjust(variant) {
    const variants = variant ? [variant] : await api.get('/api/variants');
    let selected = variant;
    const m = openModal({
      title: 'Ajuste de estoque',
      body: `
        ${variant ? `<div class="callout"><b class="cell-title">${esc(variant.full_name)}</b> · estoque atual ${int(variant.qty)}${showCost ? ` · custo médio ${money(variant.avg_cost)}` : ''}</div>`
          : `<label class="field"><span>Produto <b>*</b></span><select data-v><option value="">Selecione…</option>${variants.map(v => `<option value="${v.id}">${esc(v.full_name)} (estoque ${v.qty})</option>`).join('')}</select></label>`}
        <label class="field"><span>Tipo <b>*</b></span><select data-type>
          <option value="perda">Perda / avaria (garrafa quebrada, vencida, extraviada)</option>
          <option value="ajuste_saida">Ajuste de saída (contagem menor que o sistema)</option>
          <option value="ajuste_entrada">Ajuste de entrada (contagem maior que o sistema)</option></select></label>
        <div class="grid g2">
          <label class="field"><span>Quantidade <b>*</b></span><input type="number" min="1" step="1" data-qty value="1"></label>
          <label class="field" data-costf hidden><span>Custo unitário (R$)</span><input type="number" min="0" step="0.01" data-cost><small>Em branco usa o custo médio atual.</small></label>
        </div>
        <label class="field"><span>Data e hora</span><input type="datetime-local" data-date value="${isoDateTimeLocal()}"></label>
        <label class="field"><span>Motivo <b>*</b></span><textarea data-reason maxlength="300"></textarea></label>
        <div class="callout" data-preview></div>
        <div class="form-error" data-err></div>`,
      foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>Registrar</button>',
    });
    const q = s => m.el.querySelector(s);
    const preview = () => {
      const type = q('[data-type]').value;
      q('[data-costf]').hidden = type !== 'ajuste_entrada';
      if (!selected) { q('[data-preview]').textContent = 'Selecione o produto.'; return; }
      const n = Math.max(0, Math.trunc(toNum(q('[data-qty]').value)));
      const after = selected.qty + (type === 'ajuste_entrada' ? n : -n);
      q('[data-preview]').innerHTML = `Estoque: ${int(selected.qty)} → <b class="${after < 0 ? 'neg' : ''}">${int(after)}</b>${after < 0 ? ' · ajustes não podem deixar o estoque negativo' : ''}`;
    };
    q('[data-v]')?.addEventListener('change', e => { selected = variants.find(v => String(v.id) === e.target.value) || null; preview(); });
    q('[data-type]').addEventListener('change', preview);
    q('[data-qty]').addEventListener('input', preview);
    preview();
    q('[data-ok]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      if (!selected) { q('[data-err]').textContent = 'Selecione o produto.'; return; }
      try {
        const r = await api.post('/api/stock/adjust', {
          variant_id: selected.id, type: q('[data-type]').value, qty: q('[data-qty]').value,
          unit_cost: q('[data-cost]').value, reason: q('[data-reason]').value, date: q('[data-date]').value,
        });
        m.close();
        toast(`Estoque de ${selected.full_name} atualizado: ${int(r.qty)}.`);
        loadPos().catch(toastError);
        if (tab === 'mov') loadMov().catch(toastError);
      } catch (ex) { q('[data-err]').textContent = ex.message; }
    }));
  }

  async function editVariant(v) {
    const m = openModal({
      title: v.full_name,
      body: `<div class="grid g2">
          <label class="field"><span>Preço de venda (R$)</span><input type="number" min="0" step="0.01" data-price value="${v.sale_price || ''}"></label>
          <label class="field"><span>Estoque mínimo</span><input type="number" min="0" step="1" data-min value="${v.min_stock}"></label>
          <label class="field span2"><span>Código / SKU</span><input data-sku maxlength="40" value="${esc(v.sku || '')}" placeholder="automático"><small>Em branco, o código é gerado automaticamente.</small></label>
        </div>
        ${showCost && v.avg_cost ? `<div class="callout" data-margin></div>` : ''}
        <div class="form-error" data-err></div>`,
      foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>',
    });
    const q = s => m.el.querySelector(s);
    const margin = () => {
      const box = q('[data-margin]');
      if (!box) return;
      const p = toNum(q('[data-price]').value);
      box.innerHTML = p > 0 ? `Custo médio ${money(v.avg_cost)} · lucro por garrafa <b>${money(p - v.avg_cost)}</b> · margem ${pct(((p - v.avg_cost) / p) * 100)}` : `Custo médio ${money(v.avg_cost)}`;
    };
    q('[data-price]').addEventListener('input', margin);
    margin();
    q('[data-ok]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      try {
        await api.put(`/api/variants/${v.id}`, { sale_price: q('[data-price]').value || 0, min_stock: q('[data-min]').value || 0, sku: q('[data-sku]').value });
        m.close();
        toast('Item atualizado.');
        loadPos().catch(toastError);
      } catch (ex) { q('[data-err]').textContent = ex.message; }
    }));
  }

  async function history(v) {
    const data = await api.get('/api/stock/movements', { variant_id: v.id, limit: 1000 });
    openModal({ title: `Histórico · ${v.full_name}`, size: 'xwide', body: `<div class="table-wrap">${movementsTable(data, { showCost, showItem: false })}</div>`, foot: '<button class="btn" data-close>Fechar</button>' });
  }

  $('#sTable', el).addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const v = rows.find(x => String(x.id) === b.closest('tr').dataset.id);
    ({ edit: editVariant, adjust, history })[b.dataset.act](v).catch(toastError);
  });
  const SUB = { pos: '', ent: 'entrada', mov: 'movimentacoes', rep: 'reposicao' };
  function showTab(name, { fromNav = false } = {}) {
    if (name === 'ent' && !canEntry) name = 'pos';
    tab = name;
    if (!fromNav) ctx.setSub?.(SUB[tab]);
    el.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x.dataset.tab === tab));
    el.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== tab; });
    if (tab === 'ent') {
      if (!entriesMounted) {
        entriesMounted = true;
        mountEntries($('[data-pane="ent"]', el), ctx, { onSaved: () => Promise.all([loadPos(), checkNegatives()]).catch(toastError) }).catch(toastError);
      }
      if (window.innerWidth > 760) setTimeout(() => el.querySelector('[data-pane="ent"] [data-search]')?.focus(), 50);
      return;
    }
    if (tab === 'rep') {
      if (restock) restock.reload().catch(toastError);
      else mountRestock($('[data-pane="rep"]', el), ctx).then(r => { restock = r; }).catch(toastError);
      return;
    }
    (tab === 'mov' ? loadMov : loadPos)().catch(toastError);
  }
  el.querySelector('.tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]');
    if (b) showTab(b.dataset.tab);
  });
  $('#sQ', el).addEventListener('input', debounce(e => { f.q = e.target.value.trim(); loadPos().catch(toastError); }));
  for (const [id, key] of [['#sCat', 'category_id'], ['#sBrand', 'brand_id'], ['#sSize', 'size_id'], ['#sShow', 'show']]) {
    $(id, el).addEventListener('change', e => { f[key] = e.target.value; loadPos().catch(toastError); });
  }
  const pc = periodControl($('#mPeriod', el), { value: '30d', onChange: p => { Object.assign(mf, p); loadMov().catch(toastError); } });
  Object.assign(mf, pc.get());
  $('#mQ', el).addEventListener('input', debounce(e => { mf.q = e.target.value.trim(); loadMov().catch(toastError); }));
  $('#mType', el).addEventListener('change', e => { mf.type = e.target.value; loadMov().catch(toastError); });
  await Promise.all([loadPos(), checkNegatives()]);
  const fromSub = sub => ({ entrada: 'ent', movimentacoes: 'mov', reposicao: 'rep' })[sub] || 'pos';
  ctx.onSubroute?.(sub => showTab(fromSub(sub), { fromNav: true }));
  if (fromSub(ctx.sub) !== 'pos') showTab(fromSub(ctx.sub), { fromNav: true });
}
