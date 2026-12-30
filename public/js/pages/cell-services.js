import { api } from '../api.js';
import { icon } from '../icons.js';
import { suggestLabor } from '../cell.js';
import { mountPrices } from './cell-prices.js';
import { $, confirmDialog, esc, money, submitting, toast, toastError } from '../ui.js';

/** Serviços (mão de obra e garantia) e a tabela de preços das peças por aparelho. */
export default async function cellServices(el, ctx) {
  const canCfg = ctx.can('repairs.config');
  const dis = canCfg ? '' : 'disabled';
  let services = [];
  let prices = null;
  const cfg = await api.get('/api/repairs/config');

  el.innerHTML = `
    <section class="panel" id="priceTable"></section>
    <section class="panel" id="svcPanel">
      <div class="panel-head"><h2>Serviços e mão de obra</h2><span class="sub">mão de obra sugerida = % do valor da peça, nunca abaixo do mínimo</span></div>
      <div class="panel-body flush table-wrap" id="svcTable"></div>
      ${canCfg ? `<div class="panel-body"><div class="filters svc-new">
        <label class="field"><span>Novo serviço</span><input id="svcName" maxlength="80" placeholder="Ex.: Troca de tampa traseira"></label>
        <label class="field"><span>% da peça</span><input id="svcPct" type="number" min="0" step="0.1" value="${cfg.cell_default_labor_pct || 30}"></label>
        <label class="field"><span>Mínimo (R$)</span><input id="svcLabor" type="number" min="0" step="0.01" placeholder="0,00"></label>
        <label class="field"><span>Garantia (dias)</span><input id="svcWarr" type="number" min="0" step="1" value="90"></label>
        <button class="btn primary" id="svcAdd">${icon('plus')}Adicionar</button>
      </div></div>` : ''}
    </section>
    <p class="faint mono-sm" style="margin:0 2px">Taxas da maquininha, dados do recibo e a mensagem de aparelho pronto ficam em <a href="#/configuracoes">Configurações</a> (com o LC Cell escolhido).</p>`;

  async function load() {
    services = await api.get('/api/repairs/services', { all: '1' });
    $('#svcTable', el).innerHTML = `<table>
      <thead><tr><th>Serviço</th><th class="num">% da peça</th><th class="num">Mínimo</th><th class="num hide-sm">Exemplo: peça de R$ 300</th><th class="num">Garantia</th><th class="num hide-sm">Usado em</th><th></th></tr></thead>
      <tbody>${services.map(s => `<tr data-id="${s.id}" class="${s.active ? '' : 'canceled'}">
        <td><input class="svc-in svc-name" data-f="name" value="${esc(s.name)}" maxlength="80" ${dis} aria-label="Nome do serviço">${s.active ? '' : ' <span class="tag">inativo</span>'}</td>
        <td class="num"><span class="svc-money"><input class="svc-in num svc-days ${s.labor_pct || s.labor ? '' : 'svc-empty'}" data-f="labor_pct" type="number" min="0" step="0.1" value="${s.labor_pct}" ${dis} aria-label="% da peça para ${esc(s.name)}"><span>%</span></span></td>
        <td class="num"><span class="svc-money"><span>R$</span><input class="svc-in num" data-f="labor" type="number" min="0" step="0.01" value="${s.labor || ''}" placeholder="0,00" ${dis} aria-label="Mão de obra mínima de ${esc(s.name)}"></span></td>
        <td class="num hide-sm muted">${money(suggestLabor(s, 300).value)}</td>
        <td class="num"><span class="svc-money"><input class="svc-in num svc-days" data-f="warranty_days" type="number" min="0" step="1" value="${s.warranty_days}" ${dis} aria-label="Garantia em dias"><span>dias</span></span></td>
        <td class="num hide-sm muted">${s.uses} OS</td>
        <td class="num keep nowrap">${canCfg ? (s.active
          ? `<button class="btn ghost sm icon" data-del aria-label="Excluir" title="${s.uses ? 'Desativar (já usado em ordens)' : 'Excluir'}">${icon('trash')}</button>`
          : '<button class="btn ghost sm" data-react>Reativar</button>') : ''}</td></tr>`).join('')}</tbody></table>
      <div class="panel-body"><p class="muted mono-sm">Ao digitar o valor da peça na calculadora ou na ordem de serviço, a mão de obra é preenchida com a sugestão (arredondada para cima, de R$ 5 em R$ 5). Você sempre pode trocar o valor naquele conserto.</p></div>`;
    // A tabela de preços usa a regra de mão de obra dos serviços: recarrega quando a regra muda.
    if (prices) prices.reload();
  }

  if (canCfg) {
    $('#svcTable', el).addEventListener('change', async e => {
      const tr = e.target.closest('tr[data-id]');
      const f = e.target.dataset.f;
      if (!tr || !f) return;
      try {
        await api.put(`/api/repairs/services/${tr.dataset.id}`, { [f]: e.target.value === '' && f !== 'name' ? 0 : e.target.value });
        const s = services.find(x => String(x.id) === tr.dataset.id);
        toast(f === 'labor' ? `Mínimo de ${s.name}: ${money(Number(e.target.value) || 0)}.` : f === 'labor_pct' ? `${s.name}: ${e.target.value || 0}% da peça.` : 'Serviço atualizado.');
        load().catch(toastError);
      } catch (ex) { toastError(ex); load().catch(toastError); }
    });
    $('#svcTable', el).addEventListener('click', async e => {
      const tr = e.target.closest('tr[data-id]');
      if (!tr) return;
      const s = services.find(x => String(x.id) === tr.dataset.id);
      try {
        if (e.target.closest('[data-react]')) {
          await api.put(`/api/repairs/services/${s.id}`, { active: true });
          return load();
        }
        if (!e.target.closest('[data-del]')) return;
        const ok = await confirmDialog({ title: s.uses ? 'Desativar serviço' : 'Excluir serviço', message: s.uses ? `<b>${esc(s.name)}</b> já foi usado em ordens de serviço. Ele será desativado e deixa de aparecer na calculadora.` : `Excluir <b>${esc(s.name)}</b>?`, confirmLabel: s.uses ? 'Desativar' : 'Excluir', danger: true });
        if (!ok) return;
        await api.del(`/api/repairs/services/${s.id}`);
        toast(s.uses ? 'Serviço desativado.' : 'Serviço excluído.');
        load();
      } catch (ex) { toastError(ex); }
    });
    $('#svcAdd', el).addEventListener('click', e => submitting(e.currentTarget, async () => {
      try {
        await api.post('/api/repairs/services', { name: $('#svcName', el).value, labor_pct: $('#svcPct', el).value || 0, labor: $('#svcLabor', el).value || 0, warranty_days: $('#svcWarr', el).value || 0 });
        $('#svcName', el).value = ''; $('#svcLabor', el).value = '';
        toast('Serviço adicionado.');
        load();
      } catch (ex) { toastError(ex); }
    }));
  }
  await load();
  prices = await mountPrices($('#priceTable', el), ctx, { cfg, getServices: () => services });
  const goSub = sub => (sub === 'precos' ? $('#priceTable', el) : $('#svcPanel', el)).scrollIntoView({ block: 'start', behavior: 'smooth' });
  ctx.onSubroute?.(goSub);
  if (ctx.sub === 'precos') goSub('precos');
}
