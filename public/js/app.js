import { api, setUnauthorizedHandler } from './api.js';
import { icon } from './icons.js';
import { bannerArt, bannerUrl, cellBannerArt, cellFaviconHref, cellLogoSvg, faviconHref, getBrand, logoSvg, setBrand } from './brand.js';
import { $, datetime, esc, formValues, skeleton, toastError } from './ui.js';

import dashboard from './pages/dashboard.js';
import sales from './pages/sales.js';
import stock from './pages/stock.js';
import products from './pages/products.js';
import suppliers from './pages/suppliers.js';
import customers from './pages/customers.js';
import finance from './pages/finance.js';
import reports from './pages/reports.js';
import market from './pages/market.js';
import settings from './pages/settings.js';
import cellDashboard from './pages/cell-dashboard.js';
import cellOrders from './pages/cell-orders.js';
import cellCalc from './pages/cell-calc.js';
import cellServices from './pages/cell-services.js';
import cellLedger from './pages/cell-ledger.js';
import cellWhatsapp from './pages/cell-whatsapp.js';
import cellSite from './pages/cell-site.js';

const PAGES = [
  { biz: 'cell', path: 'assistencia', desc: 'Consertos em andamento, prontos para retirada e o resultado do período.', group: 'Visão geral', label: 'Painel', icon: 'dashboard', perm: 'repairs.view', page: cellDashboard },
  { biz: 'cell', path: 'lucro', desc: 'Registre o serviço feito, quanto pagou na peça e quanto cobrou: o sistema separa o gasto e o lucro, acumula o lucro e acompanha o que você já passou para a outra conta.', group: 'Operação', label: 'Serviços feitos e lucro', icon: 'coins', perm: 'repairs.config', page: cellLedger },
  { biz: 'cell', path: 'ordens', desc: 'Ordens de serviço: aparelho, defeito, serviços, situação, entrega e garantia.', group: 'Operação', label: 'Ordens de serviço', icon: 'wrench', perm: 'repairs.view', page: cellOrders },
  { biz: 'cell', path: 'calculadora', desc: 'Informe o custo da peça e veja quanto cobrar: peça + mão de obra, no Pix e no cartão.', group: 'Operação', label: 'Calculadora de conserto', icon: 'calc', perm: 'repairs.view', page: cellCalc },
  { biz: 'cell', path: 'pedidos', desc: 'Pedidos que os clientes enviaram pela página do LC Cell na internet: responda no WhatsApp e acompanhe.', group: 'Operação', label: 'Pedidos do site', icon: 'globe', perm: 'repairs.view', page: cellSite },
  { biz: 'cell', path: 'whatsapp', desc: 'Robô que responde os clientes no WhatsApp com o valor do conserto, tirado da tabela de preços. Teste aqui antes de ligar.', group: 'Operação', label: 'Robô do WhatsApp', icon: 'chat', perm: 'repairs.view', page: cellWhatsapp },
  { biz: 'adega', path: 'dashboard', desc: 'Visão geral das vendas, do lucro e do estoque.', group: 'Visão geral', label: 'Dashboard', icon: 'dashboard', perm: 'dashboard', page: dashboard },
  { biz: 'adega', path: 'vendas', desc: 'Registre vendas e acompanhe o histórico, com o lucro calculado em cada operação.', group: 'Operação', label: 'Vendas', icon: 'sales', perm: 'sales.view', page: sales },
  { biz: 'adega', path: 'estoque', desc: 'Saldo, custo médio e movimentações de cada produto e volume.', group: 'Operação', label: 'Estoque', icon: 'stock', perm: 'stock.view', page: stock,
    children: [
      { sub: '', label: 'Posição de estoque', icon: 'layers' },
      { sub: 'entrada', label: 'Entrada de estoque', icon: 'plus', perm: ['purchases.create', 'purchases.view'] },
      { sub: 'movimentacoes', label: 'Movimentações', icon: 'history' },
      { sub: 'reposicao', label: 'Lista de reposição', icon: 'purchases' },
    ] },
  { biz: 'adega', path: 'produtos', desc: 'Catálogo de bebidas por categoria, marca e volumes disponíveis.', group: 'Cadastros', label: 'Produtos', icon: 'products', perm: 'products.view', page: products },
  { biz: 'both', path: 'clientes', desc: 'Cadastro de clientes: cada um tem seu código e o histórico das compras numeradas.', group: 'Cadastros', label: 'Clientes', icon: 'users', perm: 'customers.view', page: customers },
  { biz: 'cell', path: 'servicos', desc: 'Serviços com a mão de obra e a garantia de cada um e a tabela de preços das peças por aparelho.', group: 'Cadastros', label: 'Serviços e preços', icon: 'layers', perm: 'repairs.view', page: cellServices,
    children: [
      { sub: 'precos', label: 'Tabela de preços', icon: 'calc' },
      { sub: '', label: 'Serviços e mão de obra', icon: 'wrench' },
    ] },
  { biz: 'adega', path: 'fornecedores', desc: 'Contatos e histórico de compras de cada fornecedor.', group: 'Cadastros', label: 'Fornecedores', icon: 'suppliers', perm: 'suppliers.view', page: suppliers },
  { biz: 'adega', path: 'financeiro', desc: 'Resultado do período: faturamento, custos, despesas e lucro.', group: 'Gestão', label: 'Financeiro', icon: 'finance', perm: 'finance.view', page: finance },
  { biz: 'adega', path: 'mercado', desc: 'Seu preço de venda comparado com preços de outras lojas e adegas do Brasil.', group: 'Gestão', label: 'Preços do mercado', icon: 'scale', perm: 'market.view', page: market },
  { biz: 'adega', path: 'relatorios', desc: 'Relatórios por período, com exportação em PDF e Excel.', group: 'Gestão', label: 'Relatórios', icon: 'reports', perm: 'reports.view', page: reports },
  { biz: 'both', path: 'configuracoes', desc: 'Configurações da loja escolhida (cada uma tem as suas) e, para as duas, conta, usuários, backup e registro de operações.', group: 'Sistema', label: 'Configurações', icon: 'settings', perm: null, page: settings },
];

