import { api } from '../api.js';
import { icon } from '../icons.js';
import { cardTableHtml, itemPrice, modelsDatalist, serviceLines } from '../cell.js';
import { $, esc, money, pct, round2, toNum } from '../ui.js';

/** Calculadora: custo da peça + mão de obra do serviço = preço do conserto (no Pix e no cartão). */
export default async function cellCalc(el, ctx) {
  const [services, cfg] = await Promise.all([api.get('/api/repairs/services'), api.get('/api/repairs/config')]);
  const canOrder = ctx.can('repairs.edit');
  // Vindo da tabela de preços: já traz o aparelho, o serviço e o custo da peça
  const draft = JSON.parse(sessionStorage.getItem('gb.calcDraft') || 'null');
  sessionStorage.removeItem('gb.calcDraft');
  const lines = draft?.items?.length ? draft.items.map(l => ({ ...l, warranty_days: services.find(s => s.id === l.service_id)?.warranty_days ?? '' }))
    : [{ service_id: services[0]?.id ?? null, description: services[0]?.name || '', part_cost: '', labor: '', warranty_days: services[0]?.warranty_days ?? '' }];

  el.innerHTML = `
    <div class="calc-grid">
      <section class="panel">
        <div class="panel-head"><h2>Conserto</h2><span class="sub">informe o custo da peça que você vai comprar</span></div>
        <div class="panel-body grid">
          <label class="field"><span>Aparelho</span><input id="calcModel" list="calcModels" maxlength="80" placeholder="Ex.: iPhone 13 Pro"></label>
          ${modelsDatalist('calcModels')}
          <div class="svc-lines" id="calcLines"></div>
          <div><button class="btn ghost sm" id="calcAdd">${icon('plus')}Adicionar outro serviço</button></div>
          <label class="field" style="max-width:220px"><span>Desconto (R$)</span><input type="number" min="0" step="0.01" id="calcDiscount" placeholder="0,00"></label>
          ${ctx.can('repairs.config') ? `<p class="muted mono-sm">Ao digitar o valor da peça, a mão de obra é sugerida pela % e pelo mínimo de cada serviço (em <a href="#/servicos">Serviços e preços</a>). Você pode mudar o valor só para este conserto.</p>` : ''}
        </div>
      </section>
      <section class="panel calc-result" id="calcResult"></section>
    </div>`;

  const editor = serviceLines($('#calcLines', el), { services, lines, onChange: paint, defaultPct: cfg.cell_default_labor_pct });
  $('#calcAdd', el).addEventListener('click', () => editor.add());
  $('#calcDiscount', el).addEventListener('input', paint);

  function paint() {
    const parts = editor.parts();
    const labor = editor.labor();
    const discount = Math.min(round2(toNum($('#calcDiscount', el).value)), editor.total());
    const total = round2(editor.total() - discount);
    const profit = round2(total - parts);
    const missing = lines.some(l => !toNum(l.part_cost) && !toNum(l.labor));
    const fees = cardTableHtml(total, cfg, {
      empty: total ? `<p class="muted mono-sm">${ctx.can('repairs.config') ? 'Cadastre as taxas da sua maquininha em <a href="#/servicos">Serviços e preços</a> para ver aqui o valor no cartão e nas parcelas.' : 'As taxas do cartão ainda não foram cadastradas.'}</p>` : '',
    });
    $('#calcResult', el).innerHTML = `
      <div class="panel-head"><h2>Quanto cobrar</h2></div>
      <div class="panel-body grid">
        <div class="calc-hero">
          <span>Dinheiro ou Pix</span>
          <b>${money(total)}</b>
          ${missing ? '<small class="amber">Informe o custo da peça e a mão de obra.</small>' : ''}
        </div>
        <div class="summary">
          ${lines.map(l => `<div><span class="muted">${esc(l.description || 'Serviço')}</span><span>${money(itemPrice(l))}</span></div>`).join('')}
          <div><span class="muted">Peças</span><span>${money(parts)}</span></div>
          <div><span class="muted">Mão de obra</span><span>${money(labor)}</span></div>
          ${discount ? `<div><span class="muted">Desconto</span><span>-${money(discount)}</span></div>` : ''}
          <div><span>Seu lucro (mão de obra${discount ? ' − desconto' : ''})</span><span class="${profit < 0 ? 'neg' : 'pos'}">${money(profit)}</span></div>
          ${total > 0 ? `<div><span class="muted">Margem sobre o preço</span><span>${pct((profit / total) * 100)}</span></div>` : ''}
        </div>
        ${fees}
        ${canOrder ? `<button class="btn primary" id="calcOrder" ${total > 0 ? '' : 'disabled'} style="height:42px">${icon('wrench')}Abrir ordem de serviço com estes valores</button>` : ''}
      </div>`;
    $('#calcOrder', el)?.addEventListener('click', () => {
      sessionStorage.setItem('gb.osDraft', JSON.stringify({ device_model: $('#calcModel', el).value, discount: discount || '', items: lines }));
      ctx.navigate('ordens?nova');
    });
  }
  if (draft?.device_model) $('#calcModel', el).value = draft.device_model;
  paint();
  if (!draft) setTimeout(() => $('#calcLines [data-f="part_cost"]', el)?.focus(), 50);
}
