// Página do cliente do LC Cell: consulta o valor do conserto pelo modelo, agenda pelo WhatsApp
// (mensagem pronta que o robô entende) e abre o acompanhamento da OS. Só lê: nada é gravado.
import { cellLogoSvg } from '/js/brand.js';

const app = document.getElementById('app');
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = v => `R$ ${Number(v).toLocaleString('pt-BR')}`;

const I = {
  wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/><path d="M9.2 8.6c.3-.6.7-.6 1-.6h.5c.2 0 .4.1.5.4l.7 1.6c.1.3 0 .5-.1.7l-.5.6c.6 1.2 1.6 2.2 2.8 2.8l.6-.5c.2-.2.5-.2.7-.1l1.6.7c.3.1.4.3.4.5v.5c0 .3 0 .7-.6 1-.7.4-1.9.6-3.6-.3a10 10 0 0 1-3.9-3.9c-.8-1.7-.6-2.9-.1-3.4z"/>',
  tela: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 5h2"/><path d="M12 9l-2 3.5 2.5 1.5-1.5 3.5"/>',
  bateria: '<rect x="3" y="7.5" width="16" height="9" rx="2"/><path d="M19 10.5v3h2v-3z"/><path d="M11.5 9l-2.5 3.2h3l-1.5 2.8"/>',
  traseira: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><rect x="8.5" y="4.5" width="4.5" height="4.5" rx="1.2"/><path d="M13 16l2.5-2.5"/>',
  outro: '<path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L4 17l3 3 5.2-5.2a4 4 0 0 0 5.3-5.3l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  shield: '<path d="M12 2.5 4.5 5.3v6.2c0 4.6 3.1 8.6 7.5 10 4.4-1.4 7.5-5.4 7.5-10V5.3z"/><path d="m8.6 12.1 2.4 2.4 4.6-4.8"/>',
  bell: '<path d="M6 16h12l-1.5-2.5V10a4.5 4.5 0 0 0-9 0v3.5z"/><path d="M10 19a2 2 0 0 0 4 0"/>',
  pix: '<path d="M12 3l4 4-4 4-4-4z"/><path d="M12 13l4 4-4 4-4-4z"/><path d="M3 12l4-4 4 4-4 4z"/><path d="M13 12l4-4 4 4-4 4z"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  ig: '<rect x="4" y="4" width="16" height="16" rx="5"/><circle cx="12" cy="12" r="3.6"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
};
// WhatsApp: balão cheio com o fone vazado (a cor do fone vem de --wa-ink, conforme o botão)
const WA_SVG = '<svg class="ic wa-ic" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2.6a9.3 9.3 0 0 0-8 14.1L2.7 21.4l4.8-1.3A9.3 9.3 0 1 0 12 2.6z"/><path fill="var(--wa-ink, #0B1220)" d="M8.9 7.4c.2-.4.5-.5.8-.5h.6c.2 0 .4.1.5.3l.8 1.9c.1.2 0 .5-.1.6l-.6.7c-.1.1-.1.3 0 .4.7 1.2 1.7 2.2 2.9 2.9.1.1.3.1.4 0l.7-.6c.2-.1.4-.2.6-.1l1.9.8c.2.1.3.3.3.5v.6c0 .3-.1.6-.5.8-.6.3-1.9.7-3.8-.3a10.6 10.6 0 0 1-4.4-4.4c-1-1.9-.6-3.2-.1-3.6z"/></svg>';
const icon = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n]}</svg>`;
const svcIcon = name => (/tela/i.test(name) ? 'tela' : /bateria/i.test(name) ? 'bateria' : /traseir/i.test(name) ? 'traseira' : 'outro');

// Online (GitHub Pages): <meta name="lc-site" content="URL do Supabase|chave pública">. Sem ela, fala com o sistema da loja.
const SITE = (() => { const c = document.querySelector('meta[name="lc-site"]')?.content || ''; const [url, key] = c.split('|'); return url && key ? { url, key } : null; })();
let data;
try {
  if (SITE) {
    const res = await fetch(`${SITE.url}/rest/v1/site_prices?id=eq.1&select=data`, { headers: { apikey: SITE.key, Accept: 'application/json' } });
    if (!res.ok) throw new Error();
    data = (await res.json())[0]?.data;
    if (!data?.models) throw new Error();
  } else {
    const res = await fetch('/api/lc/', { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error();
    data = await res.json();
  }
} catch {
  app.className = 'boot';
  app.innerHTML = '<p class="err">Não foi possível carregar a página agora. Tente de novo em instantes.</p>';
  throw new Error('sem dados');
}

const st = data.store;
document.title = `${st.name} · Conserto de iPhone`;
const waLink = text => (st.whatsapp ? `https://wa.me/${st.whatsapp}?text=${encodeURIComponent(text)}` : '');
const mapLink = st.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${st.address} ${st.name}`)}` : '';
const label = name => data.services.find(s => s.name === name)?.label || name;
const lowest = name => { const v = data.models.map(m => m.prices[name]).filter(Boolean).flatMap(p => [p.std, p.oled]).filter(x => x != null); return v.length ? Math.min(...v) : null; };
const top3 = ['Troca de tela', 'Troca de bateria', 'Troca de vidro traseiro'].filter(s => lowest(s) != null);
const state = { model: '', svc: '' };