const state = { biz: localStorage.getItem('gb.biz') === 'cell' ? 'cell' : 'adega', user: null, storeName: '', storeTagline: '', settings: null, cleanup: null, notifTimer: null, currentPath: null, subHandler: null };
const root = document.getElementById('root');

export const ctx = {
  get user() { return state.user; },
  get settings() { return state.settings; },
  can(perm) {
    if (!state.user) return false;
    const p = state.user.permissions;
    return p.includes('*') || p.includes(perm);
  },
  isAdmin() { return state.user?.role === 'admin'; },
  /** Negócio atual: 'adega' (Adega do LC) ou 'cell' (LC Cell). */
  get biz() { return state.biz; },
  setBiz: (b, opts) => setBiz(b, opts),
  async reloadSettings() {
    state.settings = await api.get('/api/settings');
    state.storeName = state.settings.store_name;
    state.storeTagline = state.settings.store_tagline || '';
    const s = state.settings;
    setBrand({ logo: s.logo_style, initials: s.logo_initials, banner: s.banner_style, logoV: s.logo_v, bannerV: s.banner_v });
    applyBrand();
    if (state.currentPath === 'dashboard' || state.currentPath === 'assistencia') paintHero(true);
  },
  navigate(path) { location.hash = `#/${path}`; },
  setActions(html) { const a = $('#topActions'); if (a) a.innerHTML = html; return a; },
  /** Troca o título e a descrição do cabeçalho da página atual. */
  setHeader({ title, description, kicker }) {
    if (title !== undefined) $('#pageTitle').textContent = title;
    if (description !== undefined) $('#pageDesc').textContent = description;
    if (kicker !== undefined) { const k = $('#pageKicker'); k.textContent = kicker; k.hidden = !kicker; }
  },
  refreshNotifications: () => loadNotifications(),
  /** Sub-rota atual (o que vem depois de "?" no endereço), ex.: "entrada" em #/estoque?entrada. */
  get sub() { return currentSub(); },
  /** A tela trata a troca de sub-rota sem recarregar (ex.: abas do Estoque). */
  onSubroute(fn) { state.subHandler = fn; },
  /** A tela trocou de aba: atualiza o endereço e o menu sem recarregar. */
  setSub(sub) {
    const path = state.currentPath;
    history.replaceState(null, '', `#/${path}${sub ? `?${sub}` : ''}`);
    markNav();
  },
};

/** Banner do Dashboard: ilustração escolhida ou a foto enviada pela loja. */
function paintHero(hero) {
  const head = $('.page-head'), art = $('#pageArt');
  if (!head || !art) return;
  const b = getBrand();
  const photo = hero && state.biz === 'adega' && b.banner === 'imagem' && b.bannerV;
  head.classList.toggle('is-hero', hero);
  head.classList.toggle('has-photo', !!photo);
  art.innerHTML = hero && !photo ? (state.biz === 'cell' ? cellBannerArt() : bannerArt()) : '';
  // Banner enviado pela loja: aparece inteiro acima da saudação, sem nada por cima.
  const strip = $('#pageBanner');
  if (strip) {
    strip.hidden = !photo;
    strip.innerHTML = photo ? `<img src="${bannerUrl(b.bannerV)}" alt="Banner da ${esc(state.storeName || 'loja')}">` : '';
  }
}

/** Aplica nome, slogan, logo e favicon da loja onde já estiverem na tela. */
function applyBrand() {
  const cell = state.biz === 'cell' && !!state.user;
  const name = cell ? cellName() : state.storeName;
  const n = $('.brand-name'); if (n) n.textContent = name;
  const t = $('.brand-sub'); if (t) t.textContent = cell ? (state.settings?.cell_tagline || '') : (state.storeTagline || 'Gestão de bebidas');
  const c = $('.c-store'); if (c) c.textContent = name;
  const b = $('.brand'); if (b) b.dataset.label = name;
  const l = $('.brand-logo'); if (l) l.innerHTML = cell ? cellLogoSvg(name) : logoSvg(state.storeName);
  document.body.dataset.biz = cell ? 'cell' : 'adega';
  let fav = document.querySelector('link[rel=icon]');
  if (!fav) { fav = document.createElement('link'); fav.rel = 'icon'; document.head.appendChild(fav); }
  if (name) fav.href = cell ? cellFaviconHref(name) : faviconHref(state.storeName);
}

const cellName = () => state.settings?.cell_name || 'LC Cell';
/** O usuário pode usar o LC Cell? */
const hasCell = () => ctx.can('repairs.view');

