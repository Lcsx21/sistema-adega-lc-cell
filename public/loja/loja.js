// Catálogo online: o cliente vê o que tem, monta o pedido e envia pelo WhatsApp da loja.
const app = document.getElementById('app');
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = v => brl.format(Number(v) || 0);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const $ = (s, el = document) => el.querySelector(s);

let data = null;
let filter = { q: '', cat: '' };
const CART_KEY = 'loja.cart';
let cart = {};
try { cart = JSON.parse(localStorage.getItem(CART_KEY) || '{}') || {}; } catch { cart = {}; }
let form = { name: '', how: '', address: '', pay: '', notes: '' };
try { form = { ...form, ...(JSON.parse(localStorage.getItem('loja.form') || '{}') || {}) }; } catch { /* vazio */ }

// ---------- Garrafas desenhadas por categoria (não há fotos cadastradas) ----------
const TINT = {
  'uisques': ['#C98A2E', 'square'], 'whisky': ['#C98A2E', 'square'], 'gins': ['#7FC4B8', 'tall'], 'vodkas': ['#BFD9EE', 'slim'],
  'runs': ['#9A5527', 'square'], 'runs ': ['#9A5527', 'square'], 'rum': ['#9A5527', 'square'], 'tequilas': ['#E3C46B', 'tall'],
  'conhaques': ['#8A4320', 'round'], 'licores': ['#A8324F', 'round'], 'cachacas': ['#E6D49A', 'slim'],
  'espumantes': ['#D9C25E', 'wine'], 'vinhos': ['#7A2234', 'wine'], 'energeticos': ['#3E78E0', 'can'], 'cervejas': ['#E2A72A', 'can'],
  'bebidas prontas': ['#E2604C', 'can'],
};
const tintOf = cat => TINT[norm(cat)] || ['#C9A45C', 'square'];
function bottle(cat) {
  const [c, shape] = tintOf(cat);
  const glass = 'rgba(255,255,255,.16)';
  const shapes = {
    square: `<path d="M27 6h10v9c0 2 6 3 6 9v32a3 3 0 0 1-3 3H24a3 3 0 0 1-3-3V24c0-6 6-7 6-9z" fill="${c}"/><rect x="26" y="2" width="12" height="6" rx="1.5" fill="#1b1610"/><rect x="24" y="31" width="16" height="13" rx="1.5" fill="#f4ead2"/><rect x="24" y="31" width="16" height="3" fill="${c}" opacity=".55"/>`,
    tall: `<path d="M28 4h8v12c0 2 5 4 5 9v31a3 3 0 0 1-3 3H26a3 3 0 0 1-3-3V25c0-5 5-7 5-9z" fill="${c}"/><rect x="27" y="1" width="10" height="5" rx="1.5" fill="#1b1610"/><rect x="25" y="32" width="14" height="14" rx="7" fill="#f4ead2"/>`,
    slim: `<path d="M29 4h6v14c0 2 4 3 4 7v31a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3V25c0-4 4-5 4-7z" fill="${c}"/><rect x="28" y="1" width="8" height="5" rx="1.5" fill="#1b1610"/><rect x="26" y="33" width="12" height="12" rx="1.5" fill="#f4ead2"/>`,
    round: `<path d="M28 5h8v10c8 3 11 9 11 19 0 14-6 25-15 25S17 48 17 34c0-10 3-16 11-19z" fill="${c}"/><rect x="27" y="1" width="10" height="6" rx="2" fill="#1b1610"/><ellipse cx="32" cy="38" rx="9" ry="7" fill="#f4ead2"/>`,
    wine: `<path d="M29 3h6v17c0 3 6 5 6 12v24a3 3 0 0 1-3 3H26a3 3 0 0 1-3-3V32c0-7 6-9 6-12z" fill="${c}"/><rect x="28.5" y="1" width="7" height="8" rx="1.5" fill="#1b1610"/><rect x="25" y="36" width="14" height="12" rx="1.5" fill="#f4ead2"/>`,
    can: `<rect x="21" y="10" width="22" height="46" rx="5" fill="${c}"/><rect x="23" y="7" width="18" height="5" rx="2" fill="#c9c9c9"/><rect x="21" y="26" width="22" height="14" fill="#f4ead2" opacity=".9"/>`,
  };
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><ellipse cx="32" cy="60" rx="14" ry="2.5" fill="rgba(0,0,0,.35)"/>${shapes[shape] || shapes.square}<path d="M24 22c0-3 2-5 4-6v36h-2a2 2 0 0 1-2-2z" fill="${glass}"/></svg>`;
}

// ---------- Ícones ----------
const I = {
  search: '<path d="M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4"/>',
  bag: '<path d="M5 8h14l-1.2 11.2A2 2 0 0 1 15.8 21H8.2a2 2 0 0 1-2-1.8z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  share: '<path d="M12 3v12M7.5 7.5 12 3l4.5 4.5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/>',
  wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/><path d="M9.2 8.6c.3-.6.7-.6 1-.6h.5c.2 0 .4.1.5.4l.7 1.6c.1.3 0 .5-.1.7l-.5.6c.6 1.2 1.6 2.2 2.8 2.8l.6-.5c.2-.2.5-.2.7-.1l1.6.7c.3.1.4.3.4.5v.5c0 .3 0 .7-.6 1-.7.4-1.9.6-3.6-.3a10 10 0 0 1-3.9-3.9c-.8-1.7-.6-2.9-.1-3.4z"/>',
  ig: '<rect x="4" y="4" width="16" height="16" rx="5"/><circle cx="12" cy="12" r="3.6"/><circle cx="16.8" cy="7.2" r=".9" fill="currentColor"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
};
const icon = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n]}</svg>`;

// ---------- Carrinho ----------
const itemById = id => data.items.find(i => String(i.id) === String(id));
const cartLines = () => Object.entries(cart).map(([id, q]) => ({ it: itemById(id), q })).filter(l => l.it && l.q > 0);
const cartCount = () => cartLines().reduce((s, l) => s + l.q, 0);
const cartTotal = () => cartLines().reduce((s, l) => s + l.q * l.it.price, 0);
function setQty(id, q) {
  const it = itemById(id);
  if (!it) return;
  const max = it.max ?? 99;
  q = Math.max(0, Math.min(q, max));
  if (q) cart[id] = q; else delete cart[id];
  localStorage.setItem(CART_KEY, JSON.stringify(cart));
  if (it.max && q === it.max) toast(`Esse é todo o estoque de ${it.product}.`);
}
const saveForm = () => localStorage.setItem('loja.form', JSON.stringify(form));

let toastT;
function toast(msg) {
  let t = $('.toast');
  if (!t) { t = document.createElement('div'); t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('on'), 2600);
}

// ---------- Tela ----------
function logo(st) {
  const b = st.brand || {};
  if (b.logoStyle === 'imagem' && b.logoV) return `<img class="logo" src="/api/brand/logo?v=${esc(b.logoV)}" alt="${esc(st.name)}">`;
  const ini = (b.logoInitials || st.name.split(/\s+/).filter(w => w.length > 2).map(w => w[0]).join('').slice(0, 3) || st.name[0] || '').toUpperCase();
  return `<div class="logo logo-ini">${esc(ini)}</div>`;
}

function shell() {
  const st = data.store;
  document.title = `${st.name} · Catálogo`;
  if (st.brand?.logoStyle === 'imagem' && st.brand.logoV) $('#fav').href = `/api/brand/logo?v=${encodeURIComponent(st.brand.logoV)}`;
  if (!data.enabled) {
    app.className = '';
    app.innerHTML = `<main class="closed">${logo(st)}<h1>${esc(st.name)}</h1><p>O catálogo está fora do ar no momento. Volte mais tarde.</p></main>`;
    return;
  }
  const cats = [...new Set(data.items.map(i => i.category))];
  app.className = '';
  app.innerHTML = `
    <header class="hero">
      <div class="hero-in">
        ${logo(st)}
        <div class="hero-txt">
          <h1>${esc(st.name)}</h1>
          ${st.tagline ? `<p class="tag">${esc(st.tagline)}</p>` : ''}
        </div>
        <button class="icon-btn" id="share" aria-label="Compartilhar catálogo">${icon('share')}</button>
      </div>
      ${data.message ? `<p class="msg">${esc(data.message)}</p>` : ''}
      <div class="hero-links">
        ${data.whatsapp ? `<a href="https://wa.me/${esc(data.whatsapp)}" target="_blank" rel="noopener">${icon('wa')}WhatsApp</a>` : ''}
        ${st.instagram ? `<a href="https://instagram.com/${esc(st.instagram)}" target="_blank" rel="noopener">${icon('ig')}@${esc(st.instagram)}</a>` : ''}
        ${st.address ? `<span>${icon('pin')}${esc(st.address)}</span>` : ''}
      </div>
    </header>
    <div class="bar">
      <label class="search">${icon('search')}<input id="q" type="search" placeholder="Buscar bebida, marca ou tamanho" value="${esc(filter.q)}" autocomplete="off"></label>
      ${cats.length > 1 ? `<nav class="chips" id="chips"><button data-cat="" class="${filter.cat ? '' : 'on'}">Tudo</button>${cats.map(c => `<button data-cat="${esc(c)}" class="${filter.cat === c ? 'on' : ''}">${esc(c)}</button>`).join('')}</nav>` : ''}
    </div>
    <main id="list"></main>
    <footer class="foot">
      <p><b>Venda proibida para menores de 18 anos.</b> Aprecie com moderação.</p>
      <p>Preços e disponibilidade confirmados pelo WhatsApp no momento do pedido.</p>
    </footer>
    <button class="cartbar" id="cartbar" hidden></button>
    <div class="sheet-wrap" id="sheet" hidden></div>`;
  renderList();
  renderCartBar();
  $('#q').addEventListener('input', e => { filter.q = e.target.value; renderList(); });
  $('#chips')?.addEventListener('click', e => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    filter.cat = b.dataset.cat;
    $('#chips').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
    renderList();
  });
  $('#list').addEventListener('click', e => {
    const b = e.target.closest('[data-add],[data-dec]');
    if (!b) return;
    const id = b.dataset.add || b.dataset.dec;
    setQty(id, (cart[id] || 0) + (b.dataset.add ? 1 : -1));
    renderCard(id);
    renderCartBar();
  });
  $('#cartbar').addEventListener('click', openSheet);
  $('#share').addEventListener('click', share);
}