app.className = '';
app.innerHTML = `
  <header class="top">
    <div class="brand">${cellLogoSvg(st.name, { cls: 'logo' })}<div><b>${esc(st.name)}</b>${st.tagline ? `<span>${esc(st.tagline)}</span>` : ''}</div></div>
    ${st.whatsapp ? `<a class="btn-wa sm" href="${esc(waLink('Olá! Vim pelo site do ' + st.name + '.'))}" target="_blank" rel="noopener">${WA_SVG}WhatsApp</a>` : ''}
  </header>
  <main>
    <section class="hero">
      <h1>Quanto custa consertar o seu <em>iPhone?</em></h1>
      <p>Escolha o modelo e veja o valor na hora.${data.warranty_days ? ` Todos os consertos com <b>${data.warranty_days} dias de garantia</b>.` : ''}</p>
      ${top3.length ? `<div class="chips">${top3.map(s => `<span>${icon(svcIcon(s))}${esc(label(s))} <small>a partir de</small> <b>${brl(lowest(s))}</b></span>`).join('')}</div>` : ''}
    </section>

    <section class="card finder" id="preco">
      <h2>${icon('search')}Veja o valor do seu conserto</h2>
      <label class="field"><span>1. Qual é o seu iPhone?</span>
        <select id="model"><option value="">Escolha o modelo</option>${data.models.map(m => `<option>${esc(m.model)}</option>`).join('')}</select>
      </label>
      <div class="field"><span>2. O que precisa consertar?</span><div class="svcs" id="svcs"><p class="hint">Escolha o modelo primeiro.</p></div></div>
      <div id="result" aria-live="polite"></div>
    </section>

    ${SITE ? '' : `<section class="card">
      <h2>${icon('bell')}Acompanhe seu conserto</h2>
      <p class="muted">Cole o link ou o código que você recebeu no WhatsApp quando deixou o aparelho.</p>
      <form class="track" id="track"><input id="code" placeholder="Link ou código da ordem de serviço" autocomplete="off" autocapitalize="none"><button class="btn">Ver</button></form>
      <p class="err small" id="trackErr" hidden>Não reconheci esse código. Confira o link que você recebeu.</p>
    </section>`}

    <section class="perks">
      ${data.warranty_days ? `<div>${icon('shield')}<b>Garantia de ${data.warranty_days} dias</b><small>em todos os consertos</small></div>` : ''}
      <div>${icon('bell')}<b>Aviso no WhatsApp</b><small>quando o seu iPhone ficar pronto</small></div>
      <div>${icon('pix')}<b>Pix ou dinheiro</b><small>cartão: consulte as condições</small></div>
    </section>

    <section class="card info">
      <h2>${icon('pin')}Onde estamos</h2>
      ${st.address ? `<a class="line" href="${esc(mapLink)}" target="_blank" rel="noopener">${icon('pin')}<span>${esc(st.address)}<small>abrir no mapa</small></span></a>` : ''}
      ${st.hours ? `<div class="line">${icon('clock')}<span>${esc(st.hours)}</span></div>` : ''}
      ${st.phone ? `<a class="line" href="${esc(waLink('Olá! Vim pelo site do ' + st.name + '.'))}" target="_blank" rel="noopener">${WA_SVG}<span>${esc(st.phone)}<small>WhatsApp</small></span></a>` : ''}
      ${st.instagram ? `<a class="line" href="https://instagram.com/${encodeURIComponent(st.instagram)}" target="_blank" rel="noopener">${icon('ig')}<span>@${esc(st.instagram)}<small>Instagram</small></span></a>` : ''}
    </section>
  </main>
  <footer class="foot">Valores no Pix ou dinheiro, sujeitos a alteração. O valor final é confirmado na avaliação do aparelho.<br>${esc(st.name)}</footer>`;