/** Seletor de negócio (topo): Adega do LC ou LC Cell. */
function bizSwitchHtml() {
  if (!hasCell()) return '';
  return `<div class="biz-switch" role="tablist" aria-label="Negócio">
    <button class="biz-btn ${state.biz === 'adega' ? 'on' : ''}" data-biz="adega" role="tab" aria-selected="${state.biz === 'adega'}" title="${esc(state.storeName)}">${logoSvg(state.storeName, { cls: 'logo biz-logo' })}<span>${esc(state.storeName)}</span></button>
    <button class="biz-btn ${state.biz === 'cell' ? 'on' : ''}" data-biz="cell" role="tab" aria-selected="${state.biz === 'cell'}" title="${esc(cellName())}">${cellLogoSvg(cellName(), { cls: 'logo biz-logo' })}<span>${esc(cellName())}</span></button>
  </div>`;
}

/** Troca o negócio: menu, marca e tela inicial. */
function setBiz(b, { go = true } = {}) {
  if (b === 'cell' && !hasCell()) b = 'adega';
  state.biz = b;
  localStorage.setItem('gb.biz', b);
  const nav = $('.nav'); if (nav) nav.innerHTML = navHtml();
  const sw = $('.biz-switch'); if (sw) sw.outerHTML = bizSwitchHtml();
  const brand = $('.brand'); if (brand) brand.setAttribute('href', `#/${allowedPages()[0].path}`);
  applyBrand();
  state.notifTab = b;
  renderNotifications();
  if (go) location.hash = `#/${allowedPages()[0].path}`;
}

const currentSub = () => (location.hash.split('?')[1] || '').split('&')[0];
const childAllowed = c => !c.perm || [].concat(c.perm).some(p => ctx.can(p));


const initials = name => {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
};

setUnauthorizedHandler(() => {
  if (state.user) { state.user = null; state.railCleanup?.(); renderAuth(false); }
});

// ---------- Autenticação ----------
function authArt() {
  const b = getBrand();
  if (b.banner === 'imagem' && b.bannerV) return `<div class="ab-art ab-photo"><img src="${bannerUrl(b.bannerV)}" alt=""></div>`;
  return `<div class="ab-art">${bannerArt({ cls: 'banner-art ab-svg' })}</div>`;
}

function renderAuth(needsSetup) {
  if (state.cleanup) { state.cleanup(); state.cleanup = null; }
  root.innerHTML = `
    <div class="auth">
      <aside class="auth-brand">
        <div class="ab-top">${logoSvg(state.storeName || 'Adega', { cls: 'logo ab-logo' })}
          <div><b>${esc(state.storeName || 'Gestão de Bebidas')}</b><span>${esc(state.storeTagline || 'Gestão de bebidas')}</span></div></div>
        ${authArt()}
        <div class="ab-text"><h2>Seu estoque, suas vendas e seu lucro em um só lugar.</h2>
          <p>Custo médio de cada garrafa, lucro de cada venda e alertas de reposição.</p></div>
        <div class="ab-foot">© ${new Date().getFullYear()} ${esc(state.storeName || '')}</div>
      </aside>
      <div class="auth-card">
        <header>${logoSvg(state.storeName || 'Adega', { cls: 'logo auth-logo' })}
          <div><h1>${needsSetup ? 'Configuração inicial' : 'Bem-vindo de volta'}</h1>
          <p>${needsSetup ? 'Vamos preparar o sistema da sua adega.' : `Entre para acessar a gestão da ${esc(state.storeName || 'sua adega')}.`}</p></div></header>
        <form novalidate>
          ${needsSetup ? `
            <p>Crie a conta do administrador. Ela terá acesso a todas as funções, inclusive usuários, permissões e backup.</p>
            <label class="field"><span>Nome da loja</span><input name="storeName" maxlength="80" placeholder="Ex.: Adega Central"></label>
            <label class="field"><span>Seu nome <b>*</b></span><input name="name" required maxlength="80" autocomplete="name"></label>` : ''}
          <label class="field"><span>Usuário <b>*</b></span><input name="username" required maxlength="40" autocomplete="username" autocapitalize="none"></label>
          <label class="field"><span>Senha <b>*</b></span><input name="password" type="password" required autocomplete="${needsSetup ? 'new-password' : 'current-password'}">
            ${needsSetup ? '<small>Mínimo de 6 caracteres.</small>' : ''}</label>
          ${needsSetup ? '<label class="field"><span>Confirmar senha <b>*</b></span><input name="password2" type="password" required autocomplete="new-password"></label>' : ''}
          <div class="form-error" data-err></div>
          <button class="btn primary" type="submit">${needsSetup ? 'Criar administrador' : 'Entrar'}</button>
        </form>
      </div>
    </div>`;
  const form = $('form', root);
  const err = $('[data-err]', form);
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const v = formValues(form);
    err.textContent = '';
    if (needsSetup && v.password !== v.password2) { err.textContent = 'As senhas não conferem.'; return; }
    const btn = $('button[type=submit]', form);
    btn.disabled = true;
    try {
      const { user } = await api.post(needsSetup ? '/api/auth/setup' : '/api/auth/login', v);
      state.user = user;
      await startApp();
    } catch (ex) {
      err.textContent = ex.message;
    } finally { btn.disabled = false; }
  });
  setTimeout(() => $('input', form)?.focus(), 30);
}

// ---------- Shell ----------
const permitted = p => !p.perm || ctx.can(p.perm);
function allowedPages() { return PAGES.filter(p => permitted(p) && (p.biz === 'both' || p.biz === state.biz)); }