function cardHtml(it) {
  const q = cart[it.id] || 0;
  const badge = !it.available ? '<span class="badge ask">Sob consulta</span>' : it.low ? '<span class="badge low">Últimas unidades</span>' : '';
  return `<article class="card ${q ? 'in' : ''} ${it.available ? '' : 'off'}" data-id="${it.id}" style="--tint:${tintOf(it.category)[0]}">
    <div class="art ${it.photo_v ? 'ph' : ''}">${it.photo_v ? `<img src="/api/loja/foto/${it.product_id}?v=${encodeURIComponent(it.photo_v)}" alt="${esc(it.brand)} ${esc(it.product)}" loading="lazy">` : bottle(it.category)}${badge}</div>
    <div class="info">
      <span class="brand">${esc(it.brand)}</span>
      <h3>${esc(it.product)}</h3>
      <span class="size">${esc(it.size)}${it.qty ? ` · ${it.qty} em estoque` : ''}</span>
    </div>
    <div class="buy">
      <b class="price">${money(it.price)}</b>
      ${q ? `<div class="stepper"><button data-dec="${it.id}" aria-label="Tirar um">${icon('minus')}</button><span>${q}</span><button data-add="${it.id}" aria-label="Pôr mais um">${icon('plus')}</button></div>`
        : `<button class="add" data-add="${it.id}">${icon('plus')}${it.available ? 'Adicionar' : 'Perguntar'}</button>`}
    </div>
  </article>`;
}
function renderCard(id) {
  const old = document.querySelector(`.card[data-id="${CSS.escape(String(id))}"]`);
  const it = itemById(id);
  if (old && it) old.outerHTML = cardHtml(it);
}

