import { api } from '../api.js';
import { icon } from '../icons.js';
import { $, emptyRow, esc, int, money, pct, date, datetime, periodControl, submitting, toast, toastError } from '../ui.js';

const fmt = (v, type) => {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v !== 'number' && ['money', 'pct', 'int'].includes(type)) return esc(v);
  switch (type) {
    case 'money': return `<span class="${v < 0 ? 'neg' : ''}">${money(v)}</span>`;
    case 'pct': return pct(v);
    case 'int': return int(v);
    case 'date': return date(v);
    case 'datetime': return datetime(v);
    default: return esc(v);
  }
};

export default async function reports(el) {
  const types = await api.get('/api/reports');
  let type = types[0]?.id;
  let period = null;

  el.innerHTML = `
    <section class="panel">
      <div class="panel-body"><div class="filters">
        <label class="field"><span>Relatório</span><select id="rType">${types.map(t => `<option value="${t.id}">${esc(t.label)}</option>`).join('')}</select></label>
        <div class="filters" id="rPeriod"></div>
        <span class="grow"></span>
        <button class="btn" id="rPdf">${icon('download')}PDF</button>
        <button class="btn" id="rXlsx">${icon('download')}Excel</button>
      </div></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2 id="rTitle"></h2><span class="sub" id="rSub"></span></div>
      <div class="panel-body flush table-wrap" id="rTable"></div>
    </section>`;

  const params = () => (types.find(t => t.id === type)?.ignoresPeriod ? {} : { from: period.from || '2000-01-01', to: period.to });

  async function load() {
    const t = types.find(x => x.id === type);
    $('#rPeriod', el).style.display = t?.ignoresPeriod ? 'none' : '';
    $('#rTable', el).innerHTML = '<div class="loading">Gerando…</div>';
    const rep = await api.get(`/api/reports/${type}`, params());
    $('#rTitle', el).textContent = rep.title;
    $('#rSub', el).textContent = t.ignoresPeriod ? 'posição atual' : `${rep.period.from === '2000-01-01' ? 'todo o histórico' : date(rep.period.from)} a ${date(rep.period.to)} · ${rep.rows.length} linha(s)`;
    const right = c => ['money', 'pct', 'int'].includes(c.type);
    $('#rTable', el).innerHTML = `<table>
      <thead><tr>${rep.columns.map(c => `<th class="${right(c) ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead>
      <tbody>${rep.rows.length ? rep.rows.map(r => `<tr class="${r.strong ? 'strong' : ''} ${r.status === 'cancelada' ? 'canceled' : ''}">${rep.columns.map(c => {
        const ctype = r.type && c.key === 'value' ? r.type : c.type;
        return `<td class="${right(c) ? 'num' : ''}">${fmt(r[c.key], ctype)}</td>`;
      }).join('')}</tr>`).join('') : emptyRow(rep.columns.length, 'Nenhum registro no período.')}</tbody>
      ${rep.totals ? `<tfoot><tr>${rep.columns.map(c => `<td class="${right(c) ? 'num' : ''}">${fmt(rep.totals[c.key], c.type)}</td>`).join('')}</tr></tfoot>` : ''}
    </table>`;
  }

  async function exportAs(format, btn) {
    await submitting(btn, async () => {
      try {
        await api.download(`/api/reports/${type}/export`, { ...params(), format });
        toast(`Arquivo ${format === 'pdf' ? 'PDF' : 'Excel'} gerado.`);
      } catch (e) { toastError(e); }
    });
  }

  period = periodControl($('#rPeriod', el), { value: 'mes', onChange: p => { period = p; load().catch(toastError); } }).get();
  $('#rType', el).addEventListener('change', e => { type = e.target.value; load().catch(toastError); });
  $('#rPdf', el).addEventListener('click', e => exportAs('pdf', e.currentTarget));
  $('#rXlsx', el).addEventListener('click', e => exportAs('xlsx', e.currentTarget));
  if (!type) { $('#rTable', el).innerHTML = '<div class="empty">Nenhum relatório disponível para o seu perfil.</div>'; return; }
  await load();
}