function navHtml() {
  const pages = allowedPages();
  const openSet = new Set(JSON.parse(localStorage.getItem('gb.navOpen') || '["estoque"]'));
  let html = '';
  pages.forEach((p, i) => {
    if (i === 0 || pages[i - 1].group !== p.group) html += `${i ? '</div>' : ''}<div class="nav-section"><div class="nav-group"><span>${p.group}</span></div>`;
    const kids = (p.children || []).filter(childAllowed);
    const item = `<a class="nav-item" href="#/${p.path}" data-path="${p.path}" data-label="${esc(p.label)}"><span class="ni-ico">${icon(p.icon)}</span><span class="label">${p.label}</span>${kids.length ? '' : ''}</a>`;
    if (!kids.length) { html += item; return; }
    html += `<div class="nav-parent ${openSet.has(p.path) ? 'open' : ''}" data-parent="${p.path}">
      <div class="nav-row">${item}<button class="nav-caret" data-caret aria-label="Mostrar ou esconder o submenu de ${esc(p.label)}" aria-expanded="${openSet.has(p.path)}">${icon('chevronDown')}</button></div>
      <div class="nav-sub"><div class="nav-sub-in">${kids.map(c => `<a href="#/${p.path}${c.sub ? `?${c.sub}` : ''}" data-sub-of="${p.path}" data-sub="${c.sub}" data-label="${esc(c.label)}"><span class="label">${c.label}</span></a>`).join('')}</div></div>
    </div>`;
  });
  return html + '</div>';
}

/** Marca no menu a tela e a sub-rota atuais e atualiza o caminho no topo. */
function markNav() {
  const path = state.currentPath;
  const sub = currentSub();
  document.querySelectorAll('.nav-item').forEach(a => a.classList.toggle('active', a.dataset.path === path));
  document.querySelectorAll('.nav-sub a').forEach(a => a.classList.toggle('active', a.dataset.subOf === path && a.dataset.sub === sub));
  const parent = document.querySelector(`.nav-parent[data-parent="${path}"]`);
  if (parent && !parent.classList.contains('open')) toggleParent(parent, true);
  const entry = PAGES.find(p => p.path === path);
  const child = entry?.children?.find(c => c.sub === sub);
  const crumb = $('#crumbPage');
  if (crumb && entry) crumb.innerHTML = child && child.sub ? `${esc(entry.label)}${icon('chevronRight')}<b>${esc(child.label)}</b>` : `<b>${esc(entry.label)}</b>`;
}

function toggleParent(el, force) {
  const open = force ?? !el.classList.contains('open');
  el.classList.toggle('open', open);
  el.querySelector('[data-caret]')?.setAttribute('aria-expanded', String(open));
  const set = new Set([...document.querySelectorAll('.nav-parent.open')].map(x => x.dataset.parent));
  localStorage.setItem('gb.navOpen', JSON.stringify([...set]));
}

/** Dicas e submenu flutuante quando o menu está recolhido. */
function setupRail(app) {
  const fly = document.createElement('div');
  fly.className = 'nav-fly';
  fly.hidden = true;
  document.body.appendChild(fly);
  let hideT = null;
  const hide = () => { hideT = setTimeout(() => { fly.hidden = true; }, 120); };
  const show = (anchor, html, interactive) => {
    clearTimeout(hideT);
    fly.innerHTML = html;
    fly.classList.toggle('menu', interactive);
    fly.hidden = false;
    const r = anchor.getBoundingClientRect();
    const h = fly.offsetHeight;
    fly.style.left = `${r.right + 12}px`;
    fly.style.top = `${Math.max(8, Math.min(window.innerHeight - h - 8, interactive ? r.top - 6 : r.top + r.height / 2 - h / 2))}px`;
  };
  const railOn = () => app.classList.contains('collapsed') && window.innerWidth > 860;
  const side = $('.side', app);
  side.addEventListener('mouseover', e => {
    if (!railOn()) return;
    const t = e.target.closest('.nav-item, .side-foot .logout, .brand');
    if (!t) return;
    const parent = t.closest('.nav-parent');
    if (parent) {
      const subs = [...parent.querySelectorAll('.nav-sub a')];
      show(t, `<div class="fly-head">${esc(t.dataset.label)}</div>${subs.map(a => `<a href="${a.getAttribute('href')}" class="${a.classList.contains('active') ? 'active' : ''}">${esc(a.dataset.label)}</a>`).join('')}`, true);
    } else {
      show(t, esc(t.dataset.label || t.getAttribute('aria-label') || t.title || ''), false);
    }
  });
  side.addEventListener('mouseout', e => { if (!e.relatedTarget || !fly.contains(e.relatedTarget)) hide(); });
  fly.addEventListener('mouseenter', () => clearTimeout(hideT));
  fly.addEventListener('mouseleave', hide);
  fly.addEventListener('click', e => { if (e.target.closest('a')) fly.hidden = true; });
  window.addEventListener('hashchange', () => { fly.hidden = true; });
  return () => fly.remove();
}

