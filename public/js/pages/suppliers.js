import { api } from '../api.js';
import { icon } from '../icons.js';
import { $, confirmDialog, date, debounce, emptyRow, esc, int, money, openModal, statusTag, submitting, toast, toastError } from '../ui.js';

export default async function suppliers(el, ctx) {
  const canEdit = ctx.can('suppliers.edit');
  let q = '';
  let rows = [];

  el.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h2>Fornecedores</h2><span class="sub" id="supCount"></span></div>
      <div class="panel-body"><div class="filters"><label class="field search"><span>Pesquisar</span><input id="supQ" placeholder="Nome, CNPJ ou telefone"></label></div></div>
      <div class="panel-body flush table-wrap" id="supTable"></div>
    </section>`;

  if (canEdit) ctx.setActions(`<button class="btn primary" data-new>${icon('plus')}Novo fornecedor</button>`).querySelector('[data-new]').addEventListener('click', () => form(null));

  async function load() {
    rows = await api.get('/api/suppliers', { q });
    $('#supCount', el).textContent = `${rows.length} fornecedor(es) · ${money(rows.reduce((s, r) => s + r.total_bought, 0))} comprados`;
    $('#supTable', el).innerHTML = `<table>
      <thead><tr><th>Fornecedor</th><th class="hide-sm">Telefone</th><th class="hide-sm">CNPJ</th><th class="num">Compras</th><th class="num">Total comprado</th><th class="hide-sm">Última compra</th><th></th></tr></thead>
      <tbody>${rows.length ? rows.map(s => `<tr data-id="${s.id}" class="clickable ${s.active ? '' : 'canceled'}">
        <td><div class="cell-title">${esc(s.name)}</div>${s.address ? `<div class="cell-sub">${esc(s.address)}</div>` : ''}</td>
        <td class="hide-sm">${esc(s.phone || '—')}</td><td class="hide-sm">${esc(s.cnpj || '—')}</td>
        <td class="num">${int(s.purchases)}</td><td class="num">${money(s.total_bought)}</td><td class="hide-sm">${date(s.last_purchase)}</td>
        <td class="num nowrap keep">${canEdit ? `<button class="btn ghost sm icon" data-act="edit" aria-label="Editar" title="Editar">${icon('edit')}</button>
          <button class="btn ghost sm icon" data-act="delete" aria-label="Excluir" title="Excluir">${icon('trash')}</button>` : ''}</td></tr>`).join('') : emptyRow(7, 'Nenhum fornecedor cadastrado.')}</tbody></table>`;
  }

  function form(s) {
    const m = openModal({
      title: s ? `Editar · ${s.name}` : 'Novo fornecedor',
      body: `<div class="grid g2">
          <label class="field span2"><span>Nome do fornecedor <b>*</b></span><input data-f="name" maxlength="100" value="${esc(s?.name || '')}"></label>
          <label class="field"><span>Telefone</span><input data-f="phone" maxlength="30" value="${esc(s?.phone || '')}" inputmode="tel"></label>
          <label class="field"><span>CNPJ (opcional)</span><input data-f="cnpj" maxlength="20" value="${esc(s?.cnpj || '')}" inputmode="numeric"></label>
          <label class="field span2"><span>E-mail</span><input data-f="email" type="email" maxlength="100" value="${esc(s?.email || '')}"></label>
          <label class="field span2"><span>Endereço</span><input data-f="address" maxlength="300" value="${esc(s?.address || '')}"></label>
          <label class="field span2"><span>Observações</span><textarea data-f="notes" maxlength="1000">${esc(s?.notes || '')}</textarea></label>
          ${s ? `<label class="check span2"><input type="checkbox" data-active ${s.active ? 'checked' : ''}> Fornecedor ativo</label>` : ''}
        </div><div class="form-error" data-err></div>`,
      foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>',
    });
    m.el.querySelector('[data-ok]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      const body = {};
      m.el.querySelectorAll('[data-f]').forEach(i => { body[i.dataset.f] = i.value; });
      if (s) body.active = m.el.querySelector('[data-active]').checked;
      try {
        if (s) await api.put(`/api/suppliers/${s.id}`, body); else await api.post('/api/suppliers', body);
        m.close();
        toast('Fornecedor salvo.');
        load().catch(toastError);
      } catch (ex) { m.el.querySelector('[data-err]').textContent = ex.message; }
    }));
  }

  async function detail(id) {
    const s = await api.get(`/api/suppliers/${id}`);
    openModal({
      title: s.name,
      size: 'wide',
      body: `<dl class="kv">
          <dt>Telefone</dt><dd>${esc(s.phone || '—')}</dd><dt>CNPJ</dt><dd>${esc(s.cnpj || '—')}</dd>
          <dt>E-mail</dt><dd>${esc(s.email || '—')}</dd><dt>Endereço</dt><dd>${esc(s.address || '—')}</dd>
          ${s.notes ? `<dt>Observações</dt><dd>${esc(s.notes)}</dd>` : ''}
          <dt>Total comprado</dt><dd class="amber">${money(s.total_bought)} em ${int(s.purchases)} compra(s)</dd>
        </dl>
        <div class="section-label" style="margin:0">Histórico de compras</div>
        <div class="table-wrap"><table><thead><tr><th>Nº</th><th>Data</th><th class="num">Garrafas</th><th class="num">Total</th><th>Situação</th></tr></thead>
        <tbody>${s.history.length ? s.history.map(p => `<tr class="${p.status === 'cancelada' ? 'canceled' : ''}"><td>${p.id}</td><td>${date(p.purchase_date)}</td>
          <td class="num">${int(p.units)}</td><td class="num">${money(p.total)}</td><td class="keep">${statusTag(p.status)}</td></tr>`).join('') : emptyRow(5, 'Nenhuma compra registrada.')}</tbody></table></div>`,
      foot: '<button class="btn" data-close>Fechar</button>',
    });
  }

  $('#supTable', el).addEventListener('click', async e => {
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const s = rows.find(r => String(r.id) === tr.dataset.id);
    const act = e.target.closest('[data-act]')?.dataset.act;
    try {
      if (act === 'edit') return form(s);
      if (act === 'delete') {
        const ok = await confirmDialog({ title: 'Excluir fornecedor', message: `Excluir <b>${esc(s.name)}</b>? Fornecedores com compras registradas não podem ser excluídos, apenas desativados.`, confirmLabel: 'Excluir', danger: true });
        if (!ok) return;
        await api.del(`/api/suppliers/${s.id}`);
        toast('Fornecedor excluído.');
        return load();
      }
      await detail(s.id);
    } catch (ex) { toastError(ex); }
  });
  $('#supQ', el).addEventListener('input', debounce(e => { q = e.target.value.trim(); load().catch(toastError); }));
  await load();
}
