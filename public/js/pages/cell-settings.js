// Configurações do LC Cell: taxas da maquininha, padrão de mão de obra e dados do recibo/OS.
// Aparece em Configurações quando o negócio escolhido é o LC Cell.
import { api } from '../api.js';
import { icon } from '../icons.js';
import { $, esc, submitting, toast, toastError } from '../ui.js';

export async function mountCellSettings(el, ctx) {
  const canCfg = ctx.can('repairs.config');
  const dis = canCfg ? '' : 'disabled';
  const cfg = await api.get('/api/repairs/config');

  el.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h2>Dados do LC Cell</h2><span class="sub">aparecem no orçamento, na OS, no recibo e no link de acompanhamento</span></div>
      <div class="panel-body grid">
        <div class="grid g2">
          <label class="field"><span>Nome <b>*</b></span><input data-cell="cell_name" maxlength="80" value="${esc(cfg.cell_name)}" ${dis}></label>
          <label class="field"><span>Slogan</span><input data-cell="cell_tagline" maxlength="60" value="${esc(cfg.cell_tagline)}" ${dis}></label>
          <label class="field"><span>CNPJ ou CPF</span><input data-cell="cell_document" maxlength="30" value="${esc(cfg.cell_document)}" ${dis}></label>
          <label class="field"><span>Telefone / WhatsApp</span><input data-cell="cell_phone" maxlength="40" inputmode="tel" value="${esc(cfg.cell_phone)}" ${dis}></label>
          <label class="field span2"><span>Endereço</span><input data-cell="cell_address" maxlength="160" value="${esc(cfg.cell_address)}" ${dis}></label>
          <label class="field"><span>Horário de funcionamento</span><input data-cell="cell_hours" maxlength="120" value="${esc(cfg.cell_hours || '')}" placeholder="Ex.: Seg a sáb, 9h às 18h" ${dis}></label>
          <label class="field"><span>Instagram</span><input data-cell="cell_instagram" maxlength="40" value="${esc(cfg.cell_instagram)}" placeholder="sem @" autocapitalize="none" ${dis}></label>
          <label class="field"><span>Mensagem no fim do recibo</span><input data-cell="cell_footer" maxlength="200" value="${esc(cfg.cell_footer)}" ${dis}></label>
          <label class="field span2"><span>Termos da garantia</span><textarea data-cell="cell_terms" maxlength="600" ${dis}>${esc(cfg.cell_terms)}</textarea></label>
          <label class="field span2"><span>Mensagem de aparelho pronto (WhatsApp)</span><textarea data-cell="cell_ready_msg" maxlength="600" rows="3" ${dis}>${esc(cfg.cell_ready_msg || '')}</textarea><small>Use {nome}, {aparelho}, {os}, {valor}, {link} (acompanhamento da OS), {loja} e {endereco}. Eles são trocados pelos dados da ordem.</small></label>
        </div>
        ${canCfg ? `<div class="row end"><button class="btn primary" data-cell-save>${icon('save')}Salvar dados do LC Cell</button></div>` : ''}
      </div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Cartão de crédito e débito</h2><span class="sub">taxas da maquininha do LC Cell</span></div>
      <div class="panel-body grid">
        <p class="faint" style="margin:0">Na entrega da OS você escolhe se repassa a taxa ao cliente ou se ela sai do seu lucro. Deixe em branco a parcela que você não oferece.</p>
        <div class="grid g2" style="max-width:560px">
          <label class="field"><span>Débito (%)</span><input type="number" min="0" step="0.01" data-cfee="debit" value="${cfg.cell_debit_fee || ''}" placeholder="0" ${dis}></label>
          <label class="field"><span>Mão de obra para "Outro serviço" (% da peça)</span><input type="number" min="0" step="0.1" data-cfee="defpct" value="${cfg.cell_default_labor_pct}" ${dis}></label>
        </div>
        <div class="fee-grid">${cfg.cell_card_fees.map((f, i) => `<label class="field"><span>Crédito ${i + 1}x (%)</span><input type="number" min="0" step="0.01" data-cfee-n="${i}" value="${f || ''}" placeholder="0" ${dis}></label>`).join('')}</div>
        ${canCfg ? `<div class="row end"><button class="btn primary" data-cfee-save>${icon('save')}Salvar taxas</button></div>` : ''}
      </div>
    </section>
    <p class="faint mono-sm" style="margin:0 2px">Serviços, mão de obra e a tabela de preços das peças ficam em <a href="#/servicos">Serviços e preços</a>.</p>`;

  if (!canCfg) return;
  $('[data-cell-save]', el).addEventListener('click', e => submitting(e.currentTarget, async () => {
    const body = {};
    el.querySelectorAll('[data-cell]').forEach(i => { body[i.dataset.cell] = i.value; });
    try { await api.put('/api/repairs/config', body); await ctx.reloadSettings(); toast('Dados do LC Cell salvos.'); } catch (ex) { toastError(ex); }
  }));
  $('[data-cfee-save]', el).addEventListener('click', e => submitting(e.currentTarget, async () => {
    try {
      await api.put('/api/repairs/config', {
        cell_debit_fee: $('[data-cfee="debit"]', el).value || 0,
        cell_default_labor_pct: $('[data-cfee="defpct"]', el).value || 0,
        cell_card_fees: [...el.querySelectorAll('[data-cfee-n]')].map(i => i.value || 0),
      });
      toast('Taxas do LC Cell salvas.');
    } catch (ex) { toastError(ex); }
  }));
}