const $ = s => app.querySelector(s);
const svcsBox = $('#svcs');
const result = $('#result');

function renderServices() {
  const m = data.models.find(x => x.model === state.model);
  if (!m) { svcsBox.innerHTML = '<p class="hint">Escolha o modelo primeiro.</p>'; result.innerHTML = ''; return; }
  const list = data.services.filter(s => m.prices[s.name]);
  if (!list.some(s => s.name === state.svc)) state.svc = '';
  svcsBox.innerHTML = list.map(s => `<button type="button" class="svc ${s.name === state.svc ? 'on' : ''}" data-svc="${esc(s.name)}">${icon(svcIcon(s.name))}${esc(s.label)}</button>`).join('')
    + `<a class="svc ghost" href="${esc(waLink(`Olá! Vim pelo site. Tenho um ${state.model} e queria tirar uma dúvida.`))}" target="_blank" rel="noopener">${WA_SVG}Tirar uma dúvida</a>`;
  renderResult();
}

function renderResult() {
  const m = data.models.find(x => x.model === state.model);
  const p = m?.prices[state.svc];
  if (!p) { result.innerHTML = ''; return; }
  const opts = state.svc === 'Troca de tela' && p.std != null && p.oled != null
    ? [['Tela padrão', p.std], ['Tela OLED', p.oled]]
    : [[label(state.svc), p.std ?? p.oled]];
  const msg = `Olá! Vim pelo site. Quero fazer: ${state.model}, ${label(state.svc).toLowerCase()}.`;
  result.innerHTML = `<div class="quote">
      <div class="q-head">${esc(state.model)} · ${esc(label(state.svc))}</div>
      <div class="q-opts">${opts.map(([t, v]) => `<div><small>${esc(t)} · a partir de</small><b>${brl(v)}</b></div>`).join('')}</div>
      ${data.warranty_days ? `<p class="q-note">${icon('shield')}Garantia de ${data.warranty_days} dias · Pix ou dinheiro</p>` : ''}
      ${st.whatsapp ? `<a class="btn-wa" href="${esc(waLink(msg))}" target="_blank" rel="noopener">${WA_SVG}Agendar pelo WhatsApp</a>` : ''}
    </div>
    <form class="order" id="order" novalidate>
      <h3>Ou deixe seu pedido</h3>
      <p class="muted">Preencha e a gente te chama no WhatsApp para combinar.</p>
      ${opts.length > 1 ? `<label class="field"><span>Qual tela?</span><select name="opt">${opts.map(([t, v], i) => `<option value="${i}">${esc(t)} · a partir de ${brl(v)}</option>`).join('')}</select></label>` : ''}
      <label class="field"><span>Seu nome</span><input name="name" maxlength="80" autocomplete="name" required></label>
      <label class="field"><span>Seu WhatsApp (com DDD)</span><input name="phone" maxlength="30" inputmode="tel" autocomplete="tel" placeholder="(21) 90000-0000" required></label>
      <label class="field"><span>Quando quer trazer o aparelho? <small>(opcional)</small></span><input name="date" type="date" min="${today()}" max="${today(120)}"></label>
      <label class="field"><span>Algum detalhe? <small>(opcional)</small></span><textarea name="notes" maxlength="500" rows="2" placeholder="Ex.: a tela está trincada no canto e o touch falha"></textarea></label>
      <input name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
      <p class="err small" id="orderErr" hidden></p>
      <button class="btn wide" type="submit">Enviar pedido</button>
    </form>`;
  const form = result.querySelector('#order');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(form);
    const opt = opts[Number(fd.get('opt') || 0)];
    const body = {
      name: String(fd.get('name') || '').trim(), phone: String(fd.get('phone') || '').trim(), model: state.model, service: state.svc,
      option_label: opt[0], price: opt[1], preferred_date: fd.get('date') || null, notes: String(fd.get('notes') || '').trim() || null,
    };
    const err = form.querySelector('#orderErr');
    const digits = body.phone.replace(/\D/g, '');
    if (body.name.length < 2) { err.textContent = 'Escreva o seu nome.'; err.hidden = false; return; }
    if (digits.length < 10 || digits.length > 13) { err.textContent = 'Escreva o WhatsApp com o DDD. Ex.: (21) 90000-0000'; err.hidden = false; return; }
    err.hidden = true;
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true; btn.textContent = 'Enviando...';
    try {
      if (!fd.get('website')) await sendOrder(body); // campo escondido preenchido = robô de spam: finge que enviou
      form.outerHTML = `<div class="sent">${icon('shield')}<div><b>Pedido enviado!</b><p>Obrigado, ${esc(body.name.split(' ')[0])}. Vamos te chamar no WhatsApp ${esc(body.phone)} para combinar.${st.address ? ` Endereço: ${esc(st.address)}.` : ''}</p></div></div>`;
    } catch (ex) {
      err.textContent = ex.message || 'Não foi possível enviar agora. Tente de novo ou chame no WhatsApp.'; err.hidden = false;
      btn.disabled = false; btn.textContent = 'Enviar pedido';
    }
  });
}

