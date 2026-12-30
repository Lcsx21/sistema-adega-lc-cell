import { api } from '../api.js';
import { icon } from '../icons.js';
import { $, confirmDialog, debounce, emptyRow, esc, int, money, openModal, submitting, toast, toastError } from '../ui.js';

/** URL da foto do produto (a mesma usada no catálogo online). */
export const photoUrl = (productId, v) => `/api/loja/foto/${productId}?v=${encodeURIComponent(v)}`;

/** Reduz a foto no navegador (lado maior até 900 px) e devolve um data URL leve. */
export async function resizePhoto(file, max = 900) {
  if (!/^image\//.test(file.type)) throw new Error('Escolha uma imagem (JPG, PNG ou WebP).');
  // data URL (a política de segurança do sistema só aceita imagens do próprio site ou data:)
  const url = await new Promise((ok, fail) => {
    const fr = new FileReader();
    fr.onload = () => ok(fr.result);
    fr.onerror = () => fail(new Error('Não foi possível ler a imagem.'));
    fr.readAsDataURL(file);
  });
  {
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { throw new Error('Não foi possível abrir essa imagem. Tente uma foto JPG ou PNG.'); }
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, c.width, c.height);
    let data = c.toDataURL('image/webp', 0.86); // WebP mantém o fundo transparente
    if (!data.startsWith('data:image/webp') || data.length > 900e3) {
      g.globalCompositeOperation = 'destination-over';
      g.fillStyle = '#fff';
      g.fillRect(0, 0, c.width, c.height);
      data = c.toDataURL('image/jpeg', 0.85);
    }
    return data;
  }
}

/** Abre o seletor de arquivo (no celular, oferece a câmera) e envia a foto do produto. */
export function pickProductPhoto(productId) {
  return new Promise(resolve => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      try {
        const data = await resizePhoto(file);
        const r = await api.put(`/api/products/${productId}/photo`, { data });
        toast('Foto salva. Ela já aparece no catálogo online.');
        resolve(r.photo_v);
      } catch (e) { toastError(e); resolve(null); }
    });
    input.click();
  });
}

