// Pedidos da página do cliente do LC Cell (site online pelo Supabase, ou página local).
import { api } from '../api.js';
import { icon } from '../icons.js';
import { $, date, datetime, esc, money, submitting, toast, toastError } from '../ui.js';

const TABS = [['novo', 'Novos'], ['atendido', 'Atendidos'], ['descartado', 'Descartados'], ['', 'Todos']];
const LABEL = { 'Troca de vidro traseiro': 'Troca de traseira' };
const waDigits = v => { const d = String(v || '').replace(/\D/g, ''); return d.length === 10 || d.length === 11 ? `55${d}` : d; };

export default async function cellSite(el, ctx) {
  let tab = 'novo';
  const [services, cfg] = await Promise.all([api.get('/api/repairs/services'), api.get('/api/repairs/config')]);
  const canEdit = ctx.can('repairs.edit');

  el.innerHTML = `
    <section class="panel">
      <div class="panel-head"><h2>Página online</h2><span class="sub" id="siteSub"></span>
        <div class="row" style="margin-left:auto;gap:8px"><button class="btn ghost sm" id="siteSync">${icon('history')}Buscar agora</button></div></div>
      <div class="panel-body grid" id="siteInfo"></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Pedidos</h2><div class="seg" id="siteTabs">${TABS.map(([k, l]) => `<button class="seg-btn ${k === tab ? 'on' : ''}" data-tab="${k}">${l}<span data-count="${k}"></span></button>`).join('')}</div></div>
      <div class="panel-body" id="siteList"></div>
    </section>`;

  async function load() {
    const data = await api.get(`/api/site/requests${tab ? `?status=${tab}` : ''}`);
    const s = data.site;
    const total = Object.values(data.counts).reduce((a, b) => a + b, 0);
    el.querySelectorAll('[data-count]').forEach(b => { const n = b.dataset.count ? data.counts[b.dataset.count] || 0 : total; b.textContent = n ? ` ${n}` : ''; });
    $('#siteSub', el).textContent = !s.configured ? 'não ligada' : s.last_error ? 'com problema' : s.last_sync ? `buscou pela última vez ${datetime(s.last_sync)}` : 'aguardando a primeira busca';
    $('#siteInfo', el).innerHTML = `
      ${s.public_url ? `<p style="margin:0">Endereço da página: <a href="${esc(s.public_url)}" target="_blank" rel="noopener">${esc(s.public_url)}</a> · use na bio do Instagram.</p>` : '<p class="faint" style="margin:0">O endereço da página online ainda não foi informado.</p>'}
      ${s.last_error ? `<p class="neg" style="margin:0">${icon('alert')} ${esc(s.last_error)}</p>` : ''}
      <p class="faint" style="margin:0">Com o sistema aberto, ele envia a tabela de preços para a página e busca os pedidos a cada minuto. Se o computador ficar desligado, a página continua no ar e os pedidos esperam aqui na próxima vez que o sistema abrir.</p>
      ${ctx.can('repairs.config') ? `<div class="row" style="gap:8px;align-items:flex-end;max-width:640px"><label class="field" style="flex:1;margin:0"><span>Endereço da página online</span><input id="siteUrl" maxlength="200" value="${esc(s.public_url)}" placeholder="https://..."></label><button class="btn" id="siteUrlSave">${icon('save')}Salvar</button></div>` : ''}`;
    $('#siteUrlSave', el)?.addEventListener('click', e => submitting(e.currentTarget, async () => {
      try { await api.put('/api/site/config', { public_url: $('#siteUrl', el).value.trim() }); toast('Endereço salvo.'); load(); } catch (err) { toastError(err); }
    }));
    const box = $('#siteList', el);
    if (!data.items.length) {
      box.innerHTML = `<p class="faint" style="margin:0">${tab === 'novo' ? 'Nenhum pedido novo. Quando um cliente enviar pela página, ele aparece aqui e o sino avisa.' : 'Nada por aqui.'}</p>`;
      return;
    }
    box.innerHTML = `<div class="req-list">${data.items.map(r => {
      const svc = LABEL[r.service] || r.service;
      const msg = `Olá ${r.name.split(' ')[0]}! Aqui é da ${cfg.cell_name || 'LC Cell'}. Recebemos seu pedido de ${svc.toLowerCase()} do ${r.model}${r.option_label && r.option_label !== svc ? ` (${r.option_label.toLowerCase()})` : ''}.${r.preferred_date ? ` Você indicou o dia ${date(r.preferred_date)} para trazer o aparelho.` : ''} `;
      return `<article class="req ${r.status}" data-id="${r.id}">
        <div class="req-main">
          <b>${esc(r.name)}</b> <span class="tag ${r.status === 'novo' ? 'info' : r.status === 'atendido' ? 'pos' : 'muted'}">${r.status}</span>
          <div class="req-what">${esc(r.model)} · ${esc(svc)}${r.option_label && r.option_label !== svc ? ` · ${esc(r.option_label)}` : ''}${r.price != null ? ` · <b>${money(r.price)}</b> <small class="faint">(valor da página)</small>` : ''}</div>
          <div class="faint">${esc(r.phone)}${r.preferred_date ? ` · quer trazer em <b>${date(r.preferred_date)}</b>` : ''} · enviado ${datetime(r.sent_at)}${r.source === 'local' ? ' · página local' : ''}</div>
          ${r.notes ? `<p class="req-notes">${esc(r.notes)}</p>` : ''}
        </div>
        <div class="req-acts">
          <a class="btn primary sm" href="https://wa.me/${waDigits(r.phone)}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">${icon('chat')}Responder no WhatsApp</a>
          <button class="btn ghost sm" data-calc>${icon('calc')}Abrir na calculadora</button>
          ${canEdit ? (r.status === 'novo'
            ? `<button class="btn ghost sm" data-st="atendido">${icon('check')}Atendido</button><button class="btn ghost sm" data-st="descartado">${icon('ban')}Descartar</button>`
            : `<button class="btn ghost sm" data-st="novo">${icon('history')}Voltar para novos</button>`) : ''}
        </div>
      </article>`;
    }).join('')}</div>`;
    box.querySelectorAll('.req').forEach(card => {
      const r = data.items.find(x => String(x.id) === card.dataset.id);
      card.querySelector('[data-calc]')?.addEventListener('click', () => {
        const s = services.find(x => x.name === r.service);
        sessionStorage.setItem('gb.calcDraft', JSON.stringify({ device_model: r.model, items: [{ service_id: s?.id ?? null, description: s?.name || r.service, part_cost: '', labor: '', warranty_days: '' }] }));
        ctx.navigate('calculadora');
      });
      card.querySelectorAll('[data-st]').forEach(b => b.addEventListener('click', () => submitting(b, async () => {
        try { await api.put(`/api/site/requests/${r.id}`, { status: b.dataset.st }); toast(b.dataset.st === 'novo' ? 'Pedido voltou para novos.' : `Pedido marcado como ${b.dataset.st}.`); load(); } catch (err) { toastError(err); }
      })));
    });
  }

  $('#siteTabs', el).addEventListener('click', e => {
    const b = e.target.closest('[data-tab]');
    if (!b) return;
    tab = b.dataset.tab;
    el.querySelectorAll('#siteTabs .seg-btn').forEach(x => x.classList.toggle('on', x === b));
    load().catch(toastError);
  });
  $('#siteSync', el).addEventListener('click', e => submitting(e.currentTarget, async () => {
    try {
      const r = await api.post('/api/site/sync', {});
      if (r.skipped) toast(r.msg, 'error');
      else if (!r.ok) toast(r.msg || 'Não foi possível falar com a página online.', 'error');
      else toast(r.imported ? `${r.imported} pedido(s) novo(s).` : 'Tudo em dia: nenhum pedido novo.');
      await load();
    } catch (err) { toastError(err); }
  }));
  await load();
}