function renderList() {
  const box = $('#list');
  if (!data.items.length) {
    box.innerHTML = `<div class="empty">${icon('bag', 'big')}<h2>Estamos atualizando o catálogo</h2><p>Fale com a gente pelo WhatsApp para saber o que tem hoje.</p>${data.whatsapp ? `<a class="btn-wa" href="https://wa.me/${esc(data.whatsapp)}?text=${encodeURIComponent(`Olá, ${data.store.name}! O que vocês têm disponível hoje?`)}" target="_blank" rel="noopener">${icon('wa')}Chamar no WhatsApp</a>` : ''}</div>`;
    return;
  }
  const terms = norm(filter.q).split(/\s+/).filter(Boolean);
  const list = data.items.filter(it => (!filter.cat || it.category === filter.cat)
    && terms.every(t => norm(`${it.brand} ${it.product} ${it.size} ${it.category}`).includes(t)));
  if (!list.length) { box.innerHTML = `<div class="empty"><h2>Nada encontrado</h2><p>Tente outro nome ou peça pelo WhatsApp.</p></div>`; return; }
  const groups = new Map();
  for (const it of list) { if (!groups.has(it.category)) groups.set(it.category, []); groups.get(it.category).push(it); }
  box.innerHTML = [...groups].map(([cat, items]) => `<section class="group"><h2>${esc(cat)} <small>${items.length}</small></h2><div class="grid">${items.map(cardHtml).join('')}</div></section>`).join('');
}

