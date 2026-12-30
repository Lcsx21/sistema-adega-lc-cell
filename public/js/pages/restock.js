// Lista de reposição: o que precisa comprar, agrupado pelo fornecedor da última compra,
// com a quantidade sugerida pelas vendas recentes. Pode editar e mandar ao fornecedor pelo WhatsApp.
import { api } from '../api.js';
import { icon } from '../icons.js';
import { whatsLink } from '../cell.js';
import { date, esc, int, money, toast, toastError } from '../ui.js';

const KEY = 'gb.restock';

export async function mountRestock(el, ctx) {
  const showCost = ctx.can('costs.view');
  const pref = JSON.parse(localStorage.getItem(KEY) || '{}');
  const opt = { days: pref.days || 30, lookback: pref.lookback || 60 };
  let data = null;
  const qty = new Map(); // quantidades editadas (variant_id -> qtd); 0 tira da lista

  el.innerHTML = `
    <div class="panel-body">
      <p class="muted" style="margin:0 0 12px">Produtos que estão zerados, abaixo do estoque mínimo ou que vão acabar pelo ritmo das vendas.
        A quantidade sugerida cobre as vendas dos próximos dias e ainda deixa o estoque mínimo. Ajuste à vontade antes de enviar.</p>
      <div class="filters">
        <label class="field"><span>Comprar para</span><select data-o="days">${[15, 30, 45, 60, 90].map(d => `<option value="${d}" ${d === opt.days ? 'selected' : ''}>${d} dias de venda</option>`).join('')}</select></label>
        <label class="field"><span>Ritmo de venda dos últimos</span><select data-o="lookback">${[30, 60, 90, 180].map(d => `<option value="${d}" ${d === opt.lookback ? 'selected' : ''}>${d} dias</option>`).join('')}</select></label>
      </div>
    </div>
    <div data-list></div>`;
  el.querySelectorAll('[data-o]').forEach(s => s.addEventListener('change', () => {
    opt[s.dataset.o] = Number(s.value);
    localStorage.setItem(KEY, JSON.stringify(opt));
    load().catch(toastError);
  }));

  const getQty = it => (qty.has(it.id) ? qty.get(it.id) : it.suggest);
  const supplierOf = id => data.suppliers.find(s => s.id === id);
  const groups = () => {
    const map = new Map();
    for (const it of data.items) {
      const k = it.supplier_id || 0;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(it);
    }
    return [...map.entries()].sort((a, b) => (a[0] === 0) - (b[0] === 0) || (supplierOf(a[0])?.name || '').localeCompare(supplierOf(b[0])?.name || ''));
  };
  const reasonTag = it => `<span class="tag ${it.reason === 'zerado' ? 'neg' : it.reason === 'abaixo do mínimo' ? 'amber' : ''}">${it.reason}</span>`;

  function orderText(sid, items) {
    const s = supplierOf(sid);
    const store = ctx.settings?.store_name || 'Adega do LC';
    const lines = items.filter(it => getQty(it) > 0).map(it => `• ${getQty(it)} un. ${it.full_name}`);
    return `Olá${s?.name ? `, ${s.name}` : ''}! Aqui é da ${store}. Gostaria de fazer um pedido:\n\n${lines.join('\n')}\n\nPode me passar o valor e o prazo de entrega? Obrigado!`;
  }

  function render() {
    const box = el.querySelector('[data-list]');
    if (!data.items.length) {
      box.innerHTML = `<div class="panel-body"><div class="empty rs-empty">${icon('check')}<b>Nada para repor agora.</b><span>Nenhum produto está zerado, abaixo do mínimo ou perto de acabar pelo ritmo das vendas dos últimos ${data.lookback} dias.</span></div></div>`;
      return;
    }
    box.innerHTML = groups().map(([sid, items]) => {
      const s = supplierOf(sid);
      const total = items.reduce((a, it) => a + getQty(it) * (it.unit_cost || 0), 0);
      const units = items.reduce((a, it) => a + getQty(it), 0);
      return `<div class="rs-group" data-sid="${sid}">
        <div class="rs-head">
          <div><b>${s ? esc(s.name) : 'Sem fornecedor definido'}</b>
            <span class="faint">${s ? (s.phone ? esc(s.phone) : 'sem telefone no cadastro') : 'produtos sem entrada registrada com fornecedor'} · ${items.length} ${items.length === 1 ? 'produto' : 'produtos'} · <span data-units>${int(units)}</span> un.${showCost ? ` · <span data-total>${money(total)}</span> pelo último custo` : ''}</span></div>
          <div class="row" style="gap:6px">
            <button class="btn sm" data-copy>${icon('copy')}Copiar lista</button>
            ${s?.phone ? `<button class="btn sm primary" data-wa>${icon('chat')}Enviar ao fornecedor</button>` : ''}
          </div>
        </div>
        <div class="table-wrap"><table><thead><tr><th>Produto</th><th class="num">Estoque</th><th class="num hide-sm">Mín.</th><th class="num hide-sm">Vendeu (${data.lookback}d)</th><th class="hide-sm">Dura</th>${showCost ? '<th class="num hide-sm">Último custo</th>' : ''}<th class="num">Pedir</th></tr></thead>
        <tbody>${items.map(it => `<tr data-id="${it.id}">
          <td><div class="cell-title">${esc(it.full_name)}</div><div class="faint mono-sm">${reasonTag(it)}${it.last_purchase ? ` última compra ${date(it.last_purchase)}` : ''}</div></td>
          <td class="num ${it.qty <= 0 ? 'neg' : ''}">${int(it.qty)}</td>
          <td class="num hide-sm">${int(it.min_stock)}</td>
          <td class="num hide-sm">${int(it.sold)}</td>
          <td class="hide-sm">${it.qty <= 0 ? '<span class="neg">acabou</span>' : it.days_left === null ? '<span class="faint">sem vendas</span>' : `${it.days_left} ${it.days_left === 1 ? 'dia' : 'dias'}`}</td>
          ${showCost ? `<td class="num hide-sm">${money(it.unit_cost)}</td>` : ''}
          <td class="num"><input class="rs-qty" type="number" min="0" step="1" value="${getQty(it)}" aria-label="Quantidade a pedir de ${esc(it.full_name)}"></td>
        </tr>`).join('')}</tbody></table></div>
      </div>`;
    }).join('') + `<p class="faint panel-body" style="margin:0;font-size:12.5px">Para mudar o estoque mínimo de um produto, use Posição de estoque → editar. Quantidade 0 deixa o produto fora da mensagem.</p>`;
  }

  el.addEventListener('input', e => {
    const inp = e.target.closest('.rs-qty');
    if (!inp) return;
    const id = Number(inp.closest('tr').dataset.id);
    qty.set(id, Math.max(0, Math.floor(Number(inp.value) || 0)));
    const g = inp.closest('.rs-group');
    const items = data.items.filter(it => (it.supplier_id || 0) === Number(g.dataset.sid));
    g.querySelector('[data-units]').textContent = int(items.reduce((a, it) => a + getQty(it), 0));
    const t = g.querySelector('[data-total]');
    if (t) t.textContent = money(items.reduce((a, it) => a + getQty(it) * (it.unit_cost || 0), 0));
  });
  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-copy],[data-wa]');
    if (!b) return;
    const sid = Number(b.closest('.rs-group').dataset.sid);
    const items = data.items.filter(it => (it.supplier_id || 0) === sid);
    if (!items.some(it => getQty(it) > 0)) { toast('Coloque a quantidade de pelo menos um produto.', 'error'); return; }
    const text = orderText(sid, items);
    if (b.hasAttribute('data-wa')) { window.open(whatsLink(supplierOf(sid).phone, text), '_blank', 'noopener'); return; }
    try { await navigator.clipboard.writeText(text); toast('Lista copiada. É só colar na conversa.'); } catch { toast('Não foi possível copiar.', 'error'); }
  });

  async function load() {
    data = await api.get(`/api/stock/restock?days=${opt.days}&lookback=${opt.lookback}`);
    render();
  }
  await load();
  return { reload: load };
}
