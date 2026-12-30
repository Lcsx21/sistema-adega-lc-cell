// Página do cliente: acompanha a ordem de serviço do LC Cell pelo link que recebeu (código secreto).
import { cellLogoSvg } from '/js/brand.js';

const app = document.getElementById('app');
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = v => brl.format(Number(v) || 0);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const date = s => (s ? String(s).slice(0, 10).split('-').reverse().join('/') : '');
const datetime = s => (s ? `${date(s)} às ${String(s).slice(11, 16)}` : '');

const token = (location.pathname.match(/\/os\/([A-Za-z0-9_-]{8,40})/) || [])[1] || new URLSearchParams(location.search).get('t') || '';

const I = {
  inbox: '<path d="M4 13h4l1.5 3h5L16 13h4"/><path d="M5.5 5h13L20 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-5z"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  wrench: '<path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L4 17l3 3 5.2-5.2a4 4 0 0 0 5.3-5.3l-2.6 2.6-2.4-.6-.6-2.4z"/>',
  bag: '<path d="M5 8h14l-1.2 11.2A2 2 0 0 1 15.8 21H8.2a2 2 0 0 1-2-1.8z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
  hand: '<path d="M7 11V6.5a1.5 1.5 0 0 1 3 0V11m0-1V5a1.5 1.5 0 0 1 3 0v5m0 0V6.5a1.5 1.5 0 0 1 3 0V13"/><path d="M16 9.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-.5A6.5 6.5 0 0 1 6 17.6L4 14a1.5 1.5 0 0 1 2.6-1.5L7 13"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  shield: '<path d="M12 2.5 4.5 5.3v6.2c0 4.6 3.1 8.6 7.5 10 4.4-1.4 7.5-5.4 7.5-10V5.3z"/><path d="m8.6 12.1 2.4 2.4 4.6-4.8"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 18.5h2"/>',
  wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/><path d="M9.2 8.6c.3-.6.7-.6 1-.6h.5c.2 0 .4.1.5.4l.7 1.6c.1.3 0 .5-.1.7l-.5.6c.6 1.2 1.6 2.2 2.8 2.8l.6-.5c.2-.2.5-.2.7-.1l1.6.7c.3.1.4.3.4.5v.5c0 .3 0 .7-.6 1-.7.4-1.9.6-3.6-.3a10 10 0 0 1-3.9-3.9c-.8-1.7-.6-2.9-.1-3.4z"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  ig: '<rect x="4" y="4" width="16" height="16" rx="5"/><circle cx="12" cy="12" r="3.6"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 5v6h-6"/>',
};
const icon = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[n]}</svg>`;
const STEP_ICON = { orcamento: 'inbox', aprovado: 'hand', em_conserto: 'wrench', pronto: 'bag', entregue: 'check' };

function headline(o, st) {
  const who = o.first_name ? `, ${esc(o.first_name)}` : '';
  switch (o.status) {
    case 'orcamento': return [`Olá${who}!`, o.quick ? 'Recebemos seu aparelho.' : 'Recebemos seu aparelho e o orçamento está pronto. Estamos aguardando a sua aprovação.'];
    case 'aprovado': return [`Olá${who}!`, 'Orçamento aprovado. O conserto do seu aparelho vai começar em breve.'];
    case 'em_conserto': return [`Olá${who}!`, 'Seu aparelho está em conserto agora. Avisamos assim que ficar pronto.'];
    case 'pronto': return [`Boa notícia${who}!`, `Seu aparelho está pronto. Pode vir buscar${st.address ? ` na ${esc(st.address)}` : ''}.`];
    case 'entregue': return [`Obrigado${who}!`, `Aparelho entregue em ${date(o.delivered_at)}. Conte com a gente!`];
    default: return [`Olá${who}.`, 'Esta ordem de serviço foi cancelada. Qualquer dúvida, fale com a gente.'];
  }
}

function render(d) {
  const { store: st, os: o } = d;
  document.title = `OS ${o.number} · ${st.name}`;
  const [h1, sub] = headline(o, st);
  const idx = o.steps.findIndex(s => s.key === o.status);
  const canceled = o.status === 'cancelado';
  const when = { orcamento: o.created_at, pronto: o.ready_at, entregue: o.delivered_at };
  const waText = `Olá, ${st.name}! Sobre a minha ordem de serviço ${o.number} (${o.device_model}):`;
  app.className = '';
  app.innerHTML = `
    <header class="top">
      <div class="brand">${cellLogoSvg(st.name, { cls: 'logo' })}<div><b>${esc(st.name)}</b>${st.tagline ? `<span>${esc(st.tagline)}</span>` : ''}</div></div>
      <div class="osno"><small>Ordem de serviço</small><b>${esc(o.number)}</b></div>
    </header>
    <main>
      <section class="hero s-${esc(o.status)}">
        <span class="pill">${icon(canceled ? 'x' : STEP_ICON[o.status] || 'inbox')}${esc(o.status_label)}</span>
        <h1>${h1}</h1>
        <p>${sub}</p>
        ${o.status === 'pronto' ? `<div class="due">Valor a pagar na retirada <b>${money(o.total)}</b></div>` : ''}
      </section>

      ${canceled ? '' : `<ol class="steps">${o.steps.map((s, i) => `<li class="${i < idx ? 'done' : i === idx ? 'now' : ''}">
        <span class="dot">${i < idx ? icon('check') : icon(STEP_ICON[s.key])}</span>
        <div><b>${esc(s.label)}</b>${when[s.key] && i <= idx ? `<small>${datetime(when[s.key])}</small>` : ''}</div></li>`).join('')}</ol>`}

      <section class="card">
        <h2>${icon('phone')}Aparelho</h2>
        <dl>
          <div><dt>Modelo</dt><dd>${esc(o.device_model)}${o.device_color ? ` · ${esc(o.device_color)}` : ''}</dd></div>
          ${o.defect ? `<div><dt>Defeito relatado</dt><dd>${esc(o.defect)}</dd></div>` : ''}
          <div><dt>Entrada</dt><dd>${datetime(o.created_at)}</dd></div>
        </dl>
      </section>

      <section class="card">
        <h2>${icon('wrench')}Serviços</h2>
        <div class="items">${o.items.map(i => `<div class="it"><div><b>${esc(i.description)}</b>${i.warranty_days ? `<small>garantia de ${i.warranty_days} dias</small>` : ''}</div><span>${money(i.price)}</span></div>`).join('')}</div>
        ${o.discount ? `<div class="row"><span>Desconto</span><span>-${money(o.discount)}</span></div>` : ''}
        <div class="row total"><span>Total</span><b>${money(o.total)}</b></div>
        ${o.paid != null ? `<div class="row paid"><span>Pago${o.payment ? ` · ${esc(o.payment)}` : ''}</span><b>${money(o.paid)}</b></div>` : ''}
      </section>

      ${o.warranty_days && !canceled ? `<section class="card warranty">
        ${icon('shield', 'big')}
        <div><b>${o.warranty_until ? `Garantia até ${date(o.warranty_until)}` : `Garantia de ${o.warranty_days} dias`}</b>
        <span>${o.warranty_until ? `${o.warranty_days} dias a partir da entrega` : 'contados a partir da entrega do aparelho'}</span>
        ${st.terms ? `<p>${esc(st.terms)}</p>` : ''}</div>
      </section>` : ''}

      <section class="contact">
        ${st.whatsapp ? `<a class="btn-wa" href="https://wa.me/${esc(st.whatsapp)}?text=${encodeURIComponent(waText)}" target="_blank" rel="noopener">${icon('wa')}Falar com a ${esc(st.name)}</a>` : ''}
        <div class="links">
          ${st.address ? `<span>${icon('pin')}${esc(st.address)}</span>` : ''}
          ${st.instagram ? `<a href="https://instagram.com/${esc(st.instagram)}" target="_blank" rel="noopener">${icon('ig')}@${esc(st.instagram)}</a>` : ''}
        </div>
      </section>
      <p class="upd">Atualizado em ${datetime(o.updated_at)} · <button id="reload">${icon('refresh')}Atualizar</button></p>
    </main>`;
  document.getElementById('reload').addEventListener('click', () => load(true));
}

function fail(msg) {
  app.className = '';
  app.innerHTML = `<main class="fail"><h1>Ordem de serviço não encontrada</h1><p>${esc(msg)}</p></main>`;
}

let last = '';
async function load(manual = false) {
  if (!token) { fail('O link está incompleto. Confira a mensagem que você recebeu.'); return; }
  try {
    const res = await fetch(`/api/os/${encodeURIComponent(token)}`, { cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { fail(data.error || 'Confira o link que você recebeu.'); return; }
    const sig = JSON.stringify(data);
    if (sig !== last || manual) { last = sig; render(data); }
  } catch {
    if (!last) fail('Sem conexão com a internet. Tente de novo em instantes.');
  }
}
load();
setInterval(() => { if (document.visibilityState === 'visible') load(); }, 60e3);