function renderCartBar() {
  const bar = $('#cartbar');
  const n = cartCount();
  bar.hidden = !n;
  bar.innerHTML = `<span class="cb-n">${n}</span><span class="cb-t">Ver pedido</span><b>${money(cartTotal())}</b>`;
}

// ---------- Pedido ----------
function deliveryOpts() {
  const d = data.delivery;
  return d === 'entrega' ? ['Entrega'] : d === 'retirada' ? ['Retirada na loja'] : ['Entrega', 'Retirada na loja'];
}
function openSheet() {
  const sheet = $('#sheet');
  const opts = deliveryOpts();
  if (!opts.includes(form.how)) form.how = opts[0];
  if (form.pay && !data.payments.includes(form.pay)) form.pay = '';
  const lines = cartLines();
  sheet.hidden = false;
  sheet.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="Seu pedido">
    <div class="sh-head"><h2>Seu pedido</h2><button class="icon-btn" data-close aria-label="Fechar">${icon('x')}</button></div>
    <div class="sh-body">
      <div class="lines">${lines.map(({ it, q }) => `<div class="line" data-id="${it.id}">
        <div><b>${esc(it.brand)} ${esc(it.product)}</b><small>${esc(it.size)} · ${money(it.price)} cada${it.available ? '' : ' · sob consulta'}</small></div>
        <div class="stepper sm"><button data-dec="${it.id}" aria-label="Tirar um">${icon('minus')}</button><span>${q}</span><button data-add="${it.id}" aria-label="Pôr mais um">${icon('plus')}</button></div>
        <b class="lt">${money(q * it.price)}</b></div>`).join('')}</div>
      <div class="total"><span>Total estimado</span><b>${money(cartTotal())}</b></div>
      <label class="f"><span>Seu nome</span><input id="fName" maxlength="60" value="${esc(form.name)}" autocomplete="name" placeholder="Como podemos te chamar?"></label>
      ${opts.length > 1 ? `<div class="f"><span>Como prefere receber?</span><div class="seg">${opts.map(o => `<button type="button" data-how="${esc(o)}" class="${form.how === o ? 'on' : ''}">${esc(o)}</button>`).join('')}</div></div>` : `<p class="note">${esc(opts[0])}</p>`}
      <label class="f" id="addrBox" ${form.how === 'Entrega' ? '' : 'hidden'}><span>Endereço para entrega</span><input id="fAddr" maxlength="160" value="${esc(form.address)}" autocomplete="street-address" placeholder="Rua, número, bairro"></label>
      ${data.payments.length ? `<label class="f"><span>Forma de pagamento</span><select id="fPay"><option value="">Combinar no WhatsApp</option>${data.payments.map(p => `<option ${form.pay === p ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></label>` : ''}
      <label class="f"><span>Observação (opcional)</span><input id="fNotes" maxlength="200" value="${esc(form.notes)}" placeholder="Ex.: gelada, horário, troco para R$ 100"></label>
    </div>
    <div class="sh-foot">
      ${data.whatsapp ? `<button class="btn-wa" id="send">${icon('wa')}Enviar pedido pelo WhatsApp</button>` : '<p class="note warn">A loja ainda não cadastrou o WhatsApp para pedidos.</p>'}
      <button class="link" id="clear">Esvaziar pedido</button>
    </div>
  </div>`;
  const keep = () => {
    form.name = $('#fName').value; form.address = $('#fAddr')?.value ?? form.address;
    form.pay = $('#fPay')?.value ?? ''; form.notes = $('#fNotes').value; saveForm();
  };
  sheet.addEventListener('input', keep);
  sheet.onclick = e => {
    if (e.target === sheet || e.target.closest('[data-close]')) { keep(); sheet.hidden = true; return; }
    const h = e.target.closest('[data-how]');
    if (h) { form.how = h.dataset.how; keep(); sheet.querySelectorAll('[data-how]').forEach(b => b.classList.toggle('on', b === h)); $('#addrBox').hidden = form.how !== 'Entrega'; return; }
    const b = e.target.closest('[data-add],[data-dec]');
    if (b) {
      keep();
      const id = b.dataset.add || b.dataset.dec;
      setQty(id, (cart[id] || 0) + (b.dataset.add ? 1 : -1));
      renderCard(id); renderCartBar();
      if (!cartCount()) { sheet.hidden = true; return; }
      openSheet();
      return;
    }
    if (e.target.closest('#clear')) { cart = {}; localStorage.setItem(CART_KEY, '{}'); sheet.hidden = true; renderList(); renderCartBar(); return; }
    if (e.target.closest('#send')) { keep(); send(); }
  };
}

function send() {
  if (!form.name.trim()) { toast('Escreva seu nome para a loja saber quem pediu.'); $('#fName').focus(); return; }
  if (form.how === 'Entrega' && !form.address.trim()) { toast('Informe o endereço para a entrega.'); $('#fAddr').focus(); return; }
  const lines = cartLines();
  const ask = lines.some(l => !l.it.available);
  const txt = [
    `Olá, *${data.store.name}*! Quero fazer um pedido pelo catálogo:`,
    '',
    ...lines.map(({ it, q }) => `• ${q}x ${it.brand} ${it.product} ${it.size} — ${money(q * it.price)}${it.available ? '' : ' (sob consulta)'}`),
    '',
    `*Total estimado: ${money(cartTotal())}*`,
    '',
    `Nome: ${form.name.trim()}`,
    form.how === 'Entrega' ? `Entrega: ${form.address.trim()}` : `Retirada na loja`,
    form.pay ? `Pagamento: ${form.pay}` : '',
    form.notes.trim() ? `Obs.: ${form.notes.trim()}` : '',
    ask ? '\nAlguns itens estão sob consulta: pode confirmar se tem?' : '',
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
  window.open(`https://wa.me/${data.whatsapp}?text=${encodeURIComponent(txt)}`, '_blank', 'noopener');
}

async function share() {
  const url = location.href.split('#')[0];
  const text = `Confira as bebidas da ${data.store.name} e faça seu pedido pelo WhatsApp:`;
  if (navigator.share) { try { await navigator.share({ title: data.store.name, text, url }); return; } catch (e) { if (e?.name === 'AbortError') return; } }
  try { await navigator.clipboard.writeText(`${text} ${url}`); toast('Link copiado. É só colar no WhatsApp ou no Instagram.'); } catch { toast(url); }
}

// ---------- Idade ----------
function ageGate() {
  if (localStorage.getItem('loja.18') === '1') return Promise.resolve();
  return new Promise(resolve => {
    const g = document.createElement('div');
    g.className = 'gate';
    g.innerHTML = `<div class="gate-box">${logo(data.store)}<h2>Você tem 18 anos ou mais?</h2><p>A venda de bebidas alcoólicas é proibida para menores de 18 anos.</p>
      <div class="gate-acts"><button class="btn-gold" data-yes>Sim, tenho 18 anos ou mais</button><button class="link" data-no>Não</button></div></div>`;
    document.body.appendChild(g);
    g.addEventListener('click', e => {
      if (e.target.closest('[data-yes]')) { localStorage.setItem('loja.18', '1'); g.remove(); resolve(); }
      if (e.target.closest('[data-no]')) g.querySelector('.gate-box').innerHTML = `${logo(data.store)}<h2>Até logo!</h2><p>Este catálogo é só para maiores de 18 anos.</p>`;
    });
  });
}

async function load() {
  try {
    const res = await fetch('/api/loja', { cache: 'no-store' });
    if (!res.ok) throw new Error();
    data = await res.json();
  } catch {
    app.className = '';
    app.innerHTML = '<main class="closed"><h1>Não foi possível abrir o catálogo</h1><p>Verifique a internet e tente de novo.</p><button class="btn-gold" id="retry">Tentar de novo</button></main>';
    $('#retry').addEventListener('click', () => location.reload());
    return;
  }
  // Tira do carrinho o que saiu do catálogo
  for (const id of Object.keys(cart)) if (!itemById(id)) delete cart[id];
  shell();
  if (data.enabled) await ageGate();
}
load();
