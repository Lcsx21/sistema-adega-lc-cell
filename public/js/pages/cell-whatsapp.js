// Robô do WhatsApp do LC Cell: simulador (teste como se fosse o cliente), configuração e conversas.
import { api } from '../api.js';
import { icon } from '../icons.js';
import { $, datetime, esc, openModal, submitting, toast, toastError } from '../ui.js';

/** Texto do WhatsApp -> HTML: *negrito*, _itálico_ e quebras de linha (sempre escapado antes). */
const waHtml = t => esc(t).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/(^|\s)_([^_\n]+)_/g, '$1<i>$2</i>').replace(/\n/g, '<br>');

export default async function cellWhatsapp(el, ctx) {
  const canCfg = ctx.can('repairs.config');
  const dis = canCfg ? '' : 'disabled';
  const [cfg, convs] = await Promise.all([api.get('/api/whatsapp/config'), api.get('/api/whatsapp/conversations')]);

  el.innerHTML = `
    <div class="wa-grid">
      <section class="panel">
        <div class="panel-head"><h2>Teste o robô</h2><span class="sub">escreva como se fosse o cliente</span></div>
        <div class="panel-body">
          <div class="wa-chat" id="waChat"><p class="wa-hint">Mande um "oi" ou algo como <i>quanto é a tela do 13 Pro Max?</i></p></div>
          <form class="wa-send" id="waForm">
            <input id="waText" maxlength="1000" placeholder="Mensagem do cliente" autocomplete="off">
            <button class="btn primary" type="submit">${icon('send')}Enviar</button>
          </form>
          <div class="row end" style="margin-top:8px"><button class="btn ghost sm" id="waReset">${icon('history')}Recomeçar a conversa</button></div>
          <p class="faint" style="margin:10px 0 0">Os valores saem da <a href="#/servicos?precos">tabela de preços</a> (o valor a cobrar no Pix, arredondado para cima de R$ 5 em R$ 5, igual às imagens do Instagram). O robô nunca mostra o custo da peça nem o fornecedor.</p>
        </div>
      </section>
      <div class="grid">
        <section class="panel">
          <div class="panel-head"><h2>Configuração</h2></div>
          <div class="panel-body grid">
            <label class="field"><span>Número do robô (WhatsApp)</span><input id="waNumber" maxlength="30" inputmode="tel" value="${esc(cfg.number)}" placeholder="(21) 90000-0000" ${dis}></label>
            <div class="field"><span>Consertos oferecidos aos clientes</span>
              <div class="wa-offer">${cfg.services.map(n => `<label class="check"><input type="checkbox" data-offer value="${esc(n)}" ${!cfg.offered.length || cfg.offered.includes(n) ? 'checked' : ''} ${dis}>${esc(n === 'Troca de vidro traseiro' ? 'Troca de traseira' : n)}</label>`).join('')}</div>
              <small>Vale para o robô e para a página do cliente. Se pedirem outro conserto, o robô diz que a loja não faz. Ordens de serviço e calculadora continuam com todos.</small></div>
            <label class="field"><span>Mensagem de boas-vindas</span><textarea id="waGreeting" rows="2" maxlength="400" placeholder="${esc(cfg.defaults.greeting)}" ${dis}>${esc(cfg.greeting)}</textarea><small>Em branco, usa o texto de exemplo. Use {loja}, {slogan} e {endereco}.</small></label>
            <label class="field"><span>Mensagem ao chamar o técnico</span><textarea id="waHandoff" rows="2" maxlength="400" placeholder="${esc(cfg.defaults.handoff)}" ${dis}>${esc(cfg.handoff)}</textarea><small>Depois dela o robô fica quieto por 12 horas naquela conversa, para você atender.</small></label>
            ${canCfg ? `<div class="row end"><button class="btn primary" id="waSave">${icon('save')}Salvar</button></div>` : ''}
          </div>
        </section>
        <section class="panel">
          <div class="panel-head"><h2>Ligação com o WhatsApp</h2><span class="tag">${cfg.connected ? 'conectado' : 'ainda não conectado'}</span></div>
          <div class="panel-body">
            <p style="margin-top:0">O robô já responde aqui no teste. Para ele responder no WhatsApp de verdade, ele é ligado pela API oficial do WhatsApp (Meta), assim o número não corre risco de bloqueio:</p>
            <ol class="wa-steps">
              <li>Instale o <b>WhatsApp Business</b> no celular com o número ${esc(cfg.number || 'do robô')} e deixe o perfil da loja pronto (nome, foto, endereço).</li>
              <li>Crie a conta no <b>Meta Business</b> (business.facebook.com) e um aplicativo em developers.facebook.com com o produto WhatsApp.</li>
              <li>Ligue o número ao aplicativo. As chaves são coladas aqui no sistema, nunca enviadas por mensagem.</li>
              <li>O sistema precisa de um endereço público na internet (o mesmo do link do catálogo) para receber as mensagens.</li>
            </ol>
          </div>
        </section>
      </div>
    </div>
    <section class="panel">
      <div class="panel-head"><h2>Conversas</h2><span class="sub">clientes que falaram com o robô</span></div>
      <div class="panel-body" id="waConvs"></div>
    </section>`;

  const chat = $('#waChat', el);
  const bubble = (dir, text) => {
    $('.wa-hint', chat)?.remove();
    chat.insertAdjacentHTML('beforeend', `<div class="wa-msg ${dir}">${waHtml(text)}</div>`);
    chat.scrollTop = chat.scrollHeight;
  };
  $('#waForm', el).addEventListener('submit', async e => {
    e.preventDefault();
    const input = $('#waText', el);
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    bubble('in', text);
    try {
      const r = await api.post('/api/whatsapp/simulate', { text });
      if (!r.replies.length) bubble('note', 'O robô ficou quieto: a conversa está com o técnico. Mande "menu" para voltar ao robô.');
      r.replies.forEach(t => bubble('out', t));
    } catch (err) { toastError(err); }
    input.focus();
  });
  $('#waReset', el).addEventListener('click', async () => {
    try {
      await api.post('/api/whatsapp/simulate/reset', {});
      chat.innerHTML = '<p class="wa-hint">Conversa zerada. Mande um "oi" para começar de novo.</p>';
    } catch (err) { toastError(err); }
  });
  $('#waSave', el)?.addEventListener('click', e => submitting(e.currentTarget, async () => {
    try {
      await api.put('/api/whatsapp/config', { offered: [...el.querySelectorAll('[data-offer]:checked')].map(i => i.value), number: $('#waNumber', el).value, greeting: $('#waGreeting', el).value, handoff: $('#waHandoff', el).value });
      toast('Robô do WhatsApp salvo.');
    } catch (err) { toastError(err); }
  }));

  const box = $('#waConvs', el);
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  box.innerHTML = convs.length ? `<div class="wa-convs">${convs.map(c => `
      <button class="wa-conv" data-phone="${esc(c.phone)}"><b>${esc(c.name || c.phone)}</b>
        ${c.human_until && c.human_until > now ? '<span class="tag warn">com o técnico</span>' : ''}
        <span class="faint">${datetime(c.updated_at)}</span><small>${esc((c.last || '').slice(0, 90))}</small></button>`).join('')}</div>`
    : '<p class="faint" style="margin:0">Nenhuma conversa ainda. Elas aparecem aqui quando o robô estiver ligado ao WhatsApp. (Os testes acima não entram nesta lista.)</p>';
  box.addEventListener('click', async e => {
    const b = e.target.closest('[data-phone]');
    if (!b) return;
    try {
      const c = await api.get(`/api/whatsapp/conversations/${encodeURIComponent(b.dataset.phone)}`);
      const m = openModal({
        title: c.name || c.phone,
        body: `<div class="wa-chat tall">${c.messages.map(x => `<div class="wa-msg ${x.dir}">${waHtml(x.body)}<small>${datetime(x.created_at)}</small></div>`).join('')}</div>`,
        foot: ctx.can('repairs.edit') && c.human_until ? `<button class="btn primary" data-back>${icon('chat')}Devolver para o robô</button>` : '',
      });
      m.el.querySelector('[data-back]')?.addEventListener('click', async () => {
        try { await api.post(`/api/whatsapp/conversations/${encodeURIComponent(c.phone)}/bot`, {}); toast('O robô volta a responder esse cliente.'); m.close(); } catch (err) { toastError(err); }
      });
    } catch (err) { toastError(err); }
  });
}