function today(plus = 0) {
  const d = new Date(); d.setDate(d.getDate() + plus);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function sendOrder(body) {
  const res = SITE
    ? await fetch(`${SITE.url}/rest/v1/site_requests`, { method: 'POST', headers: { apikey: SITE.key, 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify(body) })
    : await fetch('/api/lc/pedido', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'gestao-bebidas' }, body: JSON.stringify(body) });
  if (res.ok) return;
  let msg = '';
  try { msg = (await res.json()).error || ''; } catch { /* sem corpo */ }
  throw new Error(msg || 'Não foi possível enviar agora. Tente de novo ou chame no WhatsApp.');
}

$('#model').addEventListener('change', e => { state.model = e.target.value; renderServices(); });
svcsBox.addEventListener('click', e => {
  const b = e.target.closest('[data-svc]');
  if (!b) return;
  state.svc = b.dataset.svc;
  svcsBox.querySelectorAll('[data-svc]').forEach(x => x.classList.toggle('on', x === b));
  renderResult();
  result.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
});
$('#track')?.addEventListener('submit', e => {
  e.preventDefault();
  const v = $('#code').value.trim();
  const tok = (v.match(/(?:\/os\/|[?&]t=)([A-Za-z0-9_-]{8,40})/) || v.match(/^([A-Za-z0-9_-]{8,40})$/) || [])[1];
  $('#trackErr').hidden = !!tok;
  if (tok) location.href = `/acompanhar/?t=${encodeURIComponent(tok)}`;
});