/** Busca rápida (Ctrl+K): telas, abas e ações. */
function openPalette() {
  if ($('.palette-overlay')) return;
  const items = [];
  for (const p of allowedPages()) {
    items.push({ label: p.label, hint: p.group, icon: p.icon, href: `#/${p.path}` });
    for (const c of (p.children || []).filter(childAllowed)) if (c.sub) items.push({ label: c.label, hint: p.label, icon: c.icon, href: `#/${p.path}?${c.sub}` });
  }
  const acts = [];
  if (state.biz === 'cell' && ctx.can('repairs.config')) acts.push({ label: 'Registrar serviço feito', hint: 'Ação', icon: 'coins', href: '#/lucro' });
  if (state.biz === 'cell' && ctx.can('repairs.edit')) acts.push({ label: 'Nova ordem de serviço', hint: 'Ação', icon: 'wrench', href: '#/ordens?nova' });
  if (state.biz === 'adega' && ctx.can('sales.create')) acts.push({ label: 'Nova venda', hint: 'Ação', icon: 'sales', href: '#/vendas' });
  if (ctx.can('purchases.create')) acts.push({ label: 'Registrar entrada de estoque', hint: 'Ação', icon: 'plus', href: '#/estoque?entrada' });
  if (state.biz === 'adega' && ctx.isAdmin()) acts.push({ label: 'Catálogo online (link para clientes)', hint: 'Ação', icon: 'chat', href: '#/configuracoes?catalogo' });
  if (state.biz === 'cell' && ctx.can('repairs.view')) acts.push({ label: 'Tabela de preços das peças (quanto cobrar)', hint: 'Ação', icon: 'calc', href: '#/servicos?precos' });
  if (ctx.can('reports.view')) acts.push({ label: 'Exportar relatório', hint: 'Ação', icon: 'download', href: '#/relatorios' });
  const all = [...acts, ...items];
  const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const ov = document.createElement('div');
  ov.className = 'palette-overlay';
  ov.innerHTML = `<div class="palette" role="dialog" aria-label="Busca rápida">
      <div class="pal-search">${icon('search')}<input placeholder="Buscar tela ou ação…" aria-label="Buscar"><kbd>Esc</kbd></div>
      <div class="pal-list" role="listbox"></div>
      <div class="pal-foot"><span><kbd>↑</kbd><kbd>↓</kbd> navegar</span><span><kbd>Enter</kbd> abrir</span><span><kbd>Ctrl</kbd><kbd>K</kbd> abrir a busca</span></div>
    </div>`;
  document.body.appendChild(ov);
  const input = $('input', ov);
  const list = $('.pal-list', ov);
  let res = all;
  let idx = 0;
  const render = () => {
    const terms = norm(input.value).split(/\s+/).filter(Boolean);
    res = all.filter(it => terms.every(t => norm(`${it.label} ${it.hint}`).includes(t)));
    idx = Math.min(idx, Math.max(0, res.length - 1));
    list.innerHTML = res.length ? res.map((it, i) => `<a href="${it.href}" class="pal-item ${i === idx ? 'on' : ''}" data-i="${i}" role="option">
        <span class="pal-ico">${icon(it.icon)}</span><span class="pal-label">${esc(it.label)}</span><span class="pal-hint">${esc(it.hint)}</span>${icon('enter', 'pal-enter')}</a>`).join('')
      : '<div class="pal-empty">Nada encontrado.</div>';
  };
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey, true); };
  const go = it => { close(); if (it) location.hash = it.href.slice(1); };
  const onKey = e => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); idx = (idx + 1) % Math.max(1, res.length); render(); list.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); idx = (idx - 1 + res.length) % Math.max(1, res.length); render(); list.querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }
    else if (e.key === 'Enter') { e.preventDefault(); go(res[idx]); }
  };
  document.addEventListener('keydown', onKey, true);
  input.addEventListener('input', () => { idx = 0; render(); });
  list.addEventListener('mousemove', e => { const a = e.target.closest('[data-i]'); if (a && Number(a.dataset.i) !== idx) { idx = Number(a.dataset.i); render(); } });
  list.addEventListener('click', e => { const a = e.target.closest('[data-i]'); if (a) { e.preventDefault(); go(res[Number(a.dataset.i)]); } });
  ov.addEventListener('mousedown', e => { if (e.target === ov) close(); });
  render();
  input.focus();
}

