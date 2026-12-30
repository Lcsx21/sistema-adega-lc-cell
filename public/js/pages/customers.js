import { api } from '../api.js';
import { icon } from '../icons.js';
import { custCode, openReceipt } from '../receipt.js';
import { osNum, osTag } from '../cell.js';
import { openOsDoc } from '../os-receipt.js';
import { $, confirmDialog, date, datetime, debounce, emptyRow, esc, int, money, openModal, statusTag, submitting, toast, toastError } from '../ui.js';

export default async function customers(el, ctx) {
  const canEdit = ctx.can('customers.edit');
  // Cada negócio tem os seus clientes: a adega não vê os do LC Cell, e o LC Cell não vê os da adega
  const biz = ctx.biz === 'cell' ? 'cell' : 'adega';
  const cell = biz === 'cell';
  const T = cell
    ? { count: 'serviço(s)', spent: 'em serviços', col: 'Serviços', total: 'Total em serviços', last: 'Último serviço', empty: 'Nenhum cliente do LC Cell. Ao informar o nome do cliente numa ordem de serviço ou num serviço feito, ele é cadastrado aqui com um código.' }
    : { count: 'compra(s)', spent: 'em compras', col: 'Compras', total: 'Total comprado', last: 'Última compra', empty: 'Nenhum cliente da adega. Ao informar o nome do cliente numa venda, ele é cadastrado aqui com um código.' };
  let q = '';
  let rows = [];

  el.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h2>Clientes ${cell ? 'do LC Cell' : 'da adega'}</h2><span class="sub" id="cusCount"></span></div>
      <div class="panel-body"><div class="filters"><label class="field search"><span>Pesquisar</span><input id="cusQ" placeholder="Nome, código, telefone ou CPF"></label></div></div>
      <div class="panel-body flush table-wrap" id="cusTable"></div>
    </section>`;

  if (canEdit) ctx.setActions(`<button class="btn primary" data-new>${icon('plus')}Novo cliente</button>`).querySelector('[data-new]').addEventListener('click', () => form(null));

  async function load() {
    rows = await api.get('/api/customers', { q, biz });
    $('#cusCount', el).textContent = `${rows.length} cliente(s) · ${money(rows.reduce((s, r) => s + r.total_spent, 0))} ${T.spent}`;
    $('#cusTable', el).innerHTML = `<table>
      <thead><tr><th style="width:96px">Código</th><th>Cliente</th><th class="hide-sm">Telefone</th><th class="num">${T.col}</th><th class="num">${T.total}</th><th class="hide-sm">${T.last}</th><th></th></tr></thead>
      <tbody>${rows.length ? rows.map(c => `<tr data-id="${c.id}" class="clickable ${c.active ? '' : 'canceled'}">
        <td><span class="cus-code">${custCode(c.code)}</span></td>
        <td><div class="cell-title">${esc(c.name)}</div>${c.document ? `<div class="cell-sub">${esc(c.document)}</div>` : ''}</td>
        <td class="hide-sm">${esc(c.phone || '—')}</td>
        <td class="num">${int(c.purchases)}</td><td class="num">${money(c.total_spent)}</td><td class="hide-sm">${date(c.last_purchase)}</td>
        <td class="num nowrap keep">${canEdit ? `<button class="btn ghost sm icon" data-act="edit" aria-label="Editar" title="Editar">${icon('edit')}</button>
          <button class="btn ghost sm icon" data-act="delete" aria-label="Excluir" title="Excluir">${icon('trash')}</button>` : ''}</td></tr>`).join('')
        : emptyRow(7, q ? 'Nenhum cliente encontrado.' : T.empty)}</tbody></table>`;
  }

  function form(c) {
    const m = openModal({
      title: c ? `Editar · cliente ${custCode(c.code)}` : 'Novo cliente',
      body: `<div class="grid g2">
          <label class="field span2"><span>Nome do cliente <b>*</b></span><input data-f="name" maxlength="100" value="${esc(c?.name || '')}"></label>
          <label class="field"><span>Telefone / WhatsApp</span><input data-f="phone" maxlength="30" value="${esc(c?.phone || '')}" inputmode="tel"></label>
          <label class="field"><span>CPF ou CNPJ (opcional)</span><input data-f="document" maxlength="20" value="${esc(c?.document || '')}" inputmode="numeric"></label>
          <label class="field span2"><span>E-mail</span><input data-f="email" type="email" maxlength="100" value="${esc(c?.email || '')}"></label>
          <label class="field span2"><span>Endereço</span><input data-f="address" maxlength="300" value="${esc(c?.address || '')}"></label>
          <label class="field span2"><span>Observações</span><textarea data-f="notes" maxlength="1000">${esc(c?.notes || '')}</textarea></label>
          ${c ? `<label class="check span2"><input type="checkbox" data-active ${c.active ? 'checked' : ''}> Cliente ativo</label>` : ''}
        </div>
        ${c ? '' : `<p class="muted" style="margin:10px 0 0">Cliente ${cell ? 'do LC Cell' : 'da adega'}. O código é criado automaticamente, em sequência própria ${cell ? 'do LC Cell' : 'da adega'}.</p>`}
        <div class="form-error" data-err></div>`,
      foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>',
    });
    m.el.querySelector('[data-ok]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      const body = { biz };
      m.el.querySelectorAll('[data-f]').forEach(i => { body[i.dataset.f] = i.value; });
      if (c) body.active = m.el.querySelector('[data-active]').checked;
      try {
        if (c) {
          await api.put(`/api/customers/${c.id}`, body);
          toast('Cliente salvo.');
        } else {
          const r = await api.post('/api/customers', body);
          toast(`Cliente cadastrado com o código ${custCode(r.code)}.`);
        }
        m.close();
        load().catch(toastError);
      } catch (ex) { m.el.querySelector('[data-err]').textContent = ex.message; }
    }));
  }

  async function detail(id) {
    const c = await api.get(`/api/customers/${id}`, { biz });
    const m = openModal({
      title: `Cliente ${custCode(c.code)} · ${c.name}`,
      size: 'wide',
      body: `<dl class="kv">
          <dt>Código</dt><dd><span class="cus-code">${custCode(c.code)}</span></dd>
          <dt>Telefone</dt><dd>${esc(c.phone || '—')}</dd><dt>CPF/CNPJ</dt><dd>${esc(c.document || '—')}</dd>
          <dt>E-mail</dt><dd>${esc(c.email || '—')}</dd><dt>Endereço</dt><dd>${esc(c.address || '—')}</dd>
          ${c.notes ? `<dt>Observações</dt><dd>${esc(c.notes)}</dd>` : ''}
          <dt>Cliente desde</dt><dd>${date(c.created_at)}</dd>
          <dt>${T.total}</dt><dd class="amber">${money(c.total_spent)} em ${int(c.purchases)} ${T.count}</dd>
        </dl>
        <div class="section-label" style="margin:0">${cell ? 'Serviços do cliente' : 'Compras do cliente'}</div>
        ${cell ? `<div class="table-wrap"><table><thead><tr><th>OS</th><th>Data</th><th>Aparelho</th><th class="hide-sm">Serviços</th><th class="num">Valor</th><th>Situação</th><th></th></tr></thead>
        <tbody>${c.history.length ? c.history.map(o => `<tr class="${o.status === 'cancelado' ? 'canceled' : ''}">
          <td><b>${osNum(o.id)}</b></td><td class="nowrap">${datetime(o.created_at)}</td><td>${esc(o.device_model || '—')}</td>
          <td class="hide-sm">${esc(o.services || '')}</td><td class="num">${money(o.status === 'entregue' && o.amount_charged != null ? o.amount_charged : o.total)}</td>
          <td class="keep">${osTag(o.status)}</td>
          <td class="num keep"><button class="btn ghost sm" data-os="${o.id}">${icon('receipt')}Documento</button></td></tr>`).join('')
          : emptyRow(7, 'Nenhum serviço registrado.')}</tbody></table></div>` : `<div class="table-wrap"><table><thead><tr><th>Compra</th><th>Venda</th><th>Data</th><th class="num">Garrafas</th><th class="num">Total</th><th class="hide-sm">Pagamento</th><th>Situação</th><th></th></tr></thead>
        <tbody>${c.history.length ? c.history.map(s => `<tr class="${s.status === 'cancelada' ? 'canceled' : ''}">
          <td><b>nº ${int(s.customer_seq)}</b></td><td class="muted">${s.id}</td><td class="nowrap">${datetime(s.sale_date)}</td>
          <td class="num">${int(s.units)}</td><td class="num">${money(s.total)}</td><td class="hide-sm">${esc(s.payment_method)}</td>
          <td class="keep">${statusTag(s.status)}</td>
          <td class="num keep"><button class="btn ghost sm" data-receipt="${s.id}">${icon('receipt')}Recibo</button></td></tr>`).join('')
          : emptyRow(8, 'Nenhuma compra registrada.')}</tbody></table></div>`}`,
      foot: `${canEdit ? `<button class="btn left" data-edit>${icon('edit')}Editar</button>` : ''}<button class="btn" data-close>Fechar</button>`,
    });
    m.el.addEventListener('click', e => {
      const b = e.target.closest('[data-receipt]');
      if (b) openReceipt(Number(b.dataset.receipt), ctx);
      const os = e.target.closest('[data-os]');
      if (os) openOsDoc(Number(os.dataset.os), ctx);
    });
    m.el.querySelector('[data-edit]')?.addEventListener('click', () => { m.close(); form(c); });
  }

  $('#cusTable', el).addEventListener('click', async e => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const c = rows.find(r => String(r.id) === tr.dataset.id);
    const act = e.target.closest('[data-act]')?.dataset.act;
    try {
      if (act === 'edit') return form(c);
      if (act === 'delete') {
        const ok = await confirmDialog({ title: 'Excluir cliente', message: `Excluir <b>${esc(c.name)}</b> (código ${custCode(c.code)})? Clientes com ${cell ? 'ordens de serviço' : 'vendas'} registradas não podem ser excluídos, apenas desativados.`, confirmLabel: 'Excluir', danger: true });
        if (!ok) return;
        await api.del(`/api/customers/${c.id}?biz=${biz}`);
        toast('Cliente excluído.');
        return load();
      }
      await detail(c.id);
    } catch (ex) { toastError(ex); }
  });
  $('#cusQ', el).addEventListener('input', debounce(e => { q = e.target.value.trim(); load().catch(toastError); }));
  await load();
}