export default async function products(el, ctx) {
  const canEdit = ctx.can('products.edit');
  const f = { q: '', category_id: '', status: '1' };
  let tab = 'products';
  let categories = [];
  let brands = [];
  let sizes = [];
  let list = [];

  el.innerHTML = `
    <section class="panel">
      <div class="tabs"><button class="on" data-tab="products">Produtos</button><button data-tab="categories">Categorias</button>
        <button data-tab="brands">Marcas</button><button data-tab="sizes">Volumes</button></div>
      <div data-pane="products">
        <div class="panel-body"><div class="filters">
          <label class="field search"><span>Pesquisar</span><input id="prQ" placeholder="Marca, produto ou categoria"></label>
          <label class="field"><span>Categoria</span><select id="prCat"></select></label>
          <label class="field"><span>Situação</span><select id="prStatus"><option value="1">Ativos</option><option value="">Todos</option></select></label>
        </div></div>
        <div class="panel-body flush table-wrap" id="prTable"></div>
      </div>
      <div data-pane="categories" hidden><div class="panel-body flush table-wrap" id="catTable"></div></div>
      <div data-pane="brands" hidden><div class="panel-body flush table-wrap" id="brandTable"></div></div>
      <div data-pane="sizes" hidden><div class="panel-body flush table-wrap" id="sizeTable"></div></div>
    </section>`;

  function setActions() {
    if (!canEdit) return;
    const label = { products: 'Novo produto', categories: 'Nova categoria', brands: 'Nova marca', sizes: 'Novo volume' }[tab];
    ctx.setActions(`<button class="btn primary" data-new>${icon('plus')}${label}</button>`).querySelector('[data-new]').addEventListener('click', () => {
      if (tab === 'products') productForm(null).catch(toastError);
      else if (tab === 'sizes') sizeForm().catch(toastError);
      else nameForm(tab, null).catch(toastError);
    });
  }

  async function loadMeta() {
    [categories, brands, sizes] = await Promise.all([api.get('/api/categories'), api.get('/api/brands'), api.get('/api/sizes')]);
    $('#prCat', el).innerHTML = '<option value="">Todas</option>' + categories.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
    $('#prCat', el).value = f.category_id;
  }

  async function loadProducts() {
    list = await api.get('/api/products', { q: f.q, category_id: f.category_id, active: f.status });
    let lastCat = null;
    $('#prTable', el).innerHTML = `<table>
      <thead><tr><th class="pr-ph-h"><span class="sr-only">Foto</span></th><th>Marca / produto</th><th>Volumes disponíveis e estoque</th><th class="num">Garrafas</th><th></th></tr></thead>
      <tbody>${list.length ? list.map(p => {
        const head = p.category !== lastCat ? `<tr><td colspan="5" style="background:var(--bg)" class="amber mono-sm">${esc(p.category.toUpperCase())}</td></tr>` : '';
        lastCat = p.category;
        const vs = p.variants.filter(v => v.active);
        return `${head}<tr data-id="${p.id}" class="${p.active ? '' : 'canceled'}">
          <td class="pr-ph-c">${canEdit ? `<button class="pr-ph ${p.photo_v ? 'has' : ''}" data-act="photo" title="${p.photo_v ? 'Trocar foto' : 'Enviar foto'}" aria-label="${p.photo_v ? 'Trocar foto' : 'Enviar foto'} de ${esc(p.brand)} ${esc(p.name)}">` : '<span class="pr-ph">'}${p.photo_v ? `<img src="${photoUrl(p.id, p.photo_v)}" alt="" loading="lazy">` : icon('camera')}${canEdit ? '</button>' : '</span>'}</td>
          <td><div class="cell-title">${esc(p.brand)} · ${esc(p.name)}</div>${p.notes ? `<div class="cell-sub">${esc(p.notes)}</div>` : ''}</td>
          <td><div class="row" style="gap:6px">${vs.map(v => `<span class="tag ${v.low ? 'neg' : v.qty > 0 ? 'amber' : ''}" title="${v.sale_price ? 'Preço ' + money(v.sale_price) : 'Sem preço de venda'}">${esc(v.size)} · ${int(v.qty)}</span>`).join('') || '<span class="faint">nenhum volume ativo</span>'}</div></td>
          <td class="num">${int(vs.reduce((s, v) => s + v.qty, 0))}</td>
          <td class="num nowrap keep">${canEdit ? `
            <button class="btn ghost sm icon" data-act="edit" title="Editar" aria-label="Editar">${icon('edit')}</button>
            <button class="btn ghost sm icon" data-act="delete" title="Excluir" aria-label="Excluir">${icon('trash')}</button>` : ''}</td></tr>`;
      }).join('') : emptyRow(5, 'Nenhum produto encontrado.')}</tbody></table>`;
  }

  function nameTable(rows, kind) {
    return `<table><thead><tr><th>Nome</th><th class="num">Produtos</th><th></th></tr></thead>
      <tbody>${rows.length ? rows.map(r => `<tr data-id="${r.id}" data-kind="${kind}"><td class="cell-title">${esc(r.name)}</td><td class="num">${int(r.products)}</td>
        <td class="num nowrap">${canEdit ? `<button class="btn ghost sm icon" data-act="rename" aria-label="Renomear" title="Renomear">${icon('edit')}</button>
        <button class="btn ghost sm icon" data-act="remove" aria-label="Excluir" title="Excluir">${icon('trash')}</button>` : ''}</td></tr>`).join('') : emptyRow(3, 'Nenhum registro.')}</tbody></table>`;
  }

  async function loadTab() {
    if (tab === 'products') return loadProducts();
    await loadMeta();
    if (tab === 'categories') $('#catTable', el).innerHTML = nameTable(categories, 'categories');
    if (tab === 'brands') $('#brandTable', el).innerHTML = nameTable(brands, 'brands');
    if (tab === 'sizes') $('#sizeTable', el).innerHTML = `<table><thead><tr><th>Volume</th><th class="num">ml</th></tr></thead>
      <tbody>${sizes.map(s => `<tr><td class="cell-title">${esc(s.label)}</td><td class="num">${int(s.ml)}</td></tr>`).join('')}</tbody></table>`;
  }

  async function nameForm(kind, row) {
    const what = kind === 'categories' ? 'categoria' : 'marca';
    const m = openModal({
      title: row ? `Renomear ${what}` : `Nova ${what}`,
      body: `<label class="field"><span>Nome <b>*</b></span><input data-n maxlength="60" value="${esc(row?.name || '')}"></label><div class="form-error" data-err></div>`,
      foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>',
    });
    m.el.querySelector('[data-ok]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      try {
        const body = { name: m.el.querySelector('[data-n]').value };
        if (row) await api.put(`/api/${kind}/${row.id}`, body); else await api.post(`/api/${kind}`, body);
        m.close();
        toast('Salvo.');
        loadTab().catch(toastError);
      } catch (ex) { m.el.querySelector('[data-err]').textContent = ex.message; }
    }));
  }

  async function sizeForm() {
    const m = openModal({
      title: 'Novo volume',
      body: `<div class="grid g2"><label class="field"><span>Volume em ml <b>*</b></span><input type="number" min="1" step="1" data-ml></label>
        <label class="field"><span>Rótulo</span><input data-l maxlength="20" placeholder="Ex.: 1 litro"><small>Em branco, é gerado automaticamente.</small></label></div>
        <div class="form-error" data-err></div>`,
      foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>',
    });
    m.el.querySelector('[data-ok]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      try {
        await api.post('/api/sizes', { ml: m.el.querySelector('[data-ml]').value, label: m.el.querySelector('[data-l]').value });
        m.close();
        toast('Volume cadastrado.');
        loadTab().catch(toastError);
      } catch (ex) { m.el.querySelector('[data-err]').textContent = ex.message; }
    }));
  }

  async function productForm(id) {
    await loadMeta();
    const p = id ? await api.get(`/api/products/${id}`) : null;
    // Estado dos volumes selecionados: size_id -> { sale_price, min_stock, sku, qty, locked }
    const sel = new Map();
    const defMin = ctx.settings.default_min_stock;
    for (const v of p?.variants.filter(x => x.active) || []) {
      sel.set(v.size_id, { sale_price: v.sale_price || '', min_stock: v.min_stock, sku: v.sku || '', qty: v.qty });
    }
    const m = openModal({
      title: p ? `Editar · ${p.brand} ${p.name}` : 'Novo produto',
      size: 'wide',
      body: `
        ${p ? `<div class="pr-photo-row">
          <div class="pr-photo" data-photo>${p.photo_v ? `<img src="${photoUrl(p.id, p.photo_v)}" alt="Foto do produto">` : icon('camera')}</div>
          <div class="grid" style="gap:6px;align-content:center">
            <b>Foto do produto</b>
            <span class="faint" style="font-size:12.5px">Aparece no catálogo online para os clientes. Uma foto da garrafa com fundo limpo fica melhor. No celular, dá para tirar na hora.</span>
            <div class="row" style="gap:6px"><button type="button" class="btn sm" data-ph-up>${icon('camera')}${p.photo_v ? 'Trocar foto' : 'Enviar foto'}</button>${p.photo_v ? `<button type="button" class="btn sm ghost" data-ph-rm>${icon('trash')}Remover</button>` : ''}</div>
          </div>
        </div>` : '<p class="faint" style="margin:0">Depois de salvar o produto, você pode enviar a foto dele (botão de câmera na lista).</p>'}
        <div class="grid g3">
          <label class="field"><span>Categoria <b>*</b></span><select data-cat>${categories.map(c => `<option value="${c.id}" ${p?.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
          <label class="field"><span>Marca <b>*</b></span><input data-brand list="brandList" maxlength="60" value="${esc(p?.brand || '')}" placeholder="Escolha ou digite uma nova">
            <datalist id="brandList">${brands.map(b => `<option value="${esc(b.name)}">`).join('')}</datalist></label>
          <label class="field"><span>Produto / versão <b>*</b></span><input data-name maxlength="100" value="${esc(p?.name || '')}" placeholder="Ex.: Black Label"></label>
        </div>
        <div class="field"><span>Volumes disponíveis <b>*</b> — selecione apenas as apresentações que este produto realmente tem</span>
          <div class="size-chips" data-chips>${sizes.map(s => `<button type="button" class="size-chip ${sel.has(s.id) ? 'on' : ''}" data-size="${s.id}">${esc(s.label)}</button>`).join('')}</div></div>
        <div data-vtable></div>
        <label class="field"><span>Observações</span><textarea data-notes maxlength="1000">${esc(p?.notes || '')}</textarea></label>
        ${p ? `<label class="check"><input type="checkbox" data-active ${p.active ? 'checked' : ''}> Produto ativo (aparece nas telas de venda e estoque)</label>` : ''}
        <div class="form-error" data-err></div>`,
      foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar produto</button>',
    });
    const q = s => m.el.querySelector(s);
    q('[data-ph-up]')?.addEventListener('click', async () => {
      const v = await pickProductPhoto(p.id);
      if (v) { q('[data-photo]').innerHTML = `<img src="${photoUrl(p.id, v)}" alt="Foto do produto">`; loadProducts().catch(toastError); }
    });
    q('[data-ph-rm]')?.addEventListener('click', async () => {
      try { await api.del(`/api/products/${p.id}/photo`); q('[data-photo]').innerHTML = icon('camera'); q('[data-ph-rm]').remove(); toast('Foto removida.'); loadProducts().catch(toastError); } catch (ex) { toastError(ex); }
    });
    const renderV = () => {
      const chosen = sizes.filter(s => sel.has(s.id));
      q('[data-vtable]').innerHTML = chosen.length ? `<table>
        <thead><tr><th>Volume</th><th class="num">Preço de venda (R$)</th><th class="num">Estoque mínimo</th><th>Código / SKU</th><th class="num">Estoque</th></tr></thead>
        <tbody>${chosen.map(s => { const v = sel.get(s.id); return `<tr data-size="${s.id}"><td>${esc(s.label)}</td>
          <td><input type="number" min="0" step="0.01" data-f="sale_price" value="${esc(v.sale_price)}"></td>
          <td><input type="number" min="0" step="1" data-f="min_stock" value="${esc(v.min_stock)}"></td>
          <td><input data-f="sku" maxlength="40" value="${esc(v.sku)}" placeholder="automático" title="Em branco, o código é gerado automaticamente"></td>
          <td class="num">${int(v.qty || 0)}</td></tr>`; }).join('')}</tbody></table>` : '<div class="callout">Nenhum volume selecionado.</div>';
    };
    q('[data-chips]').addEventListener('click', e => {
      const b = e.target.closest('[data-size]');
      if (!b) return;
      const sid = Number(b.dataset.size);
      if (sel.has(sid)) {
        if (sel.get(sid).qty) { toast('Este volume tem estoque. Zere o estoque com um ajuste antes de removê-lo.', 'error'); return; }
        sel.delete(sid);
      } else sel.set(sid, { sale_price: '', min_stock: defMin, sku: '', qty: 0 });
      b.classList.toggle('on', sel.has(sid));
      renderV();
    });
    q('[data-vtable]').addEventListener('input', e => {
      const tr = e.target.closest('tr[data-size]');
      if (tr && e.target.dataset.f) sel.get(Number(tr.dataset.size))[e.target.dataset.f] = e.target.value;
    });
    renderV();
    q('[data-ok]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      const brandName = q('[data-brand]').value.trim();
      const brand = brands.find(b => b.name.toLowerCase() === brandName.toLowerCase());
      const body = {
        category_id: q('[data-cat]').value,
        brand_id: brand?.id,
        brand_name: brand ? undefined : brandName,
        name: q('[data-name]').value,
        notes: q('[data-notes]').value,
        variants: [...sel.entries()].map(([size_id, v]) => ({ size_id, sale_price: v.sale_price, min_stock: v.min_stock, sku: v.sku })),
      };
      if (p) body.active = q('[data-active]').checked;
      try {
        if (p) await api.put(`/api/products/${p.id}`, body); else await api.post('/api/products', body);
        m.close();
        toast(p ? 'Produto atualizado.' : 'Produto cadastrado.');
        await loadMeta();
        loadProducts().catch(toastError);
      } catch (ex) { q('[data-err]').textContent = ex.message; }
    }));
  }

  el.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const tr = b.closest('tr');
    const id = Number(tr.dataset.id);
    try {
      if (b.dataset.act === 'edit') await productForm(id);
      if (b.dataset.act === 'photo') { if (await pickProductPhoto(id)) await loadProducts(); return; }
      if (b.dataset.act === 'delete') {
        const p = list.find(x => x.id === id);
        const ok = await confirmDialog({ title: 'Excluir produto', message: `Excluir <b>${esc(p.brand)} ${esc(p.name)}</b> e todos os seus volumes? Produtos com movimentação não podem ser excluídos — nesse caso, desative-o na edição.`, confirmLabel: 'Excluir', danger: true });
        if (!ok) return;
        await api.del(`/api/products/${id}`);
        toast('Produto excluído.');
        loadProducts();
      }
      const kind = tr.dataset.kind;
      const rows = kind === 'categories' ? categories : brands;
      const row = rows?.find(r => r.id === id);
      if (b.dataset.act === 'rename') await nameForm(kind, row);
      if (b.dataset.act === 'remove') {
        const ok = await confirmDialog({ title: 'Excluir', message: `Excluir <b>${esc(row.name)}</b>?`, confirmLabel: 'Excluir', danger: true });
        if (!ok) return;
        await api.del(`/api/${kind}/${id}`);
        toast('Excluído.');
        loadTab();
      }
    } catch (ex) { toastError(ex); }
  });

  el.querySelector('.tabs').addEventListener('click', e => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    tab = b.dataset.tab;
    el.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
    el.querySelectorAll('[data-pane]').forEach(p => { p.hidden = p.dataset.pane !== tab; });
    setActions();
    loadTab().catch(toastError);
  });
  $('#prQ', el).addEventListener('input', debounce(e => { f.q = e.target.value.trim(); loadProducts().catch(toastError); }));
  $('#prCat', el).addEventListener('change', e => { f.category_id = e.target.value; loadProducts().catch(toastError); });
  $('#prStatus', el).addEventListener('change', e => { f.status = e.target.value; loadProducts().catch(toastError); });
  setActions();
  await loadMeta();
  await loadProducts();
}