async function startApp() {
  await ctx.reloadSettings();
  if (state.biz === 'cell' && !hasCell()) state.biz = 'adega';
  const collapsed = localStorage.getItem('gb.collapsed') === '1';
  const u = state.user;
  state.currentPath = null;
  state.subHandler = null;
  const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
  root.innerHTML = `
    <div class="app ${collapsed ? 'collapsed' : ''}">
      <aside class="side">
        <a class="brand" href="#/${allowedPages()[0].path}" data-label="${esc(state.storeName)}"><span class="brand-logo">${logoSvg(state.storeName)}</span>
          <span class="brand-text"><span class="brand-name">${esc(state.storeName)}</span><span class="brand-sub">${esc(state.storeTagline || 'Gestão de bebidas')}</span></span></a>
        <nav class="nav">${navHtml()}</nav>
        <div class="side-foot">
          <span class="avatar">${esc(initials(u.name))}</span>
          <div class="txt"><div class="who">${esc(u.name)}</div><div class="role">${esc(u.roleLabel)}</div></div>
          <button class="logout" data-logout aria-label="Sair">${icon('logout')}</button>
        </div>
      </aside>
      <button class="side-toggle only-desktop" data-collapse aria-label="${collapsed ? 'Expandir menu' : 'Recolher menu'}" title="${collapsed ? 'Expandir menu' : 'Recolher menu'} (${isMac ? '⌘' : 'Ctrl'}+B)">${icon('chevronLeft')}</button>
      <div class="main">
        <header class="topbar">
          <button class="icon-btn only-mobile" data-menu aria-label="Abrir menu">${icon('menu')}</button>
          ${bizSwitchHtml()}
          <div class="crumb"><span class="c-store">${esc(state.storeName)}</span>${icon('chevronRight')}<span id="crumbPage"></span></div>
          <div class="spacer"></div>
          <button class="search-btn" data-palette aria-label="Busca rápida">${icon('search')}<span class="sb-txt">Buscar…</span><kbd>${isMac ? '⌘' : 'Ctrl'} K</kbd></button>
          <span class="status-pill tip-below" id="status" data-tip="Verificando conexão…"><span class="status-dot"></span><span class="st-txt">Online</span></span>
          <div class="anchor">
            <button class="icon-btn" id="bell" aria-label="Notificações" aria-haspopup="true">${icon('bell')}<span class="badge" id="bellCount" hidden></span></button>
            <div class="pop" id="bellPop" hidden></div>
          </div>
          <div class="anchor">
            <button class="profile-btn" id="profile" aria-haspopup="true"><span class="avatar">${esc(initials(u.name))}</span>
              <span class="p-txt"><b>${esc(u.name.split(' ')[0])}</b><span>${esc(u.roleLabel)}</span></span>${icon('chevronDown', 'p-caret')}</button>
            <div class="pop narrow" id="profilePop" hidden>
              <div class="pop-user"><span class="avatar">${esc(initials(u.name))}</span><div><b>${esc(u.name)}</b><span>${esc(u.username)} · ${esc(u.roleLabel)}</span></div></div>
              <div class="pop-menu">
                <a href="#/configuracoes">${icon('user')}Minha conta e senha</a>
                <button data-palette-menu>${icon('search')}Busca rápida<kbd>${isMac ? '⌘' : 'Ctrl'} K</kbd></button>
                <button class="danger" data-logout>${icon('logout')}Sair</button>
              </div>
            </div>
          </div>
        </header>
        <div class="dash-banner" id="pageBanner" hidden></div>
        <section class="page-head">
          <span class="ph-wm" id="pageWm" aria-hidden="true"></span>
          <span class="ph-art" id="pageArt" aria-hidden="true"></span>
          <span class="ph-ico" id="pageIco"></span>
          <div class="ph-text"><span class="ph-kicker" id="pageKicker" hidden></span><h1 id="pageTitle"></h1><p id="pageDesc"></p></div>
          <div id="topActions"></div>
        </section>
        <main class="content" id="page"></main>
      </div>
    </div>`;
  const app = $('.app', root);
  const toggle = $('[data-collapse]', root);
  const setCollapsed = on => {
    app.classList.toggle('collapsed', on);
    localStorage.setItem('gb.collapsed', on ? '1' : '0');
    const label = on ? 'Expandir menu' : 'Recolher menu';
    toggle.setAttribute('aria-label', label);
    toggle.title = `${label} (${isMac ? '⌘' : 'Ctrl'}+B)`;
  };
  toggle.addEventListener('click', () => setCollapsed(!app.classList.contains('collapsed')));
  $('[data-menu]', root).addEventListener('click', () => app.classList.add('menu-open'));
  app.addEventListener('click', e => {
    if (app.classList.contains('menu-open') && (e.target === app || e.target.closest('.nav-item, .nav-sub a'))) app.classList.remove('menu-open');
  });
  $('.nav', root).addEventListener('click', e => {
    const caret = e.target.closest('[data-caret]');
    if (caret) { e.preventDefault(); toggleParent(caret.closest('.nav-parent')); }
  });
  state.railCleanup?.();
  state.railCleanup = setupRail(app);
  root.querySelectorAll('[data-logout]').forEach(b => b.addEventListener('click', async () => {
    try { await api.post('/api/auth/logout'); } catch { /* sessão já encerrada */ }
    state.user = null;
    state.railCleanup?.();
    renderAuth(false);
  }));
  $('.topbar', root).addEventListener('click', e => {
    const b = e.target.closest('[data-biz]');
    if (b && b.dataset.biz !== state.biz) setBiz(b.dataset.biz);
  });
  applyBrand();
  $('[data-palette]', root).addEventListener('click', openPalette);
  $('[data-palette-menu]', root).addEventListener('click', () => { closePops(); openPalette(); });

  // Pop-ups do topo (notificações e perfil)
  const pops = [['#bell', '#bellPop'], ['#profile', '#profilePop']];
  const closePops = () => pops.forEach(([, pop]) => { const el = $(pop); if (el) el.hidden = true; });
  pops.forEach(([btn, pop]) => $(btn).addEventListener('click', e => {
    e.stopPropagation();
    const el = $(pop);
    const open = el.hidden;
    closePops();
    el.hidden = !open;
    $(btn).classList.toggle('on', open);
    if (open && btn === '#bell') loadNotifications();
  }));
  $('#bellPop').addEventListener('click', e => {
    const open = e.target.closest('[data-nopen]');
    if (open) { const it = state.notif?.find(x => x.key === open.dataset.nopen); if (it && !it.read) markNotifications('read', [it.key]); return; }
    const t = e.target.closest('[data-ntab], [data-nread], [data-nclear], [data-nall], [data-nrestore]');
    if (!t || t.disabled) return;
    e.stopPropagation(); // a lista é redesenhada: não deixa o clique fechar o pop-up
    const tabKeys = () => (state.notif || []).filter(it => it.biz === state.notifTab);
    if (t.dataset.ntab) { state.notifTab = t.dataset.ntab; renderNotifications(); }
    else if (t.dataset.nread) markNotifications('read', [t.dataset.nread]);
    else if (t.dataset.nclear) markNotifications('clear', [t.dataset.nclear]);
    else if (t.dataset.nall === 'read') markNotifications('read', tabKeys().filter(it => !it.read).map(it => it.key));
    else if (t.dataset.nall === 'clear') markNotifications('clear', tabKeys().map(it => it.key));
    else if (t.hasAttribute('data-nrestore')) markNotifications('restore', []);
  });
  document.addEventListener('click', e => { if (!e.target.closest('.pop')) { closePops(); pops.forEach(([b]) => $(b)?.classList.remove('on')); } else if (e.target.closest('a')) closePops(); });
  if (!state.keysBound) {
    state.keysBound = true;
    document.addEventListener('keydown', e => {
      if (!state.user) return;
      if (e.key === 'Escape') { document.querySelectorAll('.pop').forEach(p => { p.hidden = true; }); }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
      if (mod && e.key.toLowerCase() === 'b' && window.innerWidth > 860) { e.preventDefault(); $('[data-collapse]')?.click(); }
    });
  }

  loadNotifications();
  clearInterval(state.notifTimer);
  state.notifTimer = setInterval(loadNotifications, 60e3);
  route();
}

