import { api } from '../api.js';
import { icon } from '../icons.js';
import { cardTable, cardTableHtml, itemPrice, modelsDatalist, serviceLines, whatsLink } from '../cell.js';
import { $, esc, money, pct, round2, toNum, toast } from '../ui.js';

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
/** "13 pro", "iphone 13 pro" e "iPhone 13 Pro" são o mesmo aparelho. */
const modelKey = s => { const n = norm(s); return n.startsWith('iphone') ? n : `iphone ${n}`; };

/** Calculadora: custo da peça + mão de obra do serviço = preço do conserto (no Pix e no cartão). */
export default async function cellCalc(el, ctx) {
  const [services, cfg, prices] = await Promise.all([
    api.get('/api/repairs/services'), api.get('/api/repairs/config'), api.get('/api/repairs/prices').catch(() => []),
  ]);
  const canOrder = ctx.can('repairs.edit');
  const svcById = id => services.find(s => String(s.id) === String(id));
  // Só peças de fornecedores em uso e de serviços ativos
  const book = prices.filter(p => !p.archived && p.service_active !== 0 && svcById(p.service_id));
  // Vindo da tabela de preços: já traz o aparelho, o serviço e o custo da peça
  const draft = JSON.parse(sessionStorage.getItem('gb.calcDraft') || 'null');
  sessionStorage.removeItem('gb.calcDraft');
  const blank = () => ({ service_id: services[0]?.id ?? null, description: services[0]?.name || '', part_cost: '', labor: '', warranty_days: services[0]?.warranty_days ?? '' });
  const lines = draft?.items?.length ? draft.items.map(l => ({ ...l, warranty_days: svcById(l.service_id)?.warranty_days ?? '' })) : [blank()];
  let lastText = '';
  let lastDiscount = 0;

  el.innerHTML = `
    <div class="calc-grid">
      <section class="panel">
        <div class="panel-head"><h2>Conserto</h2><span class="sub">escolha o aparelho e a peça</span>
          <button class="btn ghost sm" id="calcClear" style="margin-left:auto">${icon('x')}Limpar</button></div>
        <div class="panel-body grid">
          <label class="field"><span>Aparelho</span><input id="calcModel" list="calcModels" maxlength="80" placeholder="Ex.: iPhone 13 Pro" autocomplete="off"></label>
          ${modelsDatalist('calcModels')}
          <div id="calcParts" class="pc-box" hidden></div>
          <div class="svc-lines" id="calcLines"></div>
          <div><button class="btn ghost sm" id="calcAdd">${icon('plus')}Adicionar outro serviço</button></div>
          <label class="field" style="max-width:220px"><span>Desconto (R$)</span><input type="number" min="0" step="0.01" id="calcDiscount" placeholder="0,00" inputmode="decimal"></label>
          ${ctx.can('repairs.config') ? `<p class="muted mono-sm">Ao digitar o valor da peça, a mão de obra é sugerida pela % e pelo mínimo de cada serviço (em <a href="#/servicos">Serviços e preços</a>). Você pode mudar o valor só para este conserto.</p>` : ''}
        </div>
      </section>
      <section class="panel calc-result" id="calcResult">
        <div class="panel-head"><h2>Quanto cobrar</h2></div>
        <div class="panel-body grid">
          <div id="calcOut" class="grid"></div>
          <div class="calc-send">
            <label class="field"><span>WhatsApp do cliente <small class="muted">(opcional)</small></span>
              <input id="calcPhone" type="tel" inputmode="tel" maxlength="20" placeholder="(21) 90000-0000" autocomplete="off"></label>
            <div class="calc-send-btns">
              <a class="btn" id="calcWa" target="_blank" rel="noopener">${icon('chat')}Enviar orçamento</a>
              <button class="btn ghost" id="calcCopy">${icon('copy')}Copiar</button>
            </div>
            <small class="muted">A mensagem leva só os serviços, o valor e a garantia. Custo da peça e lucro não vão.</small>
          </div>
          ${canOrder ? `<button class="btn primary" id="calcOrder" style="height:42px">${icon('wrench')}Abrir ordem de serviço com estes valores</button>` : ''}
        </div>
      </section>
    </div>
    <button type="button" class="calc-bar" id="calcBar" hidden><span>Dinheiro ou Pix</span><b></b>${icon('chevronDown')}</button>`;

  const modelIn = $('#calcModel', el);
  const editor = serviceLines($('#calcLines', el), { services, lines, onChange: paint, defaultPct: cfg.cell_default_labor_pct });
  $('#calcAdd', el).addEventListener('click', () => editor.add());
  $('#calcDiscount', el).addEventListener('input', paint);
  $('#calcPhone', el).addEventListener('input', paint);
  modelIn.addEventListener('input', () => { paintParts(); paint(); });

  // ---------- Peças do aparelho, tiradas da tabela de preços ----------
  const partsOf = model => book.filter(p => modelKey(p.model) === modelKey(model));
  const inUse = p => lines.some(l => String(l.service_id) === String(p.service_id) && l.quality === p.quality && toNum(l.part_cost) === toNum(p.part_cost));
  function paintParts() {
    const box = $('#calcParts', el);
    const model = modelIn.value.trim();
    if (model.length < 2) { box.hidden = true; return; }
    const rows = partsOf(model);
    box.hidden = false;
    if (!rows.length) {
      box.innerHTML = `<p class="muted mono-sm pc-none">${icon('info')}<span>Esse aparelho não está na <a href="#/servicos?precos">tabela de preços</a>. Digite o custo da peça abaixo.</span></p>`;
      return;
    }
    const groups = new Map();
    for (const p of rows) { if (!groups.has(p.service_id)) groups.set(p.service_id, []); groups.get(p.service_id).push(p); }
    const showCost = rows.some(p => p.part_cost !== undefined);
    box.innerHTML = `<div class="pc-title"><b>Peças do ${esc(rows[0].model)}</b><span class="muted">${showCost ? 'toque para usar no orçamento' : 'valor a cobrar no Pix'}</span></div>
      ${[...groups.values()].map(list => `<div class="pc-group"><span class="pc-svc">${esc(list[0].service)}</span><div class="pc-opts">
        ${list.sort((a, b) => a.price - b.price).map(p => `<button type="button" class="pc-opt ${inUse(p) ? 'on' : ''}" data-pid="${p.id}" ${showCost ? '' : 'disabled'}>
          <span class="pc-q">${esc(p.quality || 'Peça')}</span>
          <b>${money(p.price)}</b>
          ${showCost ? `<small>peça ${money(p.part_cost)}${p.supplier ? ` · ${esc(p.supplier.replace(/\s*\(.*\)$/, ''))}` : ''}</small>` : ''}
        </button>`).join('')}</div></div>`).join('')}`;
  }
  $('#calcParts', el).addEventListener('click', e => {
    const b = e.target.closest('[data-pid]');
    if (!b) return;
    const p = book.find(x => String(x.id) === b.dataset.pid);
    if (!p || p.part_cost === undefined) return;
    const s = svcById(p.service_id);
    const piece = { service_id: p.service_id, description: p.quality ? `${p.service} — ${p.quality}` : p.service, quality: p.quality, part_cost: p.part_cost, labor: '', warranty_days: s?.warranty_days ?? '' };
    modelIn.value = p.model; // nome certo do aparelho ("13" vira "iPhone 13")
    // Mesmo serviço já no orçamento: troca a peça dele; senão usa uma linha vazia ou acrescenta
    const same = lines.findIndex(l => String(l.service_id) === String(p.service_id));
    if (same >= 0) { lines[same] = { ...piece, part_cost: '' }; lines.unshift(...lines.splice(same, 1)); }
    editor.fill(piece);
    paintParts();
  });

  // ---------- Mensagem para o cliente (sem custo, fornecedor nem lucro) ----------
  function message(total, discount) {
    const model = modelIn.value.trim();
    const filled = lines.filter(l => itemPrice(l) > 0);
    const card = cardTable(total, cfg);
    const debit = card.find(r => r.label === 'Débito');
    const credit = card.filter(r => r.label !== 'Débito');
    const maxCredit = credit[credit.length - 1];
    const wd = [...new Set(filled.map(l => toNum(l.warranty_days)).filter(Boolean))];
    const out = [`*Orçamento ${cfg.cell_name || 'LC Cell'}*`];
    if (model) out.push(`Aparelho: ${model}`);
    out.push('');
    filled.forEach(l => out.push(`${l.description || 'Serviço'}: ${money(itemPrice(l))}`));
    if (discount) out.push(`Desconto: -${money(discount)}`);
    out.push('', `*Total no Pix ou dinheiro: ${money(total)}*`);
    if (debit) out.push(`No débito: ${money(debit.value)}`);
    if (credit.length === 1) out.push(`No crédito: ${money(credit[0].value)}`);
    if (credit.length > 1) out.push(`No crédito: em até ${maxCredit.n}x de ${money(maxCredit.value / maxCredit.n)}`);
    if (wd.length === 1) out.push(`Garantia: ${wd[0]} dias`);
    else if (wd.length > 1) filled.forEach(l => { if (toNum(l.warranty_days)) out.push(`Garantia de ${l.description}: ${toNum(l.warranty_days)} dias`); });
    if (cfg.cell_address) out.push('', `Endereço: ${cfg.cell_address}`);
    if (cfg.cell_hours) out.push(`Horário: ${cfg.cell_hours}`);
    return out.join('\n');
  }

  function paint() {
    const parts = editor.parts();
    const labor = editor.labor();
    const discount = Math.min(round2(toNum($('#calcDiscount', el).value)), editor.total());
    const total = round2(editor.total() - discount);
    const profit = round2(total - parts);
    const missing = lines.some(l => !toNum(l.part_cost) && !toNum(l.labor));
    const wd = [...new Set(lines.filter(l => itemPrice(l) > 0).map(l => toNum(l.warranty_days)).filter(Boolean))];
    const fees = cardTableHtml(total, cfg, {
      empty: total ? `<p class="muted mono-sm">${ctx.can('repairs.config') ? 'Cadastre as taxas da sua maquininha em <a href="#/configuracoes">Configurações</a> (com o LC Cell escolhido) para ver aqui o valor no cartão e nas parcelas.' : 'As taxas do cartão ainda não foram cadastradas.'}</p>` : '',
    });
    $('#calcOut', el).innerHTML = `
        <div class="calc-hero">
          <span>Dinheiro ou Pix</span>
          <b>${money(total)}</b>
          ${missing ? '<small class="amber">Escolha a peça acima ou informe o custo da peça e a mão de obra.</small>' : ''}
        </div>
        <div class="summary">
          ${lines.map(l => `<div><span class="muted">${esc(l.description || 'Serviço')}</span><span>${money(itemPrice(l))}</span></div>`).join('')}
          <div><span class="muted">Peças</span><span>${money(parts)}</span></div>
          <div><span class="muted">Mão de obra</span><span>${money(labor)}</span></div>
          ${discount ? `<div><span class="muted">Desconto</span><span>-${money(discount)}</span></div>` : ''}
          <div><span>Seu lucro (mão de obra${discount ? ' − desconto' : ''})</span><span class="${profit < 0 ? 'neg' : 'pos'}">${money(profit)}</span></div>
          ${total > 0 ? `<div><span class="muted">Margem sobre o preço</span><span>${pct((profit / total) * 100)}</span></div>` : ''}
          ${wd.length ? `<div><span class="muted">Garantia</span><span>${wd.map(d => `${d} dias`).join(' / ')}</span></div>` : ''}
        </div>
        ${fees}`;
    lastText = message(total, discount);
    lastDiscount = discount;
    const ok = total > 0;
    const wa = $('#calcWa', el);
    wa.href = whatsLink($('#calcPhone', el).value, lastText);
    wa.classList.toggle('disabled', !ok);
    wa.setAttribute('aria-disabled', String(!ok));
    $('#calcCopy', el).disabled = !ok;
    const order = $('#calcOrder', el);
    if (order) order.disabled = !ok;
    $('#calcBar b', el).textContent = money(total);
    paintParts();
  }
  $('#calcWa', el).addEventListener('click', e => { if (e.currentTarget.classList.contains('disabled')) e.preventDefault(); });
  $('#calcCopy', el).addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(lastText); toast('Orçamento copiado. Cole na conversa do cliente.'); }
    catch { toast('Não foi possível copiar neste navegador. Use "Enviar orçamento".', 'error'); }
  });
  $('#calcOrder', el)?.addEventListener('click', () => {
    sessionStorage.setItem('gb.osDraft', JSON.stringify({ device_model: modelIn.value, discount: lastDiscount || '', items: lines }));
    ctx.navigate('ordens?nova');
  });
  $('#calcClear', el).addEventListener('click', () => {
    modelIn.value = '';
    $('#calcDiscount', el).value = '';
    $('#calcPhone', el).value = '';
    editor.reset(blank());
    modelIn.focus();
  });

  // Celular: barra com o total enquanto o resultado está fora da tela; o toque leva até ele
  const bar = $('#calcBar', el);
  bar.addEventListener('click', () => $('#calcResult', el).scrollIntoView({ behavior: 'smooth', block: 'start' }));
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(([en]) => {
      if (!el.contains(bar)) return io.disconnect();
      bar.hidden = en.isIntersecting;
    });
    io.observe($('#calcResult', el));
  }

  if (draft?.device_model) modelIn.value = draft.device_model;
  paint();
  if (!draft) setTimeout(() => modelIn.focus(), 50);
}
