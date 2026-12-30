import { api } from '../api.js';
import { icon } from '../icons.js';
import { OPEN, STATUS, customerField, isCredit, isDebit, itemPrice, modelsDatalist, osNum, osTag, osTrackUrl, publicBase, readyMessage, serviceLines, whatsLink, withFee } from '../cell.js';
import { openOsDoc, warrantyUntil } from '../os-receipt.js';
import { custCode } from '../receipt.js';
import { $, date, datetime, debounce, emptyRow, esc, money, moneyCell, openModal, reasonDialog, round2, submitting, toNum, toast, toastError } from '../ui.js';

const FILTERS = [['abertas', 'Em aberto'], ['orcamento', 'Orçamento'], ['aprovado', 'Aprovado'], ['em_conserto', 'Em conserto'], ['pronto', 'Pronto'], ['entregue', 'Entregue'], ['cancelado', 'Cancelado'], ['', 'Todas']];

export default async function cellOrders(el, ctx) {
  const canEdit = ctx.can('repairs.edit');
  const showCost = ctx.can('costs.view');
  let services = await api.get('/api/repairs/services');
  let cfg = await api.get('/api/repairs/config');
  let filter = { status: 'abertas', q: '' };
  let rows = [];

  el.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h2>Ordens de serviço</h2><span class="sub" id="osCount"></span></div>
      <div class="panel-body"><div class="filters">
        <div class="seg os-filter" role="tablist" aria-label="Situação">${FILTERS.map(([k, l]) => `<button class="seg-btn ${k === filter.status ? 'on' : ''}" data-st="${k}" role="tab">${l}</button>`).join('')}</div>
        <label class="field search"><span>Pesquisar</span><input id="osQ" placeholder="Nº da OS, cliente, telefone, aparelho ou IMEI"></label>
      </div></div>
      <div class="panel-body flush table-wrap" id="osTable"></div>
    </section>`;

  if (canEdit) ctx.setActions(`<button class="btn primary" data-new>${icon('plus')}Nova ordem de serviço</button>`).querySelector('[data-new]').addEventListener('click', () => form(null));

  async function load() {
    rows = await api.get('/api/repairs/orders', { status: filter.status, q: filter.q });
    $('#osCount', el).textContent = `${rows.length} ordem(ns) · ${money(rows.filter(r => r.status !== 'cancelado').reduce((s, r) => s + r.total, 0))}`;
    $('#osTable', el).innerHTML = `<table>
      <thead><tr><th>OS</th><th>Entrada</th><th>Cliente</th><th>Aparelho</th><th class="hide-sm">Serviços</th><th class="num">Total</th><th>Situação</th></tr></thead>
      <tbody>${rows.length ? rows.map(o => `<tr class="clickable ${o.status === 'cancelado' ? 'canceled' : ''}" data-id="${o.id}">
        <td><b>${osNum(o.id)}</b></td><td class="nowrap">${datetime(o.created_at)}</td>
        <td>${o.customer ? `<div class="cell-title">${esc(o.customer)}</div><div class="cell-sub">${o.customer_code ? `cód. ${custCode(o.customer_code)}` : ''}${o.customer_phone ? ` · ${esc(o.customer_phone)}` : ''}</div>` : '<span class="muted">—</span>'}</td>
        <td><div class="cell-title">${esc(o.device_model || '—')}</div>${o.imei ? `<div class="cell-sub">IMEI ${esc(o.imei)}</div>` : ''}</td>
        <td class="hide-sm items"><span class="cell-title">${esc(o.items_desc || '')}</span></td>
        <td class="num">${money(o.total)}</td><td class="keep">${osTag(o.status)}</td></tr>`).join('')
        : emptyRow(7, filter.q || filter.status !== 'abertas' ? 'Nenhuma ordem encontrada.' : 'Nenhum conserto em aberto.')}</tbody></table>`;
  }

  // ---------- Nova / editar ----------
  async function form(o, draft = null) {
    const src = o || draft || {};
    const lines = (src.items || []).length
      ? src.items.map(i => ({ service_id: i.service_id ?? null, description: i.description || '', part_cost: i.part_cost ?? '', labor: i.labor ?? '', price: i.price ?? itemPrice(i),
        warranty_days: i.warranty_days ?? '', laborEdited: o ? true : (i.laborEdited ?? true), priceEdited: i.price != null && i.price !== '' && Math.abs(toNum(i.price) - itemPrice(i)) > 0.004 }))
      : [{ service_id: null, description: '', part_cost: '', labor: '', price: '', warranty_days: '' }];
    const m = openModal({
      title: o ? `Editar · OS ${osNum(o.id)}` : 'Nova ordem de serviço',
      size: 'wide',
      body: `<div class="grid g2">
          <div class="field"><label for="osCust">Cliente</label><input id="osCust" maxlength="100" placeholder="Nome, código ou telefone" value="${esc(src.customer || '')}"><div class="cust-hint" id="osCustHint"></div></div>
          <label class="field"><span>Telefone / WhatsApp</span><input id="osPhone" maxlength="30" inputmode="tel" value="${esc(src.customer_phone || '')}"></label>
          <label class="field"><span>Aparelho <b>*</b></span><input id="osModel" list="osModels" maxlength="80" placeholder="Ex.: iPhone 13 Pro" value="${esc(src.device_model || '')}"></label>
          ${modelsDatalist('osModels')}
          <div class="grid g2" style="gap:12px">
            <label class="field"><span>Cor</span><input id="osColor" maxlength="40" value="${esc(src.device_color || '')}"></label>
            <label class="field"><span>IMEI / nº de série</span><input id="osImei" maxlength="30" value="${esc(src.imei || '')}"></label>
          </div>
          <label class="field span2"><span>Defeito relatado <b>*</b></span><input id="osDefect" maxlength="500" placeholder="Ex.: tela quebrada, não carrega" value="${esc(src.defect || '')}"></label>
          <label class="field span2"><span>Estado do aparelho na entrada</span><input id="osCond" maxlength="500" placeholder="Ex.: riscos na lateral, sem chip, com capinha" value="${esc(src.device_condition || '')}"></label>
        </div>
        <div class="section-label">Serviços</div>
        <div class="svc-lines" id="osLines"></div>
        <div><button class="btn ghost sm" id="osAdd">${icon('plus')}Adicionar serviço</button></div>
        <div class="grid g3" style="margin-top:14px;align-items:end">
          <label class="field"><span>Desconto (R$)</span><input type="number" min="0" step="0.01" id="osDiscount" value="${esc(src.discount || '')}" placeholder="0,00"></label>
          ${o ? '<span></span>' : `<label class="field"><span>Situação</span><select id="osStatus">${['orcamento', 'aprovado', 'em_conserto'].map(s => `<option value="${s}">${STATUS[s].label}</option>`).join('')}</select></label>`}
          <div class="os-total" id="osTotal"></div>
        </div>
        <label class="field" style="margin-top:12px"><span>Observações</span><input id="osNotes" maxlength="1000" value="${esc(src.notes || '')}"></label>
        <div class="form-error" data-err></div>`,
      foot: `<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>${icon('save')}${o ? 'Salvar alterações' : 'Abrir ordem de serviço'}</button>`,
    });
    const q = s => m.el.querySelector(s);
    const cust = await customerField(q('#osCust'), q('#osCustHint'), {
      initial: o?.customer_id ? { id: o.customer_id, name: o.customer, code: o.customer_code } : null,
      onPick: c => { if (c.phone && !q('#osPhone').value) q('#osPhone').value = c.phone; },
    });
    const paintTotal = () => {
      const sub = editor.total();
      const disc = Math.min(round2(toNum(q('#osDiscount').value)), sub);
      const total = round2(sub - disc);
      q('#osTotal').innerHTML = `<span class="muted">Total</span><b>${money(total)}</b>${showCost ? `<small>peças ${money(editor.parts())} · lucro ${money(total - editor.parts())}</small>` : ''}`;
    };
    const editor = serviceLines(q('#osLines'), { services, lines, onChange: paintTotal, editablePrice: true, defaultPct: cfg.cell_default_labor_pct });
    q('#osAdd').addEventListener('click', () => editor.add());
    q('#osDiscount').addEventListener('input', paintTotal);
    paintTotal();
    if (!o && !draft) setTimeout(() => q('#osCust').focus(), 40);
    q('[data-ok]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      const c = cust.get();
      const body = {
        ...c,
        customer_phone: q('#osPhone').value,
        device_model: q('#osModel').value, device_color: q('#osColor').value, imei: q('#osImei').value,
        defect: q('#osDefect').value, device_condition: q('#osCond').value, notes: q('#osNotes').value,
        discount: q('#osDiscount').value || 0,
        items: lines.map(l => ({ service_id: l.service_id, description: l.description, part_cost: l.part_cost, labor: l.labor, price: l.price === '' ? itemPrice(l) : l.price, warranty_days: l.warranty_days })),
      };
      if (!o) body.status = q('#osStatus').value;
      try {
        const r = o ? await api.put(`/api/repairs/orders/${o.id}`, body) : await api.post('/api/repairs/orders', body);
        m.close();
        toast(o ? `OS ${osNum(r.id)} atualizada.` : `OS ${osNum(r.id)} aberta.`);
        await load();
        detail(r.id);
      } catch (ex) { q('[data-err]').textContent = ex.message; }
    }));
  }

  // ---------- Detalhe ----------
  async function detail(id) {
    const o = await api.get(`/api/repairs/orders/${id}`);
    const open = OPEN.includes(o.status);
    const until = warrantyUntil(o);
    const steps = OPEN.map(s => `<button class="os-step ${s === o.status ? 'on' : ''} ${OPEN.indexOf(s) < OPEN.indexOf(o.status) ? 'done' : ''}" data-step="${s}" ${open && canEdit ? '' : 'disabled'}>${STATUS[s].label}</button>`).join('');
    const m = openModal({
      title: `OS ${osNum(o.id)} · ${o.device_model || o.items.map(i => i.description).join(' + ')}`,
      size: 'wide',
      body: `${open ? `<div class="os-steps">${steps}</div>` : `<div class="os-final">${osTag(o.status)} ${o.status === 'entregue' ? `entregue em ${datetime(o.delivered_at)}${o.delivered_by_name ? ` por ${esc(o.delivered_by_name)}` : ''}` : `em ${datetime(o.canceled_at)}${o.canceled_by_name ? ` por ${esc(o.canceled_by_name)}` : ''} — ${esc(o.cancel_reason || '')}`}</div>`}
        <dl class="kv">
          <dt>Cliente</dt><dd>${o.customer ? `${o.customer_code ? `<span class="cus-code">${custCode(o.customer_code)}</span> ` : ''}${esc(o.customer)}` : '—'}${o.customer_phone ? ` <span class="muted">· ${esc(o.customer_phone)}</span>` : ''}</dd>
          <dt>Aparelho</dt><dd>${esc(o.device_model)}${o.device_color ? ` · ${esc(o.device_color)}` : ''}${o.imei ? ` <span class="muted">· IMEI ${esc(o.imei)}</span>` : ''}</dd>
          <dt>Defeito relatado</dt><dd>${esc(o.defect)}</dd>
          ${o.device_condition ? `<dt>Estado na entrada</dt><dd>${esc(o.device_condition)}</dd>` : ''}
          ${o.notes ? `<dt>Observações</dt><dd>${esc(o.notes)}</dd>` : ''}
          <dt>Entrada</dt><dd>${datetime(o.created_at)} por ${esc(o.user_name || '')}</dd>
          ${o.ready_at && o.status !== 'cancelado' ? `<dt>Ficou pronto</dt><dd>${datetime(o.ready_at)}${o.status === 'pronto' ? (o.ready_notified_at ? ` · <span class="pos">cliente avisado em ${datetime(o.ready_notified_at)}</span>` : ' · <span class="amber">cliente ainda não avisado</span>') : ''}</dd>` : ''}
          ${o.warranty_days ? `<dt>Garantia</dt><dd>${o.warranty_days} dias${until ? ` · até <b>${date(until)}</b>` : ' a partir da entrega'}</dd>` : ''}
          ${o.status === 'entregue' ? `<dt>Pagamento</dt><dd>${money(o.amount_charged)} · ${esc(o.payment_method)}${o.installments > 1 ? ` ${o.installments}x` : ''}${showCost && o.card_fee ? ` <span class="muted">· taxa do cartão ${money(o.card_fee)}</span>` : ''}</dd>` : ''}
        </dl>
        <div class="table-wrap"><table>
          <thead><tr><th>Serviço</th>${showCost ? '<th class="num">Peça</th><th class="num">Mão de obra</th>' : ''}<th class="num">Garantia</th><th class="num">Preço</th></tr></thead>
          <tbody>${o.items.map(i => `<tr><td>${esc(i.description)}</td>${showCost ? `<td class="num">${money(i.part_cost)}</td><td class="num">${money(i.labor)}</td>` : ''}
            <td class="num">${i.warranty_days ? `${i.warranty_days} dias` : '—'}</td><td class="num">${money(i.price)}</td></tr>`).join('')}</tbody>
          <tfoot>
            ${o.discount ? `<tr><td>Desconto</td>${showCost ? '<td></td><td></td>' : ''}<td></td><td class="num">-${money(o.discount)}</td></tr>` : ''}
            <tr><td>Total</td>${showCost ? `<td class="num">${money(o.parts_cost)}</td><td class="num">${money(o.labor)}</td>` : ''}<td></td><td class="num">${money(o.total)}</td></tr>
          </tfoot>
        </table></div>
        ${showCost ? `<div class="os-profit"><span>Lucro ${o.status === 'entregue' ? 'realizado' : 'previsto'}</span>${moneyCell(o.status === 'entregue' ? o.profit : o.total - o.parts_cost)}</div>` : ''}`,
      foot: `${canEdit && o.status !== 'cancelado' ? `<button class="btn danger left" data-cancel>${icon('ban')}Cancelar OS</button>` : ''}
        ${o.status === 'pronto' ? `<button class="btn ${o.ready_notified_at ? '' : 'primary'}" data-notify>${icon('chat')}${o.ready_notified_at ? 'Avisar de novo' : 'Avisar cliente'}</button>` : ''}
        ${o.status !== 'cancelado' ? `<button class="btn" data-track>${icon('link')}Link do cliente</button>` : ''}
        ${canEdit && open ? `<button class="btn" data-edit>${icon('edit')}Editar</button>` : ''}
        <button class="btn" data-doc>${icon('receipt')}${o.status === 'orcamento' ? 'Orçamento' : 'Imprimir OS'}</button>
        ${canEdit && open ? `<button class="btn primary" data-deliver>${icon('check')}Entregar e receber</button>` : ''}`,
    });
    const q = s => m.el.querySelector(s);
    q('[data-doc]').addEventListener('click', () => openOsDoc(o.id, ctx));
    q('[data-edit]')?.addEventListener('click', () => { m.close(); form(o); });
    q('[data-deliver]')?.addEventListener('click', () => deliver(o, m));
    q('[data-notify]')?.addEventListener('click', () => notifyReady(o, () => { m.close(); load(); detail(o.id); }));
    q('[data-track]')?.addEventListener('click', () => trackLink(o));
    m.el.querySelectorAll('[data-step]').forEach(b => b.addEventListener('click', async () => {
      if (b.dataset.step === o.status) return;
      try {
        await api.post(`/api/repairs/orders/${o.id}/status`, { status: b.dataset.step });
        toast(`OS ${osNum(o.id)}: ${STATUS[b.dataset.step].label}.`);
        m.close(); load();
        // Ficou pronto: já oferece o aviso ao cliente pelo WhatsApp
        if (b.dataset.step === 'pronto') {
          const fresh = await api.get(`/api/repairs/orders/${o.id}`);
          notifyReady(fresh, () => { load(); detail(o.id); }, { onSkip: () => detail(o.id) });
        } else detail(o.id);
      } catch (e) { toastError(e); }
    }));
    q('[data-cancel]')?.addEventListener('click', async () => {
      const reason = await reasonDialog({ title: `Cancelar OS ${osNum(o.id)}`, message: o.status === 'entregue' ? 'O valor recebido deixa de contar no resultado do LC Cell. A ordem continua no histórico como cancelada.' : 'A ordem continua no histórico como cancelada.', confirmLabel: 'Cancelar OS' });
      if (!reason) return;
      try {
        await api.post(`/api/repairs/orders/${o.id}/cancel`, { reason });
        toast(`OS ${osNum(o.id)} cancelada.`);
        m.close(); load();
      } catch (e) { toastError(e); }
    });
  }

  // ---------- Aviso de aparelho pronto (WhatsApp) ----------
  function notifyReady(o, onDone, { onSkip } = {}) {
    let done = false;
    const local = !publicBase(ctx.settings);
    const m = openModal({
      title: `Aparelho pronto · OS ${osNum(o.id)}`,
      body: `<p style="margin:0">Avise ${o.customer ? `<b>${esc(o.customer)}</b>` : 'o cliente'} pelo WhatsApp que o ${esc(o.device_model || 'aparelho')} está pronto. Confira a mensagem e clique em <b>Abrir WhatsApp</b>: a conversa abre com o texto pronto, é só enviar.</p>
        <label class="field"><span>WhatsApp do cliente</span><input data-ph inputmode="tel" maxlength="30" value="${esc(o.customer_phone || '')}" placeholder="(21) 99999-9999"></label>
        <label class="field"><span>Mensagem</span><textarea data-msg rows="5" maxlength="1000">${esc(readyMessage(o, cfg, ctx.settings))}</textarea></label>
        ${local ? `<p class="faint mono-sm" style="margin:0">O link de acompanhamento não entrou na mensagem porque o sistema ainda não tem um link público na internet (Configurações → Catálogo online).</p>` : ''}
        <div class="form-error" data-err></div>`,
      foot: `<button class="btn" data-close>${onSkip ? 'Agora não' : 'Fechar'}</button><button class="btn primary" data-go>${icon('chat')}Abrir WhatsApp</button>`,
    });
    m.el.querySelector('[data-go]').addEventListener('click', async () => {
      const phone = m.el.querySelector('[data-ph]').value.replace(/\D/g, '');
      if (phone.length < 10) { m.el.querySelector('[data-err]').textContent = 'Informe o WhatsApp do cliente com DDD.'; return; }
      window.open(whatsLink(phone, m.el.querySelector('[data-msg]').value), '_blank', 'noopener');
      try { await api.post(`/api/repairs/orders/${o.id}/notified`, {}); done = true; toast('Cliente avisado. Ficou registrado na OS.'); } catch (e) { toastError(e); }
      m.close();
    });
    m.onClose(() => { if (done) onDone?.(); else onSkip?.(); });
  }

  // ---------- Link para o cliente acompanhar a OS ----------
  function trackLink(o) {
    const url = osTrackUrl(o, ctx.settings);
    const local = !publicBase(ctx.settings);
    const first = String(o.customer || '').trim().split(/\s+/)[0];
    const text = `Olá${first ? `, ${first}` : ''}! Acompanhe o conserto do seu ${o.device_model || 'aparelho'} (OS ${osNum(o.id)}) por este link: ${url}`;
    const m = openModal({
      title: `Link do cliente · OS ${osNum(o.id)}`,
      body: `<p style="margin:0">Pelo link, o cliente vê a situação do conserto (orçamento, em conserto, pronto, entregue), os serviços, o valor e a garantia. Ele <b>não</b> vê custo da peça, lucro, IMEI nem o telefone. A página se atualiza sozinha.</p>
        <div class="cat-link"><code>${esc(url)}</code></div>
        ${local ? '<div class="callout warn">Este link só abre neste computador. Para o cliente abrir no celular dele, o sistema precisa de um link público na internet (Configurações → Catálogo online → Link público). O mesmo link público serve para o catálogo e para as OS.</div>' : ''}`,
      foot: `<button class="btn" data-close>Fechar</button><a class="btn" href="${esc(url)}" target="_blank" rel="noopener">${icon('eye')}Abrir</a><button class="btn" data-copy>${icon('copy')}Copiar link</button>
        <a class="btn primary" target="_blank" rel="noopener" href="${whatsLink(o.customer_phone, text)}">${icon('chat')}Enviar ao cliente</a>`,
    });
    m.el.querySelector('[data-copy]').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(url); toast('Link copiado.'); } catch { toast('Não foi possível copiar.', 'error'); }
    });
  }

  // ---------- Entrega e pagamento ----------
  function deliver(o, parent) {
    const methods = ctx.settings.payment_methods;
    const m = openModal({
      title: `Entregar · OS ${osNum(o.id)}`,
      body: `<div class="grid g2">
          <label class="field"><span>Forma de pagamento <b>*</b></span><select id="dvPay">${methods.map(x => `<option>${esc(x)}</option>`).join('')}</select></label>
          <label class="field" id="dvInstWrap" hidden><span>Parcelas</span><select id="dvInst">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}">${i + 1}x</option>`).join('')}</select></label>
          <label class="check span2" id="dvPassWrap" hidden><input type="checkbox" id="dvPass" checked> Repassar a taxa do cartão ao cliente</label>
        </div>
        <div class="summary" id="dvSum" style="margin-top:14px"></div>
        <div class="form-error" data-err></div>`,
      foot: `<button class="btn" data-close>Voltar</button><button class="btn primary" data-ok>${icon('check')}Confirmar entrega</button>`,
    });
    const q = s => m.el.querySelector(s);
    const feePct = () => {
      const pay = q('#dvPay').value;
      if (isDebit(pay)) return Number(cfg.cell_debit_fee) || 0;
      if (isCredit(pay)) return Number(cfg.cell_card_fees?.[Number(q('#dvInst').value) - 1]) || 0;
      return 0;
    };
    const paint = () => {
      const pay = q('#dvPay').value;
      q('#dvInstWrap').hidden = !isCredit(pay);
      const pctV = feePct();
      q('#dvPassWrap').hidden = !pctV;
      const charged = pctV && q('#dvPass').checked ? withFee(o.total, pctV) : o.total;
      const fee = round2(charged * pctV / 100);
      const n = isCredit(pay) ? Number(q('#dvInst').value) : 1;
      q('#dvSum').innerHTML = `<div><span class="muted">Total do conserto</span><span>${money(o.total)}</span></div>
        <div><span>Cobrar do cliente</span><span class="total">${money(charged)}</span></div>
        ${n > 1 ? `<div><span class="muted">Parcelas</span><span>${n}x ${money(charged / n)}</span></div>` : ''}
        ${pctV ? `<div><span class="muted">Taxa da maquininha (${String(pctV).replace('.', ',')}%)</span><span>${money(fee)}</span></div>` : ''}
        ${showCost ? `<div><span class="muted">Seu lucro</span><span>${moneyCell(round2(charged - fee - o.parts_cost))}</span></div>` : ''}`;
    };
    ['#dvPay', '#dvInst', '#dvPass'].forEach(s => q(s).addEventListener('change', paint));
    paint();
    q('[data-ok]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      try {
        await api.post(`/api/repairs/orders/${o.id}/deliver`, { payment_method: q('#dvPay').value, installments: Number(q('#dvInst').value), pass_fee: q('#dvPass').checked });
        m.close(); parent.close();
        toast(`OS ${osNum(o.id)} entregue.`);
        await load();
        openOsDoc(o.id, ctx);
      } catch (ex) { q('[data-err]').textContent = ex.message; }
    }));
  }

  // ---------- Filtros e sub-rotas ----------
  $('.os-filter', el).addEventListener('click', e => {
    const b = e.target.closest('[data-st]');
    if (!b) return;
    filter.status = b.dataset.st;
    el.querySelectorAll('.os-filter [data-st]').forEach(x => x.classList.toggle('on', x === b));
    load().catch(toastError);
  });
  $('#osQ', el).addEventListener('input', debounce(e => { filter.q = e.target.value.trim(); load().catch(toastError); }));
  $('#osTable', el).addEventListener('click', e => {
    const tr = e.target.closest('tr[data-id]');
    if (tr) detail(tr.dataset.id).catch(toastError);
  });

  const handleSub = sub => {
    if (sub === 'nova' && canEdit) {
      let draft = null;
      try { draft = JSON.parse(sessionStorage.getItem('gb.osDraft') || 'null'); } catch { draft = null; }
      sessionStorage.removeItem('gb.osDraft');
      form(null, draft);
      ctx.setSub('');
    } else if (/^os=\d+$/.test(sub)) {
      detail(sub.slice(3)).catch(toastError);
      ctx.setSub('');
    }
  };
  ctx.onSubroute(handleSub);
  await load();
  handleSub(ctx.sub);
}