async function loadNotifications() {
  const status = $('#status');
  if (!status) return;
  try {
    const n = await api.get('/api/notifications');
    status.classList.remove('off');
    status.querySelector('.st-txt').textContent = 'Online';
    status.dataset.tip = n.lastBackup ? `Sistema online · último backup: ${datetime(n.lastBackup)}` : 'Sistema online · nenhum backup ainda';
    state.notif = n.items;
    state.notifCleared = n.cleared || 0;
    renderNotifications();
  } catch (e) {
    if (e.status === 401) return;
    status.classList.add('off');
    status.querySelector('.st-txt').textContent = 'Sem conexão';
    status.dataset.tip = 'Não foi possível falar com o servidor. Verifique se ele está ligado.';
  }
}

// Aparência de cada tipo de aviso: ícone e tom
const NOTIF_KIND = {
  negative: ['ban', 'neg'], out: ['ban', 'neg'], low: ['alert', 'warn'],
  ready: ['check', 'ok'], stalled: ['clock', 'warn'], quote: ['wrench', 'info'],
  sched: ['clock', 'info'], schedLate: ['clock', 'neg'], priceReview: ['calc', 'warn'], siteRequest: ['globe', 'info'],
};

/** Desenha o contador do sino e a lista de avisos, separados por negócio. */
function renderNotifications() {
  const pop = $('#bellPop'), badge = $('#bellCount');
  if (!pop || !badge || !state.notif) return;
  const tabs = [['adega', state.storeName, ctx.can('stock.view') || ctx.can('sales.view')], ['cell', cellName(), hasCell() && ctx.can('repairs.view')]].filter(t => t[2]);
  const of = b => state.notif.filter(it => it.biz === b);
  const unread = b => of(b).filter(it => !it.read).length;
  if (!tabs.some(t => t[0] === state.notifTab)) state.notifTab = tabs.some(t => t[0] === state.biz) ? state.biz : tabs[0]?.[0];
  const mine = unread(state.biz);
  badge.hidden = !mine;
  badge.textContent = mine > 9 ? '9+' : mine;
  const tab = state.notifTab;
  const list = of(tab);
  const nUnread = unread(tab);
  const empty = state.notifCleared ? 'Tudo limpo. Avisos novos aparecem aqui.' : tab === 'cell' ? 'Nenhuma ordem de serviço precisando de atenção.' : 'Nenhum alerta. O estoque está acima do mínimo.';
  const foot = tab === 'cell' ? ['#/ordens', 'Ver ordens de serviço'] : ['#/estoque', 'Ver estoque'];
  pop.innerHTML = `<div class="pop-head">Notificações<span>${list.length ? (nUnread ? `${nUnread} não lida(s)` : 'tudo lido') : ''}</span></div>
    ${tabs.length > 1 ? `<div class="pop-tabs" role="tablist">${tabs.map(([k, label]) => {
      const c = unread(k);
      return `<button type="button" class="pop-tab ${k === tab ? 'on' : ''}" data-ntab="${k}" role="tab" aria-selected="${k === tab}">${esc(label)}${c ? `<i>${c > 99 ? '99+' : c}</i>` : ''}</button>`;
    }).join('')}</div>` : ''}
    ${list.length ? `<div class="pop-bar">
        <button type="button" class="link-btn" data-nall="read" ${nUnread ? '' : 'disabled'}>${icon('check')}Marcar todas como lidas</button>
        <button type="button" class="link-btn danger" data-nall="clear">${icon('x')}Limpar tudo</button>
      </div>
      <div class="pop-list">${list.map(it => {
      const [ic, tone] = NOTIF_KIND[it.type] || ['alert', 'warn'];
      const k = esc(it.key);
      return `<div class="pop-item pi-${tone} ${it.read ? 'is-read' : 'is-new'}">
        <a class="pi-main" href="${esc(it.link)}" data-nopen="${k}"><span class="pi-ico">${icon(ic)}</span><div><b>${esc(it.title)}</b><span>${esc(it.text)}</span></div></a>
        <div class="pi-acts">
          ${it.read ? '' : `<button type="button" class="pi-act" data-nread="${k}" title="Marcar como lida" aria-label="Marcar como lida">${icon('check')}</button>`}
          <button type="button" class="pi-act" data-nclear="${k}" title="Limpar" aria-label="Limpar este aviso">${icon('x')}</button>
        </div></div>`;
    }).join('')}</div>`
      : `<div class="pop-empty">${icon('check')}<span>${empty}</span></div>`}
    <div class="pop-foot">
      <a href="${foot[0]}">${foot[1]}${icon('chevronRight')}</a>
      ${state.notifCleared ? `<button type="button" class="link-btn" data-nrestore>Mostrar ${state.notifCleared} limpa(s)</button>` : ''}
    </div>`;
}

