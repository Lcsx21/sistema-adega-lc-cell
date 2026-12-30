import { api } from '../api.js';
import { icon } from '../icons.js';
import { STATUS, osNum, osTag } from '../cell.js';
import { custCode } from '../receipt.js';
import { $, date, esc, int, kpiCard, money, moneyCell, pct, periodControl, toastError } from '../ui.js';

/** Painel do LC Cell: consertos em aberto, prontos para retirada e o resultado do período. */
export default async function cellDashboard(el, ctx) {
  const showCost = ctx.can('costs.view');
  let period = { key: 'mes' };
  const cellName = ctx.settings.cell_name || 'LC Cell';
  const adegaName = ctx.settings.store_name || 'Adega';

  if (ctx.can('repairs.edit')) {
    ctx.setActions(`<a class="btn" href="#/calculadora">${icon('calc')}Calculadora</a><a class="btn primary" href="#/ordens?nova">${icon('plus')}Nova ordem de serviço</a>`);
  }
  el.innerHTML = `
    <div class="filters" id="cdPeriod" style="margin-bottom:16px"></div>
    <div class="kpis" id="cdKpis" style="--cols:4"></div>
    <div class="grid g2" style="align-items:start;margin-top:20px">
      <section class="panel">
        <div class="panel-head"><h2>Consertos em aberto</h2><span class="sub" id="cdOpenSub"></span><a class="btn ghost sm" href="#/ordens" style="margin-left:auto">Ver todas</a></div>
        <div class="panel-body flush table-wrap" id="cdOpen"></div>
      </section>
      <div class="grid" style="align-content:start">
        <section class="panel">
          <div class="panel-head"><h2>Situação das ordens</h2></div>
          <div class="panel-body" id="cdStatus"></div>
        </section>
        <section class="panel" id="cdCombined" hidden></section>
      </div>
    </div>`;

  async function load() {
    const d = await api.get('/api/repairs/summary', { from: period.from, to: period.to });
    const c = d.cell;
    const ready = d.counts.pronto;
    const open = d.open.length;
    $('#cdKpis', el).innerHTML = [
      kpiCard({ label: 'Faturado em consertos', value: money(c.revenue), ico: 'coins', tone: 'gold', note: `${int(c.orders)} entregue(s) · ticket médio ${money(c.avg_ticket)}` }),
      showCost ? kpiCard({ label: 'Lucro dos consertos', value: moneyCell(c.profit), ico: 'trendUp', tone: c.profit < 0 ? 'neg' : 'pos', note: `peças ${money(c.parts_cost)}${c.card_fees ? ` · taxas ${money(c.card_fees)}` : ''} · margem ${pct(c.margin)}` })
        : kpiCard({ label: 'Consertos entregues', value: int(c.orders), ico: 'check', tone: 'pos' }),
      kpiCard({ label: 'Em aberto', value: int(open), ico: 'wrench', tone: 'info', note: `${money(d.pending_value)} a receber (aprovados)` }),
      kpiCard({ label: 'Prontos para retirada', value: `<span class="${ready ? 'pos' : ''}">${int(ready)}</span>`, ico: 'phone', tone: ready ? 'pos' : '', note: ready ? 'avise os clientes' : 'nenhum aguardando' }),
    ].join('');

    $('#cdOpenSub', el).textContent = open ? `${open} aparelho(s)` : '';
    $('#cdOpen', el).innerHTML = `<table><thead><tr><th>OS</th><th>Aparelho</th><th class="hide-sm">Cliente</th><th class="num">Total</th><th>Situação</th></tr></thead>
      <tbody>${open ? d.open.map(o => `<tr class="clickable" data-id="${o.id}"><td><b>${osNum(o.id)}</b><div class="cell-sub">${date(o.created_at)}</div></td>
        <td><div class="cell-title">${esc(o.device_model || '—')}</div><div class="cell-sub">${esc(o.items_desc || '')}</div></td>
        <td class="hide-sm">${o.customer ? `${esc(o.customer)}${o.customer_code ? `<div class="cell-sub">cód. ${custCode(o.customer_code)}</div>` : ''}` : '—'}</td>
        <td class="num">${money(o.total)}</td><td class="keep">${osTag(o.status)}</td></tr>`).join('')
        : `<tr><td colspan="5"><div class="empty">Nenhum conserto em aberto.${ctx.can('repairs.edit') ? ' <a href="#/ordens?nova">Abrir uma ordem de serviço</a>' : ''}</div></td></tr>`}</tbody></table>`;

    const total = Object.values(d.counts).reduce((a, b) => a + b, 0) || 1;
    $('#cdStatus', el).innerHTML = `<div class="os-bars">${Object.keys(STATUS).map(s => `<a class="os-bar" href="#/ordens">
        <span class="ob-label">${STATUS[s].label}</span><span class="ob-track"><span class="ob-fill os-${s}" style="width:${Math.round((d.counts[s] / total) * 100)}%"></span></span><b>${int(d.counts[s])}</b></a>`).join('')}</div>`;

    const comb = $('#cdCombined', el);
    if (d.adega && showCost) {
      comb.hidden = false;
      const sum = d.adega.gross_profit + c.profit;
      comb.innerHTML = `<div class="panel-head"><h2>Resultado somado</h2><span class="sub">lucro antes das despesas, no período</span></div>
        <div class="panel-body"><div class="summary">
          <div><span class="muted">${esc(adegaName)} · lucro bruto das vendas</span><span>${moneyCell(d.adega.gross_profit)}</span></div>
          <div><span class="muted">${esc(cellName)} · lucro dos consertos</span><span>${moneyCell(c.profit)}</span></div>
          <div><span>Total dos dois negócios</span><span class="total">${moneyCell(sum)}</span></div>
          <div><span class="muted">Faturamento somado</span><span>${money(d.adega.revenue + c.revenue)}</span></div>
        </div></div>`;
    } else comb.hidden = true;
  }

  const pc = periodControl($('#cdPeriod', el), { value: period.key, onChange: p => { period = p; load().catch(toastError); } });
  period = { key: period.key, ...pc.get() };
  $('#cdOpen', el).addEventListener('click', e => {
    const tr = e.target.closest('tr[data-id]');
    if (tr) ctx.navigate(`ordens?os=${tr.dataset.id}`);
  });
  await load();
}
