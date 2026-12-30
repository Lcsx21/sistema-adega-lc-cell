import { api } from '../api.js';
import { icon } from '../icons.js';
import { C1, C2, C3, bucketLabel, bucketLong, chartTable, drawChart, legend } from '../charts.js';
import {
  $, date, deltaBadge, deltaPct, emptyState, esc, int, kpiCard, level, money, moneyCell, pct,
  periodControl, periodLabel, plural, toastError,
} from '../ui.js';

const GRAN_SUB = { day: 'últimos 30 dias', week: 'últimas 12 semanas', month: 'últimos 12 meses' };
const segGran = (name, on) => `<div class="seg" data-gran="${name}">${[['day', 'Diário'], ['week', 'Semanal'], ['month', 'Mensal']]
  .map(([g, l]) => `<button data-g="${g}" class="${g === on ? 'on' : ''}">${l}</button>`).join('')}</div>`;

export default async function dashboard(el, ctx) {
  let period = { key: '30d' };
  const gran = { sales: 'day', profit: 'week' };
  let profitView = 'bar';
  let data = null;
  const tableMode = {};
  const first = (ctx.user.name || '').trim().split(/\s+/)[0];
  const today = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });
  const hour = new Date().getHours();
  const hello = hour < 12 ? 'Bom dia' : hour < 18 ? 'Boa tarde' : 'Boa noite';
  ctx.setHeader({ kicker: today, title: `${hello}, ${first}!`, description: ctx.settings?.banner_message || `Aqui está o resumo da ${ctx.settings?.store_name || 'sua adega'}.` });

  el.innerHTML = `
    <section class="panel" id="onboard" hidden>
      <div class="panel-head"><h2>Primeiros passos</h2><span class="sub">o painel se preenche conforme você registra entradas e vendas</span></div>
      <div class="onboard">
        <a href="#/produtos"><span class="step">1</span><b>Confira o catálogo</b><span>Marque os volumes que você trabalha e cadastre o que faltar.</span></a>
        <a href="#/estoque?entrada"><span class="step">2</span><b>Registre a entrada no estoque</b><span>Em Estoque → Entrada de estoque, com o custo de cada garrafa.</span></a>
        <a href="#/estoque"><span class="step">3</span><b>Defina os preços de venda</b><span>No estoque, use o lápis em cada item.</span></a>
        <a href="#/vendas"><span class="step">4</span><b>Registre as vendas</b><span>O lucro de cada venda é calculado na hora.</span></a>
      </div>
    </section>
    <div class="kpis lead" id="kpiMain" style="--cols:3"></div>
    <div class="section-label">Este mês</div>
    <div class="kpis compact" id="kpiMonth" style="--cols:5"></div>
    <div class="charts">
      <section class="panel" data-chart="sales">
        <div class="panel-head"><h2>Desempenho de vendas</h2><span class="sub" data-sub></span>
          <div class="chart-tools">${segGran('sales', gran.sales)}<span class="grow"></span><button class="btn sm" data-table>${icon('reports')}Tabela</button></div></div>
        <div class="panel-body"><div data-legend class="chart-legend"></div><div class="chart-box tall"></div></div>
      </section>
      <section class="panel" data-chart="profit">
        <div class="panel-head"><h2>Evolução do lucro</h2><span class="sub" data-sub></span>
          <div class="chart-tools">${segGran('profit', gran.profit)}
          <div class="seg" data-view><button data-v="bar" class="on">Barras</button><button data-v="line">Linhas</button></div>
          <span class="grow"></span><button class="btn sm" data-table>${icon('reports')}Tabela</button></div></div>
        <div class="panel-body"><div data-legend class="chart-legend"></div><div class="chart-box tall"></div></div>
      </section>
    </div>
    <div class="charts three">
      <section class="panel"><div class="panel-head"><h2>Mais vendidos</h2><span class="sub" data-psub></span></div><div class="panel-body" id="topSold"></div></section>
      <section class="panel"><div class="panel-head"><h2>Maior margem</h2><span class="sub" data-psub></span></div><div class="panel-body" id="topMargin"></div></section>
      <section class="panel"><div class="panel-head"><h2>Alertas de estoque</h2><span class="grow"></span><a class="btn sm" href="#/estoque">Ver estoque</a></div><div class="panel-body flush" id="lowStock"></div></section>
    </div>
    <div class="charts">
      <section class="panel"><div class="panel-head"><h2>Últimas vendas</h2><span class="grow"></span><a class="btn sm" href="#/vendas">Ver todas</a></div><div class="panel-body flush table-wrap" id="recentSales"></div></section>
      <section class="panel"><div class="panel-head"><h2>Últimas entradas</h2><span class="grow"></span><a class="btn sm" href="#/estoque?entrada">Ver todas</a></div><div class="panel-body flush table-wrap" id="recentPurchases"></div></section>
    </div>`;

  const actions = ctx.setActions(`<div class="top-period" id="dashPeriod"></div>${ctx.can('sales.create') ? `<a class="btn primary" href="#/vendas">${icon('plus')}<span>Nova venda</span></a>` : ''}`);
  period = periodControl($('#dashPeriod', actions), { value: period.key, compact: true, onChange: p => { period = p; load().catch(toastError); } }).get();

  el.querySelectorAll('[data-gran]').forEach(seg => seg.addEventListener('click', e => {
    const b = e.target.closest('button[data-g]');
    if (!b) return;
    gran[seg.dataset.gran] = b.dataset.g;
    seg.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    drawCharts();
  }));
  $('[data-view]', el).addEventListener('click', e => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    profitView = b.dataset.v;
    $('[data-view]', el).querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    drawCharts();
  });
  el.querySelectorAll('[data-table]').forEach(btn => btn.addEventListener('click', () => {
    const name = btn.closest('[data-chart]').dataset.chart;
    tableMode[name] = !tableMode[name];
    btn.innerHTML = tableMode[name] ? `${icon('trendUp')}Gráfico` : `${icon('reports')}Tabela`;
    drawCharts();
  }));

  function renderBox(name, cfg) {
    const panel = el.querySelector(`[data-chart="${name}"]`);
    const box = $('.chart-box', panel);
    const hasData = cfg.series.some(s => s.data.some(v => v));
    $('[data-legend]', panel).innerHTML = hasData && !tableMode[name] ? legend(cfg.series, cfg.type) : '';
    box.classList.toggle('as-table', !!tableMode[name]);
    if (tableMode[name]) { box.innerHTML = chartTable(cfg); return; }
    if (!hasData) { box.innerHTML = emptyState('Sem vendas neste intervalo', 'finance', 'O gráfico aparece assim que houver vendas registradas.'); return; }
    box.innerHTML = '<canvas></canvas>';
    drawChart($('canvas', box), cfg);
  }

  function drawCharts() {
    if (!data) return;
    const g1 = gran.sales;
    const s1 = data.series[g1];
    el.querySelector('[data-chart="sales"] [data-sub]').textContent = GRAN_SUB[g1];
    renderBox('sales', {
      type: 'line', labels: s1.map(x => bucketLabel(x.key, g1)), longLabels: s1.map(x => bucketLong(x.key, g1)),
      series: [{ label: 'Faturamento', data: s1.map(x => x.revenue), color: C1, type: 'line', fill: true }],
    });

    // Faturamento e custo como barras (ou linhas); o lucro é sempre linha.
    const g2 = gran.profit;
    const s2 = data.series[g2];
    const t = profitView;
    el.querySelector('[data-chart="profit"] [data-sub]').textContent = GRAN_SUB[g2];
    renderBox('profit', {
      type: 'bar', labels: s2.map(x => bucketLabel(x.key, g2)), longLabels: s2.map(x => bucketLong(x.key, g2)),
      series: [
        { label: 'Faturamento', data: s2.map(x => x.revenue), color: C1, type: t },
        { label: 'Custo das mercadorias', data: s2.map(x => x.cogs), color: C2, type: t },
        { label: 'Lucro bruto', data: s2.map(x => x.profit), color: C3, type: 'line' },
      ],
    });
  }

  function rankList(rows, valueKey, fmt, sub, barCls = '') {
    if (!rows.length) return emptyState('Nenhuma venda no período', 'sales', 'Escolha outro período no seletor acima.');
    const max = Math.max(...rows.map(r => Math.abs(r[valueKey]))) || 1;
    return `<div class="rank-list">${rows.map((r, i) => `
      <div class="rank" title="${esc(r.name)}">
        <span class="rank-n">${i + 1}</span>
        <div class="r-body"><div class="r-line"><span class="r-name">${esc(r.name)}</span><span class="r-val">${fmt(r[valueKey])}</span></div>
          <div class="bar ${barCls}"><span style="width:${Math.max(3, (Math.abs(r[valueKey]) / max) * 100)}%"></span></div>
          <span class="r-sub">${sub(r)}</span></div>
      </div>`).join('')}</div>`;
  }

  async function load() {
    data = await api.get('/api/dashboard', { from: period.key === 'tudo' ? '2000-01-01' : period.from, to: period.to });
    const p = data.periodPnl;
    const prev = data.prevPnl;
    const t = data.totals;
    const m = data.month;
    const pm = data.prevMonth;
    const st = data.stock;
    const all = period.key === 'tudo';
    const plabel = periodLabel(period.key, period).toLowerCase();
    const cmpTip = prev ? `Comparado a ${date(prev.from)} – ${date(prev.to)}` : '';
    const d = (cur, old, opts) => (prev ? deltaBadge(deltaPct(cur, old), { tip: cmpTip, ...opts }) : '');

    $('#onboard', el).hidden = t.purchases > 0 || t.sales > 0;

    $('#kpiMain', el).innerHTML = [
      kpiCard({ label: all ? 'Faturamento total' : 'Faturamento', value: money(p.revenue), ico: 'coins', tone: 'gold', hero: true,
        note: `${plural(p.sales, 'venda', 'vendas')} · ${plabel}`, delta: d(p.revenue, prev?.revenue) }),
      kpiCard({ label: 'Lucro bruto', value: moneyCell(p.gross_profit), ico: 'trendUp', tone: 'pos',
        note: `margem de ${pct(p.gross_margin)}`, delta: d(p.gross_profit, prev?.gross_profit),
        tip: 'Faturamento menos o custo médio das garrafas vendidas.' }),
      kpiCard({ label: 'Lucro líquido estimado', value: moneyCell(p.net_profit), ico: 'wallet', tone: p.net_profit < 0 ? 'neg' : 'pos',
        note: `margem de ${pct(p.net_margin)}`, delta: d(p.net_profit, prev?.net_profit),
        tip: 'Lucro bruto menos despesas, perdas e ajustes de estoque do período.' }),
      kpiCard({ label: all ? 'Total investido' : 'Investido em entradas', value: money(p.purchased_total), ico: 'purchases', tone: 'info',
        note: plural(p.units_bought, 'garrafa comprada', 'garrafas compradas'), delta: d(p.purchased_total, prev?.purchased_total, { neutral: true }),
        tip: 'Total das entradas de estoque ativas no período, com frete e despesas.' }),
      kpiCard({ label: 'Valor do estoque', value: money(st.value_cost), ico: 'stock', tone: 'gold',
        note: `${money(st.value_sale)} a preço de venda`, tip: 'Garrafas em estoque pelo custo médio de aquisição. Valor atual, não depende do período.' }),
      kpiCard({ label: 'Garrafas disponíveis', value: int(st.bottles), ico: 'bottle', tone: 'gold',
        note: plural(st.items_in_stock, 'item com saldo', 'itens com saldo') }),
    ].join('');

    const mTip = `Comparado a ${date(pm.from)} – ${date(pm.to)}, o mesmo trecho do mês anterior`;
    const md = (cur, old, opts) => deltaBadge(deltaPct(cur, old), { tip: mTip, ...opts });
    $('#kpiMonth', el).innerHTML = [
      kpiCard({ label: 'Vendas do mês', value: money(m.revenue), ico: 'sales', tone: 'gold', note: plural(m.sales, 'venda', 'vendas'), delta: md(m.revenue, pm.revenue) }),
      kpiCard({ label: 'Lucro do mês', value: moneyCell(m.gross_profit), ico: 'trendUp', tone: 'pos', note: `margem de ${pct(m.gross_margin)}`, delta: md(m.gross_profit, pm.gross_profit) }),
      kpiCard({ label: 'Entradas do mês', value: money(m.purchased_total), ico: 'purchases', tone: 'info', note: plural(m.purchases, 'entrada', 'entradas'), delta: md(m.purchased_total, pm.purchased_total, { neutral: true }) }),
      kpiCard({ label: 'Estoque baixo', value: `<span class="${st.low_items ? 'neg' : ''}">${int(st.low_items)}</span>`, ico: 'alert', tone: st.low_items ? 'neg' : '',
        note: st.negative_items ? `<span class="neg">${plural(st.negative_items, 'item negativo', 'itens negativos')}</span>` : 'itens no mínimo ou abaixo' }),
      kpiCard({ label: 'Garrafas vendidas', value: int(m.units_sold), ico: 'bottle', tone: 'gold', note: `ticket médio ${money(m.avg_ticket)}`, delta: md(m.units_sold, pm.units_sold) }),
    ].join('');

    el.querySelectorAll('[data-psub]').forEach(x => { x.textContent = plabel; });
    $('#topSold', el).innerHTML = rankList(data.topSold, 'units', v => plural(v, 'garrafa', 'garrafas'), r => `${money(r.revenue)} em vendas`);
    $('#topMargin', el).innerHTML = rankList(data.topMargin, 'margin', v => pct(v), r => `lucro de ${money(r.profit)} · ${plural(r.units, 'garrafa', 'garrafas')}`, 'pos');

    $('#lowStock', el).innerHTML = data.low.length ? `<table>
      <thead><tr><th>Produto</th><th>Estoque</th></tr></thead>
      <tbody>${data.low.slice(0, 7).map(v => `<tr><td><div class="cell-title">${esc(v.brand)} ${esc(v.product)}</div><div class="cell-sub">${esc(v.size)} · ${esc(v.category)}</div></td>
        <td>${level(v.qty, v.min_stock, { low: true })}</td></tr>`).join('')}</tbody></table>
      ${data.low.length > 7 ? `<div class="panel-foot"><a href="#/estoque">e mais ${plural(data.low.length - 7, 'item', 'itens')} no estoque</a></div>` : ''}`
      : emptyState('Tudo em ordem', 'check', 'Nenhum item no estoque mínimo.');

    $('#recentSales', el).innerHTML = data.recentSales.length ? `<table>
      <thead><tr><th>Data</th><th>Itens</th><th class="num">Total</th><th class="num">Lucro</th></tr></thead>
      <tbody>${data.recentSales.map(s => `<tr class="${s.status === 'cancelada' ? 'canceled' : ''}"><td class="nowrap"><div class="cell-title">${date(s.sale_date)}</div><div class="cell-sub">venda nº ${s.id} · ${esc(s.sale_date.slice(11, 16))}</div></td>
        <td><span class="clip" title="${esc(s.items_desc || '')}">${esc(s.items_desc || '—')}</span>${s.status === 'cancelada' ? '<span class="tag neg">cancelada</span>' : ''}</td>
        <td class="num">${money(s.total)}</td><td class="num">${moneyCell(s.gross_profit)}</td></tr>`).join('')}</tbody></table>`
      : emptyState('Nenhuma venda registrada', 'sales');

    $('#recentPurchases', el).innerHTML = data.recentPurchases.length ? `<table>
      <thead><tr><th>Data</th><th>Fornecedor</th><th class="num">Garrafas</th><th class="num">Total</th></tr></thead>
      <tbody>${data.recentPurchases.map(c => `<tr class="${c.status === 'cancelada' ? 'canceled' : ''}"><td class="nowrap"><div class="cell-title">${date(c.purchase_date)}</div><div class="cell-sub">entrada nº ${c.id}</div></td>
        <td><span class="clip">${esc(c.supplier || 'Sem fornecedor')}</span>${c.status === 'cancelada' ? '<span class="tag neg">cancelada</span>' : ''}</td><td class="num">${int(c.units || 0)}</td><td class="num">${money(c.total)}</td></tr>`).join('')}</tbody></table>`
      : emptyState('Nenhuma entrada registrada', 'purchases');

    drawCharts();
  }

  await load();
}