/** Marca como lido / limpa avisos (atualiza a tela na hora e grava no servidor). */
async function markNotifications(action, keys) {
  if (action !== 'restore' && !keys.length) return;
  const set = new Set(keys);
  if (action === 'read') state.notif.forEach(it => { if (set.has(it.key)) it.read = true; });
  if (action === 'clear') { state.notif = state.notif.filter(it => !set.has(it.key)); state.notifCleared = (state.notifCleared || 0) + set.size; }
  renderNotifications();
  try {
    await api.post(`/api/notifications/${action}`, action === 'restore' ? {} : { keys });
  } catch (e) { toastError(e); }
  loadNotifications();
}

async function route() {
  if (!state.user || !$('#page')) return; // layout ainda montando; startApp chama route() ao terminar
  const path0 = location.hash.replace(/^#\/?/, '').split('?')[0];
  const other = PAGES.find(p => p.path === path0 && permitted(p) && p.biz !== 'both' && p.biz !== state.biz);
  if (other) setBiz(other.biz, { go: false });
  const allowed = allowedPages();
  const path = path0 || allowed[0].path;
  const entry = allowed.find(p => p.path === path) || allowed[0];
  if (entry.path !== path) { history.replaceState(null, '', `#/${entry.path}`); }
  // Mesma tela, outra aba (ex.: Estoque → Entrada): a própria tela troca, sem recarregar
  if (entry.path === state.currentPath && state.subHandler) {
    markNav();
    state.subHandler(currentSub());
    return;
  }
  state.currentPath = entry.path;
  state.subHandler = null;
  markNav();
  if (state.cleanup) { try { state.cleanup(); } catch { /* noop */ } state.cleanup = null; }
  document.title = `${entry.label} · ${state.biz === 'cell' ? cellName() : state.storeName}`;
  $('#pageIco').innerHTML = icon(entry.icon);
  $('#pageWm').innerHTML = icon(entry.icon);
  const hero = entry.path === 'dashboard' || entry.path === 'assistencia';
  paintHero(hero);
  ctx.setHeader({ kicker: '' });
  $('#pageTitle').textContent = entry.label;
  $('#pageDesc').textContent = entry.desc;
  ctx.setActions('');
  // Contêiner novo a cada navegação: respostas atrasadas da tela anterior escrevem num elemento já desconectado
  const old = $('#page');
  const page = document.createElement('main');
  page.className = 'content';
  page.id = 'page';
  page.innerHTML = skeleton();
  old.replaceWith(page);
  window.scrollTo(0, 0);
  try {
    state.cleanup = (await entry.page(page, ctx)) || null;
  } catch (e) {
    if (e.status === 401) return;
    page.innerHTML = `<div class="panel"><div class="empty-state"><span class="es-ico">${icon('alert')}</span><b>Não foi possível carregar esta tela</b><span>${esc(e.message)}</span></div></div>`;
    toastError(e);
  }
}

window.addEventListener('hashchange', route);

// Copia o título de cada coluna para as células (usado no modo cartão das tabelas no celular)
function labelTables(rootEl) {
  rootEl.querySelectorAll('.panel-body.flush table').forEach(t => {
    const heads = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
    if (!heads.length) return;
    t.querySelectorAll('tbody tr, tfoot tr').forEach(tr => {
      let i = 0;
      for (const td of tr.children) {
        if (!td.hasAttribute('data-label')) td.setAttribute('data-label', td.colSpan > 1 ? '' : (heads[i] || ''));
        i += td.colSpan || 1;
      }
    });
  });
}
let labelQueued = false;
new MutationObserver(() => {
  if (labelQueued) return;
  labelQueued = true;
  queueMicrotask(() => { labelQueued = false; labelTables(document); });
}).observe(document.getElementById('root'), { childList: true, subtree: true });

(async function boot() {
  try {
    const s = await api.get('/api/auth/status');
    state.storeName = s.storeName;
    state.storeTagline = s.storeTagline || '';
    if (s.brand) setBrand({ logo: s.brand.logoStyle, initials: s.brand.logoInitials, banner: s.brand.bannerStyle, logoV: s.brand.logoV, bannerV: s.brand.bannerV });
    applyBrand();
    if (s.user) { state.user = s.user; await startApp(); }
    else renderAuth(s.needsSetup);
  } catch (e) {
    root.innerHTML = `<div class="auth"><div class="auth-card"><form><p>Não foi possível conectar ao servidor: ${esc(e.message)}</p></form></div></div>`;
  }
})();
