import { api } from '../api.js';
import { icon } from '../icons.js';
import { custCode, openReceipt, schedParts } from '../receipt.js';
import { isCredit, isDebit, withFee } from '../cell.js';
import {
  $, confirmDialog, date, debounce, emptyRow, esc, int, isoDate, isoDateTimeLocal, datetime, money, moneyCell, openModal, pct, periodControl,
  reasonDialog, round2, statusTag, submitting, toNum, toast, toastError, variantPicker,
} from '../ui.js';

export default async function sales(el, ctx) {
  const canCreate = ctx.can('sales.create');
  const showCost = ctx.can('costs.view');
  const methods = ctx.settings.payment_methods;
  let variants = [];
  let customers = [];
  let chosen = null; // cliente escolhido na lista
  let lines = [];
  let filters = { key: '30d', q: '', payment_method: '', status: '' };

  el.innerHTML = `
    ${canCreate ? `
    <section class="panel" id="newSale">
      <div class="panel-head"><h2>Nova venda</h2><span class="sub">busque pelo nome, marca, volume ou código</span></div>
      <div class="panel-body grid" style="grid-template-columns:minmax(0,1fr) 340px;gap:20px" id="saleGrid">
        <div class="grid" style="align-content:start">
          <label class="field"><span>Adicionar produto</span><input id="saleSearch" placeholder="Ex.: black label 1 litro"></label>
          <div class="lines" id="saleLines"></div>
          <div class="grid g3">
            <label class="field"><span>Forma de pagamento <b>*</b></span><select id="salePay">${methods.map(m => `<option>${esc(m)}</option>`).join('')}</select></label>
            <label class="field"><span id="saleDateLbl">Data e hora <b>*</b></span><input type="datetime-local" id="saleDate"></label>
            <div class="field"><label for="saleCustomer">Cliente (opcional)</label><input id="saleCustomer" maxlength="100" placeholder="Nome, código ou telefone"><div class="cust-hint" id="custHint"></div></div>
          </div>
          <div class="sched-box" id="schedBox">
            <label class="check"><input type="checkbox" id="saleSched"> ${icon('clock')} Agendar esta venda <span class="faint">(entrega ou retirada em outra data)</span></label>
            <div class="sched-opts" id="schedOpts" hidden>
              <div class="seg" role="radiogroup" aria-label="Pagamento do agendamento">
                <button type="button" class="seg-btn on" data-spaid="0">Paga na entrega</button>
                <button type="button" class="seg-btn" data-spaid="1">Já pagou (antecipado)</button>
              </div>
              <p class="faint" style="margin:0">As garrafas saem do estoque agora e ficam reservadas. A venda entra nos relatórios na data marcada acima e sai com um <b>comprovante de agendamento</b>.</p>
            </div>
          </div>
          <div class="sale-card" id="saleCard" hidden></div>
          <label class="field"><span>Observações</span><input id="saleNotes" maxlength="500"></label>
        </div>
        <div class="grid" style="align-content:start">
          <div class="summary" id="saleSummary"></div>
          <button class="btn primary" id="saleSubmit" style="height:42px">Registrar venda</button>
          <button class="btn ghost" id="saleClear">Limpar</button>
        </div>
      </div>
    </section>` : ''}
    <section class="panel" id="schedPanel">
      <div class="panel-head"><h2>${icon('clock')} Vendas agendadas</h2><span class="sub" id="schedCount"></span></div>
      <div class="panel-body flush" id="schedList"></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Histórico de vendas</h2><span class="sub" id="salesCount"></span></div>
      <div class="panel-body"><div class="filters">
        <div class="filters" id="salesPeriod"></div>
        <label class="field search"><span>Pesquisar</span><input id="salesQ" placeholder="Produto, cliente ou código do cliente"></label>
        <label class="field"><span>Pagamento</span><select id="salesPay"><option value="">Todos</option>${methods.map(m => `<option>${esc(m)}</option>`).join('')}</select></label>
        <label class="field"><span>Situação</span><select id="salesStatus"><option value="">Todas</option><option value="ativa">Ativas</option><option value="cancelada">Canceladas</option></select></label>
      </div></div>
      <div class="panel-body flush table-wrap" id="salesTable"></div>
    </section>`;

  if (window.innerWidth < 1000 && $('#saleGrid', el)) $('#saleGrid', el).style.gridTemplateColumns = 'minmax(0,1fr)';

  // ---------- Nova venda ----------
  async function loadVariants() { variants = await api.get('/api/variants'); }
  async function loadCustomers() { customers = ctx.can('customers.view') ? await api.get('/api/customers', { biz: 'adega' }) : []; }

  // ---------- Cliente da venda: cada cliente tem um código e cada compra dele é numerada ----------
  const normName = s => String(s || '').trim().toLocaleLowerCase('pt-BR');
  const nextCode = () => customers.reduce((m, c) => Math.max(m, c.code), 0) + 1;
  function matchCustomer() {
    const v = normName($('#saleCustomer', el).value);
    if (chosen && normName(chosen.name) === v) return chosen;
    return customers.filter(c => c.active && normName(c.name) === v).sort((a, b) => a.code - b.code)[0] || null;
  }
  function renderCustHint() {
    const box = $('#custHint', el);
    const text = $('#saleCustomer', el).value.trim();
    const c = matchCustomer();
    if (!text) box.innerHTML = '<span class="muted">Sem cliente: o recibo sai como Consumidor.</span>';
    else if (c) box.innerHTML = `<span class="cus-code">${custCode(c.code)}</span> cliente cadastrado · esta será a compra nº <b>${c.last_seq + 1}</b>`;
    else box.innerHTML = `<span class="cus-code new">${custCode(nextCode())}</span> cliente novo: será cadastrado com este código`;
  }
  function customerPicker() {
    const input = $('#saleCustomer', el);
    const wrap = document.createElement('div');
    wrap.className = 'picker';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const list = document.createElement('div');
    list.className = 'picker-list';
    list.hidden = true;
    wrap.appendChild(list);
    input.setAttribute('autocomplete', 'off');
    let results = [];
    let idx = -1;
    const render = () => {
      const raw = input.value.trim();
      const terms = normName(raw).normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/\s+/).filter(Boolean);
      if (!terms.length) { list.hidden = true; results = []; return; }
      results = customers.filter(c => {
        if (!c.active) return false;
        const hay = normName(`${c.name} ${custCode(c.code)} ${c.phone || ''} ${c.document || ''}`).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        return terms.every(t => hay.includes(t));
      }).slice(0, 8);
      idx = -1;
      list.innerHTML = results.map((c, i) => `<div class="picker-item" data-i="${i}"><span><span class="cus-code">${custCode(c.code)}</span> ${esc(c.name)}</span>\n        <span class="pi-meta">${c.phone ? `${esc(c.phone)} · ` : ''}${int(c.purchases)} compra(s)</span></div>`).join('');
      list.hidden = !results.length;
    };
    const pick = i => {
      const c = results[i];
      if (!c) return;
      chosen = c;
      input.value = c.name;
      list.hidden = true;
      renderCustHint();
    };
    const highlight = () => list.querySelectorAll('.picker-item').forEach((n, i) => n.classList.toggle('on', i === idx));
    input.addEventListener('input', () => { if (chosen && normName(chosen.name) !== normName(input.value)) chosen = null; render(); renderCustHint(); });
    input.addEventListener('focus', render);
    input.addEventListener('keydown', e => {
      if (list.hidden) return;
      if (e.key === 'ArrowDown') { idx = Math.min(idx + 1, results.length - 1); highlight(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { idx = Math.max(idx - 1, 0); highlight(); e.preventDefault(); }
      else if (e.key === 'Enter' && idx >= 0) { e.preventDefault(); pick(idx); }
      else if (e.key === 'Escape') { list.hidden = true; e.stopPropagation(); }
    });
    list.addEventListener('mousedown', e => {
      const it = e.target.closest('.picker-item');
      if (it) { e.preventDefault(); pick(Number(it.dataset.i)); }
    });
    input.addEventListener('blur', () => setTimeout(() => { list.hidden = true; }, 120));
  }

  // Venda sem estoque: no modo padrão, a quantidade que falta entra automaticamente
  const autoEntry = () => (ctx.settings?.negative_stock_mode ?? 'auto') !== 'autorizar';

  function renderLines() {
    const box = $('#saleLines', el);
    if (!lines.length) {
      box.innerHTML = '<div class="empty">Nenhum produto adicionado.</div>';
    } else {
      box.innerHTML = `<div class="line line-head ${showCost ? 'with-cost' : ''}"><span>Produto</span><span class="right">Qtd</span><span class="right">Preço unit.</span>${showCost ? '<span class="right">Custo unit. <span class="tip-ico" data-tip="Vem preenchido com o custo médio do estoque. Altere se a garrafa custou outro valor: o lucro desta venda usa o custo informado.">' + icon('info') + '</span></span>' : ''}<span class="right">Total</span><span></span></div>` +
        lines.map((l, i) => {
          const after = l.v.qty - lines.filter(x => x.v.id === l.v.id).reduce((s, x) => s + toNum(x.qty), 0);
          return `<div class="line ${showCost ? 'with-cost' : ''}" data-i="${i}">
            <div class="l-name"><span class="cell-title">${esc(l.v.full_name)}</span>
              <span class="cell-sub">estoque ${int(l.v.qty)} → ${after < 0 && autoEntry()
                ? `0 · <span class="amber" data-tip="Não há garrafas suficientes registradas. Ao vender, o sistema registra a entrada que falta e o estoque fica em zero.">+${int(-after)} entrada automática</span>`
                : `<span class="${after < 0 ? 'neg' : ''}">${int(after)}</span>`}${showCost ? (l.v.avg_cost ? ` · custo médio ${money(l.v.avg_cost)}` : ' · <span class="amber">informe o custo</span>') : ''}</span></div>
            <label class="l-in"><span>Qtd</span><input type="number" min="1" step="1" value="${l.qty}" data-f="qty" aria-label="Quantidade"></label>
            <label class="l-in"><span>Preço unit.</span><input type="number" min="0" step="0.01" value="${l.price}" data-f="price" class="l-price" aria-label="Preço unitário"></label>
            ${showCost ? `<label class="l-in"><span>Custo unit.</span><input type="number" min="0" step="0.01" value="${esc(l.cost)}" data-f="cost" class="l-cost ${l.costEdited ? 'edited' : ''}" placeholder="0,00" aria-label="Custo unitário da garrafa"></label>` : ''}
            <span class="right l-total">${lineTotal(l)}</span>
            <button class="btn ghost sm icon" data-rm aria-label="Remover">${icon('x')}</button>
          </div>`;
        }).join('');
    }
    renderSummary();
  }

  // Custo usado no lucro: o informado na venda ou, se não foi alterado, o custo médio do estoque.
  const unitCost = l => (l.costEdited ? toNum(l.cost) : (l.v.avg_cost || 0));
  function lineTotal(l) {
    const total = toNum(l.qty) * toNum(l.price);
    if (!showCost) return money(total);
    const profit = round2(total - toNum(l.qty) * unitCost(l));
    return `${money(total)}<small class="${profit < 0 ? 'neg' : 'pos'}">lucro ${money(profit)}</small>`;
  }

  // ---------- Agendamento ----------
  const sched = { on: false, paid: false, touched: false };
  function renderSched() {
    if (!$('#saleSched', el)) return;
    $('#saleSched', el).checked = sched.on;
    $('#schedOpts', el).hidden = !sched.on;
    $('#schedBox', el).classList.toggle('on', sched.on);
    el.querySelectorAll('[data-spaid]').forEach(b => b.classList.toggle('on', (b.dataset.spaid === '1') === sched.paid));
    $('#saleDateLbl', el).innerHTML = sched.on ? 'Data e hora da entrega <b>*</b>' : 'Data e hora <b>*</b>';
    $('#saleSubmit', el).textContent = sched.on ? 'Agendar venda' : 'Registrar venda';
  }
  // Data num dia futuro: sugere agendar (se a pessoa ainda não mexeu na opção)
  function autoSched() {
    const v = $('#saleDate', el).value;
    if (!sched.touched) { sched.on = !!v && v.slice(0, 10) > isoDate(); renderSched(); }
  }

  // ---------- Cartão: parcelas e taxa da maquininha ----------
  const card = { n: 1, pass: false, touched: false };
  const feeFor = (method, n) => {
    const st = ctx.settings || {};
    if (isCredit(method)) return Number((st.card_fees || [])[n - 1]) || 0;
    if (isDebit(method)) return Number(st.debit_fee) || 0;
    return 0;
  };
  /** Valores do cartão para o total atual: taxa, quanto o cliente paga e quanto a loja recebe. */
  function cardInfo(total) {
    const method = $('#salePay', el)?.value || '';
    const credit = isCredit(method), debit = !credit && isDebit(method);
    const n = credit ? card.n : null;
    const pctV = feeFor(method, card.n);
    const pass = pctV > 0 && card.pass;
    const charged = pass ? withFee(total, pctV) : round2(total);
    const fee = pctV > 0 ? round2(charged * pctV / 100) : 0;
    return { method, credit, debit, isCard: credit || debit, n, pct: pctV, pass, charged, fee, net: round2(charged - fee) };
  }
  const pctTxt = v => `${String(v).replace('.', ',')}%`;
  function renderCard() {
    const box = $('#saleCard', el);
    if (!box) return;
    const t = totals();
    const c = cardInfo(t.total);
    box.hidden = !c.isCard;
    if (!c.isCard) return;
    const opts = c.credit ? Array.from({ length: 12 }, (_, i) => {
      const n = i + 1, p = feeFor(c.method, n);
      const value = c.pass && p > 0 ? withFee(t.total, p) : t.total;
      return `<option value="${n}" ${n === card.n ? 'selected' : ''}>${n}x de ${money(value / n)}${p > 0 ? ` · taxa ${pctTxt(p)}` : ''}</option>`;
    }).join('') : '';
    box.innerHTML = `
      ${c.credit ? `<label class="field"><span>Parcelas</span><select id="saleInst">${opts}</select></label>` : ''}
      ${c.pct > 0 ? `
        <label class="check"><input type="checkbox" id="salePass" ${card.pass ? 'checked' : ''}> Repassar a taxa ao cliente</label>
        <div class="sc-rows">
          <div><span class="muted">Taxa da maquininha (${pctTxt(c.pct)})</span><span>${money(c.fee)}</span></div>
          <div><span>${c.pass ? 'Cliente paga (com a taxa)' : 'Cliente paga'}</span><b>${money(c.charged)}${c.n > 1 ? ` <small class="muted">em ${c.n}x de ${money(c.charged / c.n)}</small>` : ''}</b></div>
          <div><span class="muted">${c.pass ? 'A taxa sai do valor pago pelo cliente; a loja recebe' : 'A loja paga a taxa e recebe'}</span><span>${money(c.net)}</span></div>
        </div>`
      : `<p class="faint" style="margin:0">Sem taxa cadastrada para ${c.credit ? `${card.n}x` : 'o débito'}.${ctx.isAdmin() ? ' Cadastre em <a href="#/configuracoes">Configurações → Cartão de crédito e débito</a>.' : ''}</p>`}`;
  }

  function totals() {
    const subtotal = round2(lines.reduce((s, l) => s + toNum(l.qty) * toNum(l.price), 0));
    const discount = round2(toNum($('#saleDiscount', el)?.value));
    const total = round2(subtotal - discount);
    const cogs = round2(lines.reduce((s, l) => s + toNum(l.qty) * unitCost(l), 0));
    return { subtotal, discount, total, cogs, profit: round2(total - cogs) };
  }

  function renderSummary() {
    const box = $('#saleSummary', el);
    const prevDiscount = $('#saleDiscount', el)?.value ?? '';
    const t = totals();
    box.innerHTML = `
      <div><span class="muted">Itens</span><span id="sumUnits">${int(lines.reduce((s, l) => s + toNum(l.qty), 0))} garrafa(s)</span></div>
      <div><span class="muted">Subtotal</span><span id="sumSubtotal">${money(t.subtotal)}</span></div>
      <div><label for="saleDiscount" class="muted">Desconto (R$)</label><input type="number" id="saleDiscount" min="0" step="0.01" value="${esc(prevDiscount)}" style="width:120px;height:28px"></div>
      <div><span>Total da venda</span><span class="total" id="sumTotal">${money(t.total)}</span></div>
      <div class="sum-card" id="sumCard"></div>
      ${showCost ? `
      <div><span class="muted">Custo das mercadorias</span><span id="sumCogs">${money(t.cogs)}</span></div>
      <div><span class="muted">Lucro bruto</span><span id="sumProfit">${moneyCell(t.profit)}</span></div>
      <div><span class="muted">Margem</span><span id="sumMargin">${pct(t.total > 0 ? (t.profit / t.total) * 100 : 0)}</span></div>` : ''}`;
    $('#saleDiscount', el).addEventListener('input', updateSummaryNumbers);
    updateSummaryNumbers();
  }
  function updateSummaryNumbers() {
    const t = totals();
    renderCard();
    const c = cardInfo(t.total);
    const extra = $('#sumCard', el);
    if (extra) extra.innerHTML = c.isCard && c.fee > 0 ? `
      <div><span class="muted">Taxa do cartão${c.pass ? ' (cliente paga)' : ''}</span><span>${money(c.fee)}</span></div>
      ${c.pass ? `<div><span>Cliente paga</span><span class="total-sm">${money(c.charged)}</span></div>` : ''}
      ${showCost && !c.pass ? `<div><span class="muted">Lucro após a taxa</span><span>${moneyCell(round2(t.profit - c.fee))}</span></div>` : ''}` : '';
    $('#sumUnits', el).textContent = `${int(lines.reduce((s, l) => s + toNum(l.qty), 0))} garrafa(s)`;
    $('#sumSubtotal', el).textContent = money(t.subtotal);
    $('#sumTotal', el).innerHTML = `<span class="${t.total < 0 ? 'neg' : ''}">${money(t.total)}</span>`;
    if (showCost) {
      $('#sumCogs', el).textContent = money(t.cogs);
      $('#sumProfit', el).innerHTML = moneyCell(t.profit);
      $('#sumMargin', el).textContent = pct(t.total > 0 ? (t.profit / t.total) * 100 : 0);
    }
  }

  function resetForm() {
    lines = [];
    $('#saleDate', el).value = isoDateTimeLocal();
    $('#saleCustomer', el).value = '';
    chosen = null;
    renderCustHint();
    $('#saleNotes', el).value = '';
    renderLines();
    $('#saleDiscount', el).value = '';
    Object.assign(card, { n: 1, pass: false, touched: false });
    Object.assign(sched, { on: false, paid: false, touched: false });
    renderSched();
    updateSummaryNumbers();
  }

  function askAuthorization(shortages, message) {
    return new Promise(resolve => {
      let result = null;
      const admin = ctx.isAdmin();
      const m = openModal({
        title: 'Estoque insuficiente',
        body: `<div class="callout neg">${esc(message)}</div>
          <table><thead><tr><th>Produto</th><th class="num">Disponível</th><th class="num">Na venda</th><th class="num">Ficará</th></tr></thead>
          <tbody>${shortages.map(s => `<tr><td>${esc(s.name)}</td><td class="num">${int(s.available)}</td><td class="num">${int(s.requested)}</td><td class="num neg">${int(s.available - s.requested)}</td></tr>`).join('')}</tbody></table>
          ${admin
            ? '<label class="check"><input type="checkbox" data-self> Autorizo esta venda com estoque negativo como administrador.</label>'
            : `<p class="muted" style="margin:0">Para concluir, um administrador precisa autorizar com usuário e senha.</p>
               <div class="grid g2"><label class="field"><span>Usuário do administrador</span><input data-u autocomplete="off"></label>
               <label class="field"><span>Senha</span><input type="password" data-p autocomplete="off"></label></div>`}
          <div class="form-error" data-err></div>`,
        foot: '<button class="btn" data-close>Voltar</button><button class="btn danger" data-ok>Autorizar e registrar</button>',
      });
      m.el.querySelector('[data-ok]').addEventListener('click', () => {
        if (admin) {
          if (!m.el.querySelector('[data-self]').checked) { m.el.querySelector('[data-err]').textContent = 'Marque a autorização.'; return; }
          result = { self: true };
        } else {
          const username = m.el.querySelector('[data-u]').value.trim();
          const password = m.el.querySelector('[data-p]').value;
          if (!username || !password) { m.el.querySelector('[data-err]').textContent = 'Informe usuário e senha.'; return; }
          result = { username, password };
        }
        m.close();
      });
      m.onClose(() => resolve(result));
    });
  }

  function showReceipt(r, body) {
    const done = openModal({
      title: r.schedule_status === 'agendada' ? `Venda nº ${r.id} agendada` : `Venda nº ${r.id} registrada`,
      body: `${r.schedule_status === 'agendada' ? `<div class="callout">${icon('clock')} Entrega agendada para <b>${esc(schedParts(body.sale_date.replace('T', ' ')).long)}, às ${esc(body.sale_date.slice(11, 16))}</b> · ${r.paid ? 'já paga' : 'pagamento na entrega'}. As garrafas ficaram reservadas.</div>` : ''}<div class="summary">
          <div><span class="muted">Subtotal</span><span>${money(r.subtotal)}</span></div>
          <div><span class="muted">Desconto</span><span>${money(r.discount)}</span></div>
          <div><span>Total da venda</span><span class="total">${money(r.total)}</span></div>
          ${showCost ? `<div><span class="muted">Custo das mercadorias vendidas</span><span>${money(r.cogs)}</span></div>
          <div><span class="muted">Lucro bruto</span><span>${moneyCell(r.gross_profit)}</span></div>
          <div><span class="muted">Margem</span><span>${pct(r.margin)}</span></div>` : ''}
          <div><span class="muted">Pagamento</span><span>${esc(body.payment_method)}${r.installments > 1 ? ` · ${r.installments}x` : ''}</span></div>
          ${r.card_fee > 0 ? `<div><span class="muted">Taxa do cartão (${String(r.fee_pct).replace('.', ',')}%)${r.fee_passed ? ' · paga pelo cliente' : ' · lançada nas despesas'}</span><span>${money(r.card_fee)}</span></div>
          ${r.fee_passed ? `<div><span>Cliente pagou</span><span class="total">${money(r.amount_charged)}</span></div>` : ''}` : ''}
          ${r.customer ? `<div><span class="muted">Cliente</span><span><span class="cus-code">${custCode(r.customer.code)}</span> ${esc(r.customer.name)} · compra nº ${int(r.customer.seq)}</span></div>` : ''}
        </div>
        ${r.autoEntries?.length ? `<div class="callout">Entrada automática registrada (vendido sem estoque): ${r.autoEntries.map(a => `<b>${esc(a.name)}</b> +${int(a.qty)}`).join(' · ')}</div>` : ''}
        <div><div class="section-label" style="margin:0 0 6px">Saldo de estoque após a venda</div>
        <table><tbody>${r.stockAfter.map(s => `<tr><td>${esc(s.name)}</td><td class="num ${s.qty < 0 ? 'neg' : ''}">${int(s.qty)}</td></tr>`).join('')}</tbody></table></div>`,
      foot: `<button class="btn" data-close>Concluir</button><button class="btn primary" data-receipt>${icon('receipt')}${r.schedule_status === 'agendada' ? 'Comprovante de agendamento' : 'Recibo'}</button>`,
    });
    done.el.querySelector('[data-receipt]').addEventListener('click', () => { done.close(); openReceipt(r.id, ctx); });
  }

  async function submitSale(btn) {
    if (!lines.length) { toast('Adicione pelo menos um produto.', 'error'); return; }
    for (const l of lines) {
      if (!Number.isInteger(toNum(l.qty)) || toNum(l.qty) < 1) { toast(`Quantidade inválida em ${l.v.full_name}.`, 'error'); return; }
      if (toNum(l.price) <= 0) { toast(`Informe o preço de venda de ${l.v.full_name}.`, 'error'); return; }
      if (showCost && l.costEdited && (l.cost === '' || toNum(l.cost) < 0)) { toast(`Informe um custo válido para ${l.v.full_name}.`, 'error'); return; }
    }
    const t = totals();
    if (t.discount < 0 || t.discount > t.subtotal) { toast('O desconto deve estar entre zero e o subtotal.', 'error'); return; }
    const body = {
      items: lines.map(l => ({ variant_id: l.v.id, qty: toNum(l.qty), unit_price: toNum(l.price),
        ...(showCost && l.costEdited ? { unit_cost: toNum(l.cost) } : {}) })),
      discount: t.discount,
      payment_method: $('#salePay', el).value,
      ...(() => { const c = cardInfo(t.total); return c.isCard ? { installments: c.n, pass_fee: c.pass } : {}; })(),
      sale_date: $('#saleDate', el).value,
      customer: $('#saleCustomer', el).value,
      customer_id: matchCustomer()?.id ?? null,
      notes: $('#saleNotes', el).value,
      ...(sched.on ? { scheduled: true, paid: sched.paid } : {}),
    };
    if (sched.on && !body.sale_date) { toast('Informe a data e a hora da entrega.', 'error'); return; }
    await submitting(btn, async () => {
      try {
        let r;
        try {
          r = await api.post('/api/sales', body);
        } catch (e) {
          if (e.data?.code !== 'ESTOQUE_INSUFICIENTE' || !e.data.shortages) throw e;
          let message = e.message;
          for (;;) {
            const auth = await askAuthorization(e.data.shortages, message);
            if (!auth) return;
            try { r = await api.post('/api/sales', { ...body, authorization: auth }); break; } catch (e2) {
              if (e2.data?.code !== 'ESTOQUE_INSUFICIENTE') throw e2;
              message = e2.message;
            }
          }
        }
        showReceipt(r, body);
        await loadCustomers().catch(() => {});
        resetForm();
        await loadVariants();
        loadList();
        loadScheduled().catch(toastError);
      } catch (e) { toastError(e); }
    });
  }

  if (canCreate) {
    await Promise.all([loadVariants(), loadCustomers()]);
    customerPicker();
    variantPicker($('#saleSearch', el), {
      items: () => variants,
      inStockFirst: true,
      meta: v => `estoque ${int(v.qty)} · ${v.sale_price ? money(v.sale_price) : 'sem preço'}`,
      onPick: v => {
        const ex = lines.find(l => l.v.id === v.id);
        if (ex) ex.qty = toNum(ex.qty) + 1;
        else lines.push({ v, qty: 1, price: v.sale_price || '', cost: v.avg_cost ? round2(v.avg_cost) : '', costEdited: false });
        renderLines();
        if (!v.sale_price) $(`.line[data-i="${lines.length - 1}"] [data-f="price"]`, el)?.focus();
      },
    });
    const box = $('#saleLines', el);
    box.addEventListener('input', e => {
      const row = e.target.closest('.line[data-i]');
      if (!row || !e.target.dataset.f) return;
      const l = lines[Number(row.dataset.i)];
      l[e.target.dataset.f] = e.target.value;
      if (e.target.dataset.f === 'cost') { l.costEdited = true; e.target.classList.add('edited'); }
      $('.l-total', row).innerHTML = lineTotal(l);
      updateSummaryNumbers();
    });
    box.addEventListener('change', e => { if (e.target.dataset.f === 'qty') renderLines(); });
    box.addEventListener('click', e => {
      const rm = e.target.closest('[data-rm]');
      if (!rm) return;
      lines.splice(Number(rm.closest('.line').dataset.i), 1);
      renderLines();
    });
    $('#saleSubmit', el).addEventListener('click', e => submitSale(e.currentTarget));
    $('#salePay', el).addEventListener('change', () => { card.n = 1; if (!card.touched) card.pass = false; updateSummaryNumbers(); });
    $('#saleCard', el).addEventListener('change', e => {
      if (e.target.id === 'saleInst') {
        card.n = Number(e.target.value) || 1;
        if (!card.touched) card.pass = card.n > 1; // parcelado: sugere repassar a taxa
      } else if (e.target.id === 'salePass') { card.pass = e.target.checked; card.touched = true; }
      updateSummaryNumbers();
    });
    $('#saleClear', el).addEventListener('click', resetForm);
    $('#saleDate', el).addEventListener('change', autoSched);
    $('#saleSched', el).addEventListener('change', e => { sched.on = e.target.checked; sched.touched = true; renderSched(); });
    $('#schedOpts', el).addEventListener('click', e => {
      const b = e.target.closest('[data-spaid]');
      if (b) { sched.paid = b.dataset.spaid === '1'; renderSched(); }
    });
    resetForm();
  }

  // ---------- Histórico ----------
  async function loadList() {
    const p = filters;
    const rows = await api.get('/api/sales', { from: p.from, to: p.to, q: p.q, payment_method: p.payment_method, status: p.status });
    const active = rows.filter(r => r.status === 'ativa');
    const sum = active.reduce((s, r) => s + r.total, 0);
    $('#salesCount', el).textContent = `${rows.length} venda(s) · ${money(sum)} em vendas ativas`;
    const cols = showCost ? 9 : 8;
    $('#salesTable', el).innerHTML = `<table>
      <thead><tr><th>Nº</th><th>Data</th><th>Itens</th><th class="hide-sm">Cliente</th><th class="hide-sm">Pagamento</th><th class="num">Total</th>
      ${showCost ? '<th class="num">Lucro</th>' : ''}<th class="hide-sm">Vendedor</th><th>Situação</th></tr></thead>
      <tbody>${rows.length ? rows.map(r => `<tr class="clickable ${r.status === 'cancelada' ? 'canceled' : ''}" data-id="${r.id}">
        <td>${r.id}</td><td class="nowrap">${datetime(r.sale_date)}</td>
        <td class="items"><span class="cell-title">${esc(r.items_desc || '')}</span></td>
        <td class="hide-sm">${r.customer ? `<div class="cell-title">${esc(r.customer)}</div>${r.customer_code ? `<div class="cell-sub">cód. ${custCode(r.customer_code)} · compra nº ${int(r.customer_seq)}</div>` : ''}` : '—'}</td><td class="hide-sm">${esc(r.payment_method)}</td>
        <td class="num">${money(r.total)}</td>${showCost ? `<td class="num">${moneyCell(r.gross_profit)}</td>` : ''}
        <td class="hide-sm muted">${esc(r.user_name || '')}</td><td class="keep">${statusTag(r.status)}${schedTag(r)}</td></tr>`).join('') : emptyRow(cols, 'Nenhuma venda no período.')}</tbody></table>`;
  }

  async function openSale(id) {
    const s = await api.get(`/api/sales/${id}`);
    const canCancel = ctx.can('sales.cancel') && s.status === 'ativa';
    const m = openModal({
      title: `Venda nº ${s.id}`,
      size: 'wide',
      body: `
        <dl class="kv">
          <dt>${s.schedule_status === 'agendada' ? 'Entrega agendada' : 'Data'}</dt><dd>${datetime(s.sale_date)}${schedTag(s)}</dd>
          ${s.schedule_status ? `<dt>Agendamento</dt><dd>${s.schedule_status === 'agendada' ? (s.paid ? 'já paga (antecipado)' : '<span class="amber">a receber na entrega</span>') : `entregue em ${datetime(s.delivered_at)}`}</dd>` : ''}
          <dt>Situação</dt><dd>${statusTag(s.status)}${s.status === 'cancelada' ? ` <span class="muted">em ${datetime(s.canceled_at)} por ${esc(s.canceled_by_name || '')} — ${esc(s.cancel_reason || '')}</span>` : ''}</dd>
          <dt>Cliente</dt><dd>${s.customer ? `${s.customer_code ? `<span class="cus-code">${custCode(s.customer_code)}</span> ` : ''}${esc(s.customer)}${s.customer_seq ? ` <span class="muted">· compra nº ${int(s.customer_seq)} deste cliente</span>` : ''}` : '—'}</dd>
          <dt>Pagamento</dt><dd>${esc(s.payment_method)}${s.installments > 1 ? ` · ${s.installments}x` : ''}</dd>
          ${s.card_fee > 0 ? `<dt>Taxa do cartão</dt><dd>${money(s.card_fee)} · ${s.fee_passed ? `paga pelo cliente (pagou ${money(s.amount_charged)})` : 'paga pela loja (lançada nas despesas)'}</dd>` : ''}
          <dt>Registrada por</dt><dd>${esc(s.user_name || '')} em ${datetime(s.created_at)}</dd>
          ${s.authorized_by_name ? `<dt>Estoque negativo</dt><dd class="amber">autorizado por ${esc(s.authorized_by_name)}</dd>` : ''}
          ${s.notes ? `<dt>Observações</dt><dd>${esc(s.notes)}</dd>` : ''}
        </dl>
        <div class="table-wrap"><table>
          <thead><tr><th>Produto</th><th class="num">Qtd</th><th class="num">Preço unit.</th><th class="num">Desconto</th><th class="num">Total</th>
          ${showCost ? '<th class="num">Custo unit.</th><th class="num">Custo</th><th class="num">Lucro</th>' : ''}</tr></thead>
          <tbody>${s.items.map(i => `<tr><td>${esc(i.full_name)}</td><td class="num">${int(i.qty)}</td><td class="num">${money(i.unit_price)}</td>
            <td class="num">${money(i.discount)}</td><td class="num">${money(i.total)}</td>
            ${showCost ? `<td class="num">${money(i.unit_cost)}${i.cost_manual ? '<div class="cell-sub" title="Custo digitado na venda">informado</div>' : ''}</td><td class="num">${money(i.cogs)}</td><td class="num">${moneyCell(i.profit)}</td>` : ''}</tr>`).join('')}</tbody>
          <tfoot><tr><td>Total</td><td class="num">${int(s.items.reduce((a, i) => a + i.qty, 0))}</td><td></td><td class="num">${money(s.discount)}</td><td class="num">${money(s.total)}</td>
            ${showCost ? `<td></td><td class="num">${money(s.cogs)}</td><td class="num">${moneyCell(s.gross_profit)}</td>` : ''}</tr></tfoot>
        </table></div>`,
      foot: `${canCancel ? `<button class="btn danger left" data-cancel>${icon('ban')}Cancelar venda</button>` : ''}${isSched(s) && canCreate ? `<button class="btn" data-sdeliver>${icon('check')}Entregue</button>` : ''}<button class="btn" data-close>Fechar</button><button class="btn primary" data-receipt>${icon('receipt')}${isSched(s) ? 'Comprovante de agendamento' : 'Recibo'}</button>`,
    });
    m.el.querySelector('[data-receipt]').addEventListener('click', () => openReceipt(s.id, ctx));
    m.el.querySelector('[data-sdeliver]')?.addEventListener('click', async () => { if (await deliver(s)) m.close(); });
    m.el.querySelector('[data-cancel]')?.addEventListener('click', async () => {
      const reason = await reasonDialog({ title: `Cancelar venda nº ${s.id}`, message: 'As garrafas voltam ao estoque pelo mesmo custo com que saíram. A venda continua no histórico como cancelada.', confirmLabel: 'Cancelar venda' });
      if (!reason) return;
      try {
        await api.post(`/api/sales/${s.id}/cancel`, { reason });
        toast(`Venda nº ${s.id} cancelada.`);
        m.close();
        if (canCreate) await loadVariants();
        loadList();
        loadScheduled().catch(toastError);
      } catch (e) { toastError(e); }
    });
  }

  // ---------- Vendas agendadas ----------
  function schedTag(r) {
    if (r.status === 'cancelada' || !r.schedule_status) return '';
    return r.schedule_status === 'agendada' ? ' <span class="tag info">agendada</span>' : ' <span class="tag">entregue</span>';
  }
  const isSched = r => r.status === 'ativa' && r.schedule_status === 'agendada';
  const refresh = async () => { await Promise.all([loadScheduled(), loadList()]); };
  const dayDiff = stamp => Math.round((new Date(`${stamp.slice(0, 10)}T00:00`) - new Date(`${isoDate()}T00:00`)) / 864e5);
  const whenTxt = n => (n < 0 ? `atrasada ${-n} dia(s)` : n === 0 ? 'hoje' : n === 1 ? 'amanhã' : `em ${n} dias`);

  async function loadScheduled() {
    const rows = await api.get('/api/sales/scheduled');
    const due = rows.filter(r => !r.paid).reduce((a, r) => a + (r.fee_passed && r.amount_charged ? r.amount_charged : r.total), 0);
    $('#schedCount', el).textContent = rows.length ? `${rows.length} agendada(s)${due ? ` · ${money(due)} a receber na entrega` : ''}` : '';
    $('#schedList', el).innerHTML = rows.length ? `<div class="sched-list">${rows.map(r => {
      const p = schedParts(r.sale_date), n = dayDiff(r.sale_date);
      return `<div class="sched-row ${n < 0 ? 'late' : n === 0 ? 'today' : ''}" data-sid="${r.id}">
        <div class="sched-cal"><span>${esc(p.month.slice(0, 3))}</span><b>${p.d}</b><small>${esc(p.hour)}</small></div>
        <div class="sched-main">
          <div class="cell-title">${esc(r.customer || 'Consumidor')}${r.customer_code ? ` <span class="cus-code">${custCode(r.customer_code)}</span>` : ''} <span class="muted">· venda nº ${r.id}</span></div>
          <div class="cell-sub">${esc(r.items_desc || '')}</div>
          <div class="cell-sub"><span class="sched-when">${esc(p.wd[0].toUpperCase() + p.wd.slice(1))} · ${whenTxt(n)}</span>${r.customer_phone ? ` · ${esc(r.customer_phone)}` : ''}</div>
        </div>
        <div class="sched-val"><b>${money(r.total)}</b><span class="tag ${r.paid ? 'pos' : 'warn'}">${r.paid ? 'já paga' : 'receber na entrega'}</span><small class="muted">${esc(r.payment_method)}${r.installments > 1 ? ` · ${r.installments}x` : ''}</small></div>
        <div class="sched-acts">
          <button class="btn sm primary" data-act="receipt">${icon('receipt')}Comprovante</button>
          ${canCreate ? `<button class="btn sm" data-act="deliver">${icon('check')}Entregue</button>
          <button class="btn sm" data-act="move">${icon('clock')}Remarcar</button>
          <button class="btn sm ghost" data-act="paid">${r.paid ? 'Marcar a pagar' : 'Marcar como paga'}</button>` : ''}
          <button class="btn sm ghost" data-act="open">Detalhes</button>
        </div>
      </div>`;
    }).join('')}</div>` : '<div class="empty">Nenhuma venda agendada. Para agendar, marque <b>Agendar esta venda</b> em Nova venda.</div>';
    $('#schedList', el)._rows = rows;
  }

  async function deliver(s) {
    const n = dayDiff(s.sale_date);
    const amount = s.fee_passed && s.amount_charged ? s.amount_charged : s.total;
    return new Promise(resolve => {
      let ok = false;
      const m = openModal({
        title: `Confirmar entrega · venda nº ${s.id}`,
        body: `<p style="margin:0">Entrega de <b>${esc(s.customer || 'Consumidor')}</b>, agendada para <b>${datetime(s.sale_date)}</b>.</p>
          ${s.paid ? '<div class="callout">Esta venda já foi paga antecipadamente.</div>' : `<div class="callout warn">Receba <b>${money(amount)}</b> (${esc(s.payment_method)}) na entrega. Ao confirmar, a venda fica marcada como paga.</div>`}
          ${n !== 0 ? `<label class="check"><input type="checkbox" data-move checked> Passar a venda para a data de hoje (${date(isoDate())}) nos relatórios, em vez de ${date(s.sale_date)}</label>` : ''}
          <p class="faint" style="margin:0">Depois da entrega, a venda sai das agendadas e o documento passa a ser o recibo normal (pago).</p>`,
        foot: '<button class="btn" data-close>Voltar</button><button class="btn primary" data-ok>Confirmar entrega</button>',
      });
      m.el.querySelector('[data-ok]').addEventListener('click', async e => {
        await submitting(e.currentTarget, async () => {
          try {
            await api.post(`/api/sales/${s.id}/deliver`, { move_date: !!m.el.querySelector('[data-move]')?.checked });
            toast(`Venda nº ${s.id} entregue.`);
            ok = true;
            m.close();
            refresh().catch(toastError);
          } catch (err) { toastError(err); }
        });
      });
      m.onClose(() => resolve(ok));
    });
  }

  function reschedule(s) {
    const m = openModal({
      title: `Remarcar · venda nº ${s.id}`,
      body: `<p style="margin:0">Agendada para <b>${datetime(s.sale_date)}</b>.</p>
        <label class="field"><span>Nova data e hora da entrega</span><input type="datetime-local" data-d value="${esc(s.sale_date.slice(0, 16).replace(' ', 'T'))}"></label>
        <p class="faint" style="margin:0">A venda, a saída do estoque e a taxa do cartão (se houver) passam para a nova data. Os valores não mudam.</p>`,
      foot: '<button class="btn" data-close>Voltar</button><button class="btn primary" data-ok>Remarcar</button>',
    });
    m.el.querySelector('[data-ok]').addEventListener('click', async e => {
      const v = m.el.querySelector('[data-d]').value;
      if (!v) { toast('Informe a nova data.', 'error'); return; }
      await submitting(e.currentTarget, async () => {
        try {
          await api.post(`/api/sales/${s.id}/reschedule`, { sale_date: v });
          toast(`Venda nº ${s.id} remarcada para ${datetime(v.replace('T', ' '))}.`);
          m.close();
          refresh().catch(toastError);
        } catch (err) { toastError(err); }
      });
    });
  }

  async function togglePaid(s) {
    const paid = !s.paid;
    const yes = await confirmDialog({ title: paid ? 'Marcar como paga' : 'Marcar como a pagar',
      message: paid ? `Confirma que ${esc(s.customer || 'o cliente')} já pagou a venda nº ${s.id}? O comprovante passa a mostrar "pago antecipado".`
        : `A venda nº ${s.id} volta a mostrar "a pagar na entrega" no comprovante.`, confirmLabel: 'Confirmar' });
    if (!yes) return;
    try {
      await api.post(`/api/sales/${s.id}/paid`, { paid });
      toast(paid ? 'Marcada como paga.' : 'Marcada como a pagar na entrega.');
      loadScheduled().catch(toastError);
    } catch (err) { toastError(err); }
  }

  $('#schedList', el).addEventListener('click', e => {
    const b = e.target.closest('[data-act]');
    const row = e.target.closest('[data-sid]');
    if (!row) return;
    const s = ($('#schedList', el)._rows || []).find(x => String(x.id) === row.dataset.sid);
    if (!s) return;
    const act = b ? b.dataset.act : 'open';
    if (act === 'receipt') openReceipt(s.id, ctx);
    else if (act === 'deliver') deliver(s);
    else if (act === 'move') reschedule(s);
    else if (act === 'paid') togglePaid(s);
    else openSale(s.id).catch(toastError);
  });

  // Link do aviso de agendamento (#/vendas?agendada=ID)
  const handleSub = sub => {
    if (/^agendada=\d+$/.test(sub)) {
      openSale(sub.split('=')[1]).catch(toastError);
      ctx.setSub?.('');
    }
  };
  ctx.onSubroute?.(handleSub);

  const pc = periodControl($('#salesPeriod', el), { value: filters.key, onChange: p => { Object.assign(filters, p); loadList().catch(toastError); } });
  Object.assign(filters, pc.get());
  $('#salesQ', el).addEventListener('input', debounce(e => { filters.q = e.target.value.trim(); loadList().catch(toastError); }));
  $('#salesPay', el).addEventListener('change', e => { filters.payment_method = e.target.value; loadList().catch(toastError); });
  $('#salesStatus', el).addEventListener('change', e => { filters.status = e.target.value; loadList().catch(toastError); });
  $('#salesTable', el).addEventListener('click', e => {
    const tr = e.target.closest('tr[data-id]');
    if (tr) openSale(tr.dataset.id).catch(toastError);
  });
  await Promise.all([loadList(), loadScheduled()]);
  handleSub(ctx.sub || '');
}
