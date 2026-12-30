import { api } from '../api.js';
import { icon } from '../icons.js';
import { C1, C2, C3, bucketLabel, bucketLong, chartTable, drawChart, legend } from '../charts.js';
import {
  $, confirmDialog, emptyState, kpiCard, date, debounce, emptyRow, esc, int, isoDate, money, moneyCell, openModal, pct, periodControl,
  plural, submitting, toast, toastError,
} from '../ui.js';

const kpi = (label, value, note, ico, tone, hero = false, tip = '') => kpiCard({ label, value, note, ico, tone, hero, tip });

export default async function finance(el, ctx) {
  const canExp = ctx.can('expenses.edit');
  let period = { key: 'mes' };
  let dim = 'byProduct';
  let data = null;
  let showTable = false;
  let expQ = '';

  el.innerHTML = `
    <div class="kpis lead" id="fKpis" style="--cols:3"></div>
    <div class="charts">
      <section class="panel">
        <div class="panel-head"><h2>Resultado do período</h2></div>
        <div class="panel-body flush" id="fDre"></div>
      </section>
      <section class="panel" id="fChartPanel">
        <div class="panel-head"><h2>Faturamento, custo e lucro</h2><span class="sub" id="fGran"></span><span class="grow"></span><span id="fLegend"></span><button class="btn sm" id="fTableBtn">Tabela</button></div>
        <div class="panel-body" id="fChart"></div>
      </section>
    </div>
    <section class="panel">
      <div class="panel-head"><h2>Rentabilidade</h2><span class="grow"></span>
        <div class="seg" id="fDim"><button data-d="byProduct" class="on">Produto</button><button data-d="byVariant">Produto e volume</button><button data-d="byBrand">Marca</button><button data-d="bySize">Tamanho</button><button data-d="byCategory">Categoria</button></div></div>
      <div class="panel-body flush table-wrap" id="fRank"></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Despesas operacionais</h2><span class="sub" id="eSum"></span><span class="grow"></span>
        <input id="eQ" placeholder="Pesquisar despesa" style="width:220px;height:28px">
        ${canExp ? `<button class="btn sm primary" id="eNew">${icon('plus')}Nova despesa</button>` : ''}</div>
      <div class="panel-body flush table-wrap" id="eTable"></div>
    </section>`;

  function renderDre(p) {
    const line = (label, v, cls = '') => `<tr class="${cls}"><td>${label}</td><td class="num">${moneyCell(v)}</td></tr>`;
    $('#fDre', el).innerHTML = `<table><tbody>
      ${line('Vendas brutas', p.gross_sales)}
      ${line('(−) Descontos concedidos', -p.discounts)}
      ${line('= Faturamento', p.revenue, 'strong')}
      ${line('(−) Custo das mercadorias vendidas', -p.cogs)}
      ${line('= Lucro bruto', p.gross_profit, 'strong')}
      ${line('(−) Despesas operacionais', -p.expenses)}
      ${line('(−) Perdas e avarias', -p.losses)}
      ${line('(±) Ajustes de inventário', p.adjustments)}
      ${line('= Lucro líquido estimado', p.net_profit, 'strong')}
      <tr><td class="muted">Margem bruta · margem líquida</td><td class="num">${pct(p.gross_margin)} · ${pct(p.net_margin)}</td></tr>
      <tr><td class="muted">Gasto com entradas de estoque no período</td><td class="num">${money(p.purchased_total)}</td></tr>
    </tbody></table>
    <div class="panel-body faint mono-sm">O custo de cada garrafa vendida é o custo médio ponderado do item no momento da venda (inclui frete e despesas da entrada). As entradas viram custo só quando as garrafas são vendidas.</div>`;
  }

  function renderChart() {
    const s = data.series;
    const g = data.granularity;
    $('#fGran', el).textContent = { day: 'por dia', week: 'por semana', month: 'por mês' }[g];
    const series = [
      { label: 'Faturamento', data: s.map(x => x.revenue), color: C1 },
      { label: 'Custo das mercadorias', data: s.map(x => x.cogs), color: C2 },
      { label: 'Lucro bruto', data: s.map(x => x.profit), color: C3, type: 'line' },
    ];
    $('#fLegend', el).innerHTML = legend(series);
    const cfg = { type: 'bar', labels: s.map(x => bucketLabel(x.key, g)), longLabels: s.map(x => bucketLong(x.key, g)), series };
    const box = $('#fChart', el);
    if (showTable) { box.innerHTML = chartTable(cfg); return; }
    if (!s.some(x => x.revenue || x.cogs)) { box.innerHTML = `<div class="chart-box">${emptyState('Nenhuma venda no período', 'finance', 'Escolha outro período no seletor acima.')}</div>`; return; }
    box.innerHTML = '<div class="chart-box"><canvas></canvas></div>';
    drawChart($('canvas', box), cfg);
  }

  function renderRank() {
    const rows = data[dim];
    const first = { byProduct: 'Produto', byVariant: 'Produto / volume', byBrand: 'Marca', bySize: 'Tamanho', byCategory: 'Categoria' }[dim];
    const tot = rows.reduce((a, r) => ({ units: a.units + r.units, revenue: a.revenue + r.revenue, cogs: a.cogs + r.cogs, profit: a.profit + r.profit }), { units: 0, revenue: 0, cogs: 0, profit: 0 });
    $('#fRank', el).innerHTML = `<table>
      <thead><tr><th>${first}</th><th class="num">Garrafas</th><th class="num">Faturamento</th><th class="num">Custo (CMV)</th><th class="num">Lucro bruto</th><th class="num">Margem</th><th class="num hide-sm">Participação no lucro</th></tr></thead>
      <tbody>${rows.length ? rows.map(r => `<tr><td class="cell-title">${esc(r.name)}</td><td class="num">${int(r.units)}</td><td class="num">${money(r.revenue)}</td>
        <td class="num">${money(r.cogs)}</td><td class="num">${moneyCell(r.profit)}</td><td class="num">${pct(r.margin)}</td>
        <td class="num hide-sm">${tot.profit ? pct((r.profit / tot.profit) * 100) : '—'}</td></tr>`).join('') : emptyRow(7, 'Nenhuma venda no período.')}</tbody>
      ${rows.length ? `<tfoot><tr><td>Total</td><td class="num">${int(tot.units)}</td><td class="num">${money(tot.revenue)}</td><td class="num">${money(tot.cogs)}</td>
        <td class="num">${moneyCell(tot.profit)}</td><td class="num">${pct(tot.revenue ? (tot.profit / tot.revenue) * 100 : 0)}</td><td class="hide-sm"></td></tr></tfoot>` : ''}</table>`;
  }

  async function loadExpenses() {
    const rows = await api.get('/api/expenses', { from: period.from, to: period.to, q: expQ });
    $('#eSum', el).textContent = `${rows.length} lançamento(s) · ${money(rows.reduce((s, r) => s + r.amount, 0))}`;
    $('#eTable', el).innerHTML = `<table><thead><tr><th>Data</th><th>Categoria</th><th>Descrição</th><th class="num">Valor</th><th class="hide-sm">Registrado por</th><th></th></tr></thead>
      <tbody>${rows.length ? rows.map(r => `<tr data-id="${r.id}"><td>${date(r.expense_date)}</td><td><span class="tag">${esc(r.category)}</span></td>
        <td class="cell-title">${esc(r.description)}</td><td class="num">${money(r.amount)}</td><td class="hide-sm muted">${esc(r.user_name || '')}</td>
        <td class="num nowrap">${canExp ? `<button class="btn ghost sm icon" data-act="edit" aria-label="Editar" title="Editar">${icon('edit')}</button>
        <button class="btn ghost sm icon" data-act="delete" aria-label="Excluir" title="Excluir">${icon('trash')}</button>` : ''}</td></tr>`).join('') : emptyRow(6, 'Nenhuma despesa no período.')}</tbody></table>`;
    $('#eTable', el).onclick = async e => {
      const b = e.target.closest('[data-act]');
      if (!b) return;
      const r = rows.find(x => String(x.id) === b.closest('tr').dataset.id);
      if (b.dataset.act === 'edit') return expenseForm(r);
      const ok = await confirmDialog({ title: 'Excluir despesa', message: `Excluir <b>${esc(r.description)}</b> (${money(r.amount)})?`, confirmLabel: 'Excluir', danger: true });
      if (!ok) return;
      try { await api.del(`/api/expenses/${r.id}`); toast('Despesa excluída.'); load(); } catch (ex) { toastError(ex); }
    };
  }

  function expenseForm(r) {
    const cats = ctx.settings.expense_categories;
    const m = openModal({
      title: r ? 'Editar despesa' : 'Nova despesa operacional',
      body: `<div class="grid g2">
          <label class="field"><span>Data <b>*</b></span><input type="date" data-f="expense_date" value="${r?.expense_date || isoDate()}"></label>
          <label class="field"><span>Valor (R$) <b>*</b></span><input type="number" min="0.01" step="0.01" data-f="amount" value="${r?.amount ?? ''}"></label>
          <label class="field span2"><span>Categoria <b>*</b></span><select data-f="category">${cats.map(c => `<option ${r?.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
          <label class="field span2"><span>Descrição <b>*</b></span><input data-f="description" maxlength="200" value="${esc(r?.description || '')}"></label>
        </div><div class="form-error" data-err></div>`,
      foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>',
    });
    m.el.querySelector('[data-ok]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      const body = {};
      m.el.querySelectorAll('[data-f]').forEach(i => { body[i.dataset.f] = i.value; });
      try {
        if (r) await api.put(`/api/expenses/${r.id}`, body); else await api.post('/api/expenses', body);
        m.close();
        toast('Despesa salva.');
        load();
      } catch (ex) { m.el.querySelector('[data-err]').textContent = ex.message; }
    }));
  }

  async function load() {
    data = await api.get('/api/finance/summary', { from: period.from || '2000-01-01', to: period.to });
    const p = data.pnl;
    $('#fKpis', el).innerHTML = [
      kpi('Recebido em vendas', money(p.revenue), `${plural(p.sales, "venda", "vendas")} · ${plural(p.units_sold, "garrafa", "garrafas")}`, 'coins', 'gold', true),
      kpi('Gasto com entradas de estoque', money(p.purchased_total), `${plural(p.purchases, "entrada", "entradas")} · ${plural(p.units_bought, "garrafa", "garrafas")}`, 'purchases', 'info'),
      kpi('Custo das mercadorias vendidas', money(p.cogs), 'custo médio ponderado', 'layers', 'info', false, 'Soma do custo médio de cada garrafa no momento da venda.'),
      kpi('Lucro bruto', moneyCell(p.gross_profit), `margem ${pct(p.gross_margin)}`, 'trendUp', 'pos'),
      kpi('Despesas operacionais', money(p.expenses), p.losses ? `+ ${money(p.losses)} em perdas` : 'sem perdas no período', 'receipt', 'neg'),
      kpi('Lucro líquido estimado', moneyCell(p.net_profit), `margem ${pct(p.net_margin)}`, 'wallet', p.net_profit < 0 ? 'neg' : 'pos', false, 'Lucro bruto menos despesas, perdas e ajustes de estoque.'),
    ].join('');
    renderDre(p);
    renderChart();
    renderRank();
    await loadExpenses();
  }

  const actions = ctx.setActions('<div class="top-period" id="fPeriod"></div>');
  period = periodControl($('#fPeriod', actions), { value: period.key, compact: true, onChange: v => { period = v; load().catch(toastError); } }).get();
  $('#fDim', el).addEventListener('click', e => {
    const b = e.target.closest('[data-d]');
    if (!b) return;
    dim = b.dataset.d;
    $('#fDim', el).querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    renderRank();
  });
  $('#fTableBtn', el).addEventListener('click', e => { showTable = !showTable; e.currentTarget.textContent = showTable ? 'Gráfico' : 'Tabela'; renderChart(); });
  $('#eQ', el).addEventListener('input', debounce(e => { expQ = e.target.value.trim(); loadExpenses().catch(toastError); }));
  $('#eNew', el)?.addEventListener('click', () => expenseForm(null));
  await load();
}
