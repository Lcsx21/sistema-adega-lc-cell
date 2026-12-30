import { api } from '../api.js';
import { icon } from '../icons.js';
import { customerField, isCredit, isDebit, modelsDatalist, suggestLabor } from '../cell.js';
import { openOsDoc } from '../os-receipt.js';
import { custCode } from '../receipt.js';
import {
  $, confirmDialog, date, datetime, emptyRow, esc, int, isoDateTimeLocal, kpiCard, money, moneyCell, openModal, periodControl,
  round2, submitting, toNum, toast, toastError,
} from '../ui.js';

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const monthLabel = m => `${MONTHS[Number(m.slice(5, 7)) - 1]}/${m.slice(0, 4)}`;

/** Serviços feitos: registra o serviço, a peça e o valor cobrado; separa gasto e lucro e acumula o lucro. */
export default async function cellLedger(el, ctx) {
  const canEdit = ctx.can('repairs.edit');
  const canTransfer = ctx.can('repairs.config');
  const methods = ctx.settings.payment_methods;
  const [services, cfg] = await Promise.all([api.get('/api/repairs/services'), api.get('/api/repairs/config')]);
  let period = { key: 'mes' };
  let data = null;

  el.innerHTML = `
    ${canEdit ? `<section class="panel">
      <div class="panel-head"><h2>Registrar serviço feito</h2><span class="sub">o sistema separa o gasto com a peça e o seu lucro</span></div>
      <div class="panel-body qk-grid">
        <div class="grid" style="align-content:start">
          <div class="grid g2">
            <div class="field"><label for="qkSvc">Serviço feito <b>*</b></label>
              <select id="qkSvc"><option value="">Outro serviço…</option>${services.map(s => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</select>
              <input id="qkDesc" maxlength="120" placeholder="Descreva o serviço" style="margin-top:8px"></div>
            <label class="field"><span>Aparelho</span><input id="qkModel" list="qkModels" maxlength="80" placeholder="Ex.: iPhone 13 Pro">${modelsDatalist('qkModels')}</label>
          </div>
          <div class="grid g3">
            <label class="field"><span>Quanto paguei na peça</span><input type="number" id="qkPart" min="0" step="0.01" placeholder="0,00" inputmode="decimal"></label>
            <label class="field"><span>Quanto cobrei <b>*</b></span><input type="number" id="qkCharged" min="0" step="0.01" placeholder="0,00" inputmode="decimal"></label>
            <label class="field"><span>Forma de pagamento <b>*</b></span><select id="qkPay">${methods.map(m => `<option ${m === 'Pix' ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label>
          </div>
          <div class="grid g3">
            <label class="field" id="qkInstWrap" hidden><span>Parcelas</span><select id="qkInst">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1}x</option>`).join('')}</select></label>
            <label class="field"><span>Data <b>*</b></span><input type="datetime-local" id="qkDate"></label>
            <label class="field"><span>Garantia (dias)</span><input type="number" id="qkWarr" min="0" step="1" placeholder="0"></label>
          </div>
          <div class="grid g2">
            <div class="field"><label for="qkCust">Cliente</label><input id="qkCust" maxlength="100" placeholder="Nome, código ou telefone"><div class="cust-hint" id="qkCustHint"></div></div>
            <label class="field"><span>WhatsApp do cliente</span><input id="qkPhone" maxlength="30" inputmode="tel" placeholder="(19) 90000-0000"></label>
          </div>
        </div>
        <div class="qk-split" id="qkSplit"></div>
      </div>
    </section>` : ''}
    <div class="kpis" id="lgKpis" style="--cols:4;margin-top:20px"></div>
    <section class="panel" style="margin-top:20px">
      <div class="panel-head"><h2>Serviços feitos</h2><span class="sub" id="lgSub"></span></div>
      <div class="panel-body"><div class="filters" id="lgPeriod"></div></div>
      <div class="panel-body flush table-wrap" id="lgDone"></div>
    </section>
    <div class="grid g2" style="align-items:start;margin-top:20px">
      <section class="panel">
        <div class="panel-head"><h2>Lucro separado para a outra conta</h2>${canTransfer ? `<button class="btn primary sm" id="lgSep2" style="margin-left:auto">${icon('send')}Separar lucro</button>` : ''}</div>
        <div class="panel-body flush table-wrap" id="lgTransfers"></div>
      </section>
      <section class="panel">
        <div class="panel-head"><h2>Mês a mês</h2></div>
        <div class="panel-body flush table-wrap" id="lgMonths"></div>
      </section>
    </div>`;

  // ---------- Registro ----------
  let cust = null;
  if (canEdit) {
    const q = s => $(s, el);
    q('#qkDate').value = isoDateTimeLocal();
    cust = await customerField(q('#qkCust'), q('#qkCustHint'), { onPick: c => { if (c.phone && !q('#qkPhone').value) q('#qkPhone').value = c.phone; } });
    const svc = () => services.find(s => String(s.id) === q('#qkSvc').value) || null;
    const feePct = () => {
      const pay = q('#qkPay').value;
      if (isDebit(pay)) return Number(cfg.cell_debit_fee) || 0;
      if (isCredit(pay)) return Number(cfg.cell_card_fees?.[Number(q('#qkInst').value) - 1]) || 0;
      return 0;
    };
    const paint = () => {
      q('#qkDesc').hidden = !!svc();
      q('#qkInstWrap').hidden = !isCredit(q('#qkPay').value);
      const part = round2(toNum(q('#qkPart').value));
      const charged = round2(toNum(q('#qkCharged').value));
      const pctV = feePct();
      const fee = round2(charged * pctV / 100);
      const profit = round2(charged - fee - part);
      const sg = suggestLabor(svc(), part, cfg.cell_default_labor_pct);
      const suggested = part > 0 && sg.value ? round2(part + sg.value) : 0;
      q('#qkSplit').innerHTML = `
        <div class="qk-row"><span>Cobrado do cliente</span><b>${money(charged)}</b></div>
        <div class="qk-row out"><span>${icon('minus')}Gasto com a peça</span><b>${money(part)}</b></div>
        ${pctV ? `<div class="qk-row out"><span>${icon('minus')}Taxa do cartão (${String(pctV).replace('.', ',')}%)</span><b>${money(fee)}</b></div>` : ''}
        <div class="qk-profit ${profit < 0 ? 'neg' : ''}"><span>Seu lucro</span><b>${money(profit)}</b></div>
        ${profit < 0 && charged ? '<p class="neg mono-sm">O valor cobrado não cobre a peça.</p>' : ''}
        ${suggested ? `<p class="muted mono-sm">Preço sugerido: <b>${money(suggested)}</b> (peça + ${money(sg.value)} de mão de obra, ${sg.reason}).
          ${round2(charged) !== suggested ? '<button type="button" class="link-btn" data-use-price>usar</button>' : ''}</p>` : ''}
        <button class="btn primary" id="qkSave" style="height:44px">${icon('check')}Registrar e gerar recibo</button>
        <div class="form-error" data-err></div>`;
      q('[data-use-price]')?.addEventListener('click', () => { q('#qkCharged').value = suggested; paint(); });
      q('#qkSave').addEventListener('click', e => save(e.currentTarget));
    };
    q('#qkSvc').addEventListener('change', () => {
      const s = svc();
      q('#qkWarr').value = s ? s.warranty_days : '';
      paint();
      q('#qkPart').focus();
    });
    ['#qkPart', '#qkCharged'].forEach(s => q(s).addEventListener('input', paint));
    ['#qkPay', '#qkInst'].forEach(s => q(s).addEventListener('change', paint));
    q('#qkSvc').value = services[0] ? String(services[0].id) : '';
    q('#qkWarr').value = services[0]?.warranty_days ?? '';
    paint();

    async function save(btn) {
      const err = q('[data-err]');
      err.textContent = '';
      if (!toNum(q('#qkCharged').value)) { err.textContent = 'Informe quanto você cobrou.'; q('#qkCharged').focus(); return; }
      if (!svc() && !q('#qkDesc').value.trim()) { err.textContent = 'Descreva o serviço feito.'; q('#qkDesc').focus(); return; }
      await submitting(btn, async () => {
        try {
          const o = await api.post('/api/repairs/quick', {
            service_id: svc()?.id ?? null, description: svc() ? undefined : q('#qkDesc').value,
            part_cost: q('#qkPart').value, charged: q('#qkCharged').value,
            payment_method: q('#qkPay').value, installments: Number(q('#qkInst').value),
            date: q('#qkDate').value, warranty_days: q('#qkWarr').value,
            device_model: q('#qkModel').value, ...cust.get(), customer_phone: q('#qkPhone').value,
          });
          toast(`Serviço registrado · lucro ${money(o.profit)}.`);
          ['#qkPart', '#qkCharged', '#qkModel', '#qkDesc', '#qkCust', '#qkPhone'].forEach(s => { q(s).value = ''; });
          q('#qkCust').dispatchEvent(new Event('input'));
          q('#qkDate').value = isoDateTimeLocal();
          paint();
          await load();
          openOsDoc(o.id, ctx);
        } catch (ex) { err.textContent = ex.message; }
      });
    }
  }

  // ---------- Separar lucro ----------
  function separate() {
    const bal = data.all.balance;
    const m = openModal({
      title: 'Separar lucro para a outra conta',
      body: `<div class="summary" style="margin-bottom:14px">
          <div><span class="muted">Lucro acumulado</span><span>${money(data.all.profit)}</span></div>
          <div><span class="muted">Já separado</span><span>${money(data.all.transferred)}</span></div>
          <div><span>Falta separar</span><span class="total">${money(bal)}</span></div>
        </div>
        <div class="grid g2">
          <label class="field"><span>Valor separado <b>*</b></span><input type="number" id="tfAmount" min="0" step="0.01" value="${bal > 0 ? bal.toFixed(2) : ''}"></label>
          <label class="field"><span>Data <b>*</b></span><input type="date" id="tfDate" value="${isoDateTimeLocal().slice(0, 10)}"></label>
          <label class="field span2"><span>Observação</span><input id="tfNote" maxlength="200" placeholder="Ex.: Pix para a conta poupança"></label>
        </div>
        <p class="muted mono-sm" style="margin-top:10px">Registre aqui cada vez que você passar o lucro para a outra conta. O dinheiro não sai daqui: o sistema só acompanha quanto já foi separado.</p>
        <div class="form-error" data-err></div>`,
      foot: `<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>${icon('check')}Registrar separação</button>`,
    });
    m.el.querySelector('[data-ok]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      try {
        const r = await api.post('/api/repairs/transfers', { amount: m.el.querySelector('#tfAmount').value, date: m.el.querySelector('#tfDate').value, note: m.el.querySelector('#tfNote').value });
        m.close();
        toast(`Separação registrada. Falta separar: ${money(r.balance)}.`);
        load().catch(toastError);
      } catch (ex) { m.el.querySelector('[data-err]').textContent = ex.message; }
    }));
  }

  // ---------- Listas ----------
  async function load() {
    data = await api.get('/api/repairs/ledger', { from: period.from, to: period.to });
    const a = data.all;
    const p = data.period;
    $('#lgKpis', el).innerHTML = [
      kpiCard({ label: 'Lucro acumulado', value: moneyCell(a.profit), ico: 'trendUp', tone: 'pos', note: `${int(a.orders)} serviço(s) desde o começo` }),
      kpiCard({ label: 'Gasto com peças', value: money(a.parts_cost), ico: 'wallet', tone: 'info', note: `recebido ${money(a.revenue)}${a.card_fees ? ` · taxas ${money(a.card_fees)}` : ''}` }),
      kpiCard({ label: 'Já separado', value: money(a.transferred), ico: 'send', tone: 'gold', note: `${int(a.transfers)} separação(ões)` }),
      `<div class="kpi lg-balance ${a.balance > 0 ? 'has' : ''}"><div class="k-top"><span class="k-icon gold">${icon('coins')}</span></div>
        <span class="k-label">Falta separar</span><span class="k-value">${moneyCell(a.balance)}</span>
        ${canTransfer ? `<button class="btn primary sm" id="lgSep" ${a.balance > 0 ? '' : 'disabled'}>${icon('send')}Separar lucro</button>` : '<span class="k-note">lucro ainda não passado para a outra conta</span>'}</div>`,
    ].join('');
    $('#lgSep', el)?.addEventListener('click', separate);

    $('#lgSub', el).textContent = `${int(p.orders)} no período · recebido ${money(p.revenue)} · peças ${money(p.parts_cost)} · lucro ${money(p.profit)}`;
    $('#lgDone', el).innerHTML = `<table>
      <thead><tr><th>Data</th><th>Serviço</th><th class="hide-sm">Cliente</th><th class="num">Peça (gasto)</th><th class="num">Cobrado</th><th class="num hide-sm">Taxa</th><th class="num">Lucro</th><th></th></tr></thead>
      <tbody>${data.done.length ? data.done.map(o => `<tr>
        <td class="nowrap">${datetime(o.delivered_at)}</td>
        <td><div class="cell-title">${esc(o.items_desc || '')}</div><div class="cell-sub">${o.device_model ? `${esc(o.device_model)} · ` : ''}${esc(o.payment_method || '')}${o.installments > 1 ? ` ${o.installments}x` : ''}${o.source === 'os' ? ' · ordem de serviço' : ''}</div></td>
        <td class="hide-sm">${o.customer ? `${esc(o.customer)}${o.customer_code ? `<div class="cell-sub">cód. ${custCode(o.customer_code)}</div>` : ''}` : '—'}</td>
        <td class="num">${money(o.parts_cost)}</td><td class="num">${money(o.amount_charged)}</td>
        <td class="num hide-sm muted">${o.card_fee ? money(o.card_fee) : '—'}</td><td class="num">${moneyCell(o.profit)}</td>
        <td class="num keep nowrap"><button class="btn ghost sm" data-doc="${o.id}">${icon('chat')}Recibo</button></td></tr>`).join('')
        : emptyRow(8, 'Nenhum serviço entregue no período.')}</tbody>
      ${data.done.length ? `<tfoot><tr><td colspan="3">Total do período</td><td class="num">${money(p.parts_cost)}</td><td class="num">${money(p.revenue)}</td>
        <td class="num hide-sm">${money(p.card_fees)}</td><td class="num">${moneyCell(p.profit)}</td><td></td></tr></tfoot>` : ''}</table>`;

    $('#lgTransfers', el).innerHTML = `<table><thead><tr><th>Data</th><th class="num">Valor</th><th>Observação</th><th></th></tr></thead>
      <tbody>${data.transfers.length ? data.transfers.map(t => `<tr class="${t.canceled_at ? 'canceled' : ''}">
        <td class="nowrap">${date(t.transfer_date)}</td><td class="num"><b>${money(t.amount)}</b></td>
        <td>${esc(t.note || '')}${t.canceled_at ? ' <span class="tag neg">desfeita</span>' : ''}<div class="cell-sub">por ${esc(t.user_name || '')}</div></td>
        <td class="num keep">${canTransfer && !t.canceled_at ? `<button class="btn ghost sm" data-undo="${t.id}">Desfazer</button>` : ''}</td></tr>`).join('')
        : emptyRow(4, 'Nenhuma separação registrada ainda.')}</tbody></table>`;

    $('#lgMonths', el).innerHTML = `<table><thead><tr><th>Mês</th><th class="num">Serviços</th><th class="num">Recebido</th><th class="num">Peças</th><th class="num">Lucro</th><th class="num">Separado</th></tr></thead>
      <tbody>${data.months.length ? data.months.map(m => `<tr><td>${monthLabel(m.month)}</td><td class="num">${int(m.orders)}</td><td class="num">${money(m.revenue)}</td>
        <td class="num">${money(m.parts_cost)}</td><td class="num">${moneyCell(m.profit)}</td><td class="num">${money(m.transferred)}</td></tr>`).join('')
        : emptyRow(6, 'Sem serviços entregues ainda.')}</tbody></table>`;
  }

  $('#lgDone', el).addEventListener('click', e => {
    const b = e.target.closest('[data-doc]');
    if (b) openOsDoc(Number(b.dataset.doc), ctx);
  });
  $('#lgTransfers', el).addEventListener('click', async e => {
    const b = e.target.closest('[data-undo]');
    if (!b) return;
    const ok = await confirmDialog({ title: 'Desfazer separação', message: 'O valor volta para "Falta separar". O registro continua na lista como desfeito.', confirmLabel: 'Desfazer', danger: true });
    if (!ok) return;
    try { await api.post(`/api/repairs/transfers/${b.dataset.undo}/cancel`); toast('Separação desfeita.'); load(); } catch (ex) { toastError(ex); }
  });
  $('#lgSep2', el)?.addEventListener('click', () => (data.all.balance > 0 ? separate() : toast('Não há lucro para separar.', 'error')));

  const pc = periodControl($('#lgPeriod', el), { value: period.key, onChange: p => { period = p; load().catch(toastError); } });
  period = { key: period.key, ...pc.get() };
  await load();
}
