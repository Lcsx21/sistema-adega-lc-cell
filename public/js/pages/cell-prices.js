// LC Cell: tabela de preços por aparelho. Custo da peça pesquisado no fornecedor + mão de obra
// (pela regra do serviço: % da peça, nunca abaixo do mínimo) = quanto cobrar.
import { api } from '../api.js';
import { icon } from '../icons.js';
import { MODELS, cardTable, modelsDatalist } from '../cell.js';
import { $, confirmDialog, date, datetime, debounce, esc, money, openModal, submitting, toast, toastError } from '../ui.js';

const modelRank = m => { const i = MODELS.indexOf(m); return i < 0 ? 999 : i; };

export async function mountPrices(el, ctx, { cfg, getServices }) {
  const canCfg = ctx.can('repairs.config');
  const showCost = ctx.can('costs.view');
  const f = { model: '', service_id: '', q: '', bot: '', sup: '' };
  let rows = [];
  let bot = null;
  let poll = null;

  el.innerHTML = `
    <div class="panel-head"><h2>Tabela de preços por aparelho</h2><span class="sub">peça pesquisada no fornecedor + sua mão de obra = quanto cobrar</span></div>
    <div class="panel-body bot-wrap" data-bot></div>
    <div class="panel-body"><div class="filters">
      <label class="field"><span>Aparelho</span><select data-pf="model"><option value="">Todos</option></select></label>
      <label class="field"><span>Serviço</span><select data-pf="service_id"><option value="">Todos</option></select></label>
      <label class="field"><span>Fornecedor</span><select data-pf="sup"></select></label>
      <label class="field"><span>Situação</span><select data-pf="bot"><option value="">Todas</option><option value="mudou">Preço mudou</option><option value="revisar">Para revisar</option><option value="esgotado">Esgotada no fornecedor</option><option value="erro">Robô não conseguiu ler</option><option value="sem">Sem link</option><option value="ml">Mais barata no Mercado Livre</option></select></label>
      <label class="field search"><span>Pesquisar</span><input data-pf="q" placeholder="Qualidade, fornecedor…"></label>
      ${canCfg ? `<button class="btn primary" data-new style="align-self:end">${icon('plus')}Adicionar preço</button>` : ''}
    </div></div>
    <div class="panel-body flush table-wrap" data-table></div>
    <div class="panel-body"><p class="muted mono-sm" data-foot></p></div>`;

  const fill = () => {
    const models = [...new Set(rows.map(r => r.model))].sort((a, b) => modelRank(a) - modelRank(b) || a.localeCompare(b));
    const svcs = [...new Map(rows.map(r => [r.service_id, r.service])).entries()];
    el.querySelector('[data-pf="model"]').innerHTML = `<option value="">Todos (${models.length})</option>${models.map(m => `<option ${m === f.model ? 'selected' : ''}>${esc(m)}</option>`).join('')}`;
    const sups = [...rows.reduce((m, r) => m.set(r.supplier, (m.get(r.supplier) || 0) + 1), new Map())].sort((a, b) => a[0].localeCompare(b[0]));
    const nArch = rows.filter(r => r.archived).length;
    el.querySelector('[data-pf="sup"]').innerHTML = `<option value="">Em uso</option>${sups.filter(([s]) => !rows.find(r => r.supplier === s)?.archived).map(([s, n]) => `<option value="=${esc(s)}" ${f.sup === '=' + s ? 'selected' : ''}>${esc(s || '(sem fornecedor)')} (${n})</option>`).join('')}${nArch ? `<option value="*arch" ${f.sup === '*arch' ? 'selected' : ''}>Arquivados (${nArch})</option>` : ''}`;
    el.querySelector('[data-pf="service_id"]').innerHTML = `<option value="">Todos</option>${svcs.map(([id, n]) => `<option value="${id}" ${String(id) === f.service_id ? 'selected' : ''}>${esc(n)}</option>`).join('')}`;
  };
  const maxCard = price => { const t = cardTable(price, cfg); return t.length ? t[t.length - 1] : null; };

  function render() {
    const q = f.q.toLowerCase();
    const list = rows.filter(r => (f.sup === '*arch' ? r.archived : !r.archived && (!f.sup || r.supplier === f.sup.slice(1))) && (!f.model || r.model === f.model) && (!f.service_id || String(r.service_id) === f.service_id)
      && (!q || `${r.model} ${r.service} ${r.quality} ${r.supplier}`.toLowerCase().includes(q))
      && (!f.bot || (f.bot === 'esgotado' ? r.bot_available === 0 : f.bot === 'sem' ? !r.url : f.bot === 'ml' ? r.ml_min > 0 && r.ml_min < r.part_cost : r.bot_status === f.bot)))
      .sort((a, b) => modelRank(a.model) - modelRank(b.model) || a.service.localeCompare(b.service) || a.price - b.price);
    const cols = showCost ? 7 : 5;
    el.querySelector('[data-table]').innerHTML = `<table class="price-table">
      <thead><tr><th>Aparelho</th><th>Serviço / peça</th>${showCost ? '<th class="num">Peça</th><th class="num">Mão de obra (lucro)</th>' : ''}<th class="num">Cobrar (Pix)</th><th class="hide-sm">Fornecedor</th><th></th></tr></thead>
      <tbody>${list.length ? list.map(r => {
        const mc = maxCard(r.price);
        return `<tr data-id="${r.id}">
        <td data-label="Aparelho"><b>${esc(r.model)}</b></td>
        <td data-label="Serviço"><div class="cell-title">${esc(r.service)}</div>${r.quality ? `<div class="faint mono-sm">${esc(r.quality)}</div>` : ''}</td>
        ${showCost ? `<td class="num" data-label="Peça">${money(r.part_cost)}${r.bot_status === 'revisar' ? `<div class="pr-review">site: <b>${money(r.bot_price)}</b>${canCfg ? `<span><button class="link-btn" data-apply>aplicar</button> · <button class="link-btn" data-ignore>ignorar</button></span>` : ''}</div>` : ''}${mlLine(r)}</td><td class="num" data-label="Mão de obra">${money(r.labor)}</td>` : ''}
        <td class="num" data-label="Cobrar"><b class="pr-charge">${money(r.price)}</b>${mc ? `<div class="faint mono-sm">${mc.label}: ${money(mc.value)}</div>` : ''}</td>
        <td class="hide-sm" data-label="Fornecedor">${r.archived ? '<span class="tag">arquivado</span> ' : ''}${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.supplier || 'ver peça')}${icon('external')}</a>` : esc(r.supplier || '—')}${botLine(r)}</td>
        <td class="num keep nowrap" data-label="">
          <button class="btn ghost sm" data-calc title="Abrir na calculadora">${icon('calc')}<span class="hide-sm">Calcular</span></button>
          ${canCfg ? `<button class="btn ghost sm icon" data-edit aria-label="Editar" title="Editar">${icon('edit')}</button><button class="btn ghost sm icon" data-del aria-label="Excluir" title="Excluir">${icon('trash')}</button>` : ''}
        </td></tr>`;
      }).join('') : `<tr><td colspan="${cols}" class="empty">${rows.length ? 'Nenhum preço com esses filtros.' : 'Nenhum preço na tabela ainda.'}</td></tr>`}</tbody></table>`;
    const arch = [...new Set(rows.filter(r => r.archived).map(r => r.supplier || '(sem fornecedor)'))];
    const svc = getServices();
    const noMin = svc.filter(s => s.active && !s.labor).map(s => s.name);
    el.querySelector('[data-foot]').innerHTML = `${list.length} ${list.length === 1 ? 'preço' : 'preços'}. A mão de obra segue a regra de cada serviço na tabela de serviços, mais abaixo (% da peça, nunca abaixo do mínimo); mudou a regra, a tabela recalcula sozinha.
      Os preços das peças mudam: confira no link do fornecedor antes de fechar com o cliente.${arch.length && f.sup !== '*arch' ? ` Fornecedores arquivados (guardados, fora da tabela e do robô): ${esc(arch.join(', '))}${canCfg ? '; para voltar a usar, Configurar no robô' : ''}.` : ''}${noMin.length && canCfg ? ` <span class="amber">Sem mínimo de mão de obra: ${esc(noMin.join(', '))}.</span>` : ''}`;
  }

  // Situação de cada linha depois da conferência do robô
  function botLine(r) {
    const when = r.bot_checked_at ? datetime(r.bot_checked_at) : null;
    const hist = showCost ? ' data-hist role="button" tabindex="0" title="Ver histórico do preço"' : '';
    const esg = r.bot_available === 0 ? ' · <span class="neg">esgotada no fornecedor</span>' : '';
    if (!r.url) return `<div class="faint mono-sm">sem link: o robô não confere · pesquisado em ${date(r.checked_at)}</div>`;
    if (r.bot_status === 'ok') return `<div class="faint mono-sm pr-bot"${hist}>${icon('check')}conferido ${when}${esg}</div>`;
    if (r.bot_status === 'mudou') {
      const up = showCost && r.bot_msg ? r.part_cost > Number(String(r.bot_msg).replace(/[^\d,]/g, '').replace(',', '.')) : null;
      return `<div class="mono-sm pr-bot ${up === null ? '' : up ? 'neg' : 'pos'}"${hist}>${icon(up ? 'trendUp' : 'trendDown')}${up === null ? 'preço atualizado' : up ? 'subiu' : 'baixou'}${showCost && r.bot_msg ? ` (${esc(r.bot_msg)})` : ''} · ${when}${esg}</div>`;
    }
    if (r.bot_status === 'revisar') return `<div class="mono-sm pr-bot amber"${hist}>${icon('alert')}${esc(r.bot_msg || 'mudou muito: confira')}${esg}</div>`;
    if (r.bot_status === 'ignorado') return `<div class="faint mono-sm pr-bot"${hist}>${esc(r.bot_msg || 'preço do site ignorado')}</div>`;
    if (r.bot_status === 'erro') return `<div class="mono-sm pr-bot amber" title="${esc(r.bot_msg || '')}">${icon('alert')}robô: ${esc(r.bot_msg || 'não conseguiu ler')} · ${when}</div>`;
    return `<div class="faint mono-sm">pesquisado em ${date(r.checked_at)} · aguardando o robô</div>`;
  }

  // Referência do Mercado Livre embaixo do custo da peça
  function mlLine(r) {
    if (!showCost || !r.ml_checked_at) return '';
    const link = t => (r.ml_url ? `<a href="${esc(r.ml_url)}" target="_blank" rel="noopener noreferrer">${t}</a>` : t);
    if (!r.ml_min) return `<div class="pr-ml faint">${link('ML: sem anúncio igual')}</div>`;
    const cheaper = r.ml_min < r.part_cost;
    return `<div class="pr-ml ${cheaper ? 'pos' : 'faint'}" title="${r.ml_count} anúncios novos · mediana ${money(r.ml_median)}">${link(`ML: ${money(r.ml_min)}`)}${cheaper && canCfg ? ` <button class="link-btn" data-use-ml>usar</button>` : ''}</div>`;
  }

  // ---------- Robô de preços ----------
  function renderBot() {
    const b = bot;
    const box = el.querySelector('[data-bot]');
    if (!b) { box.innerHTML = ''; return; }
    const l = b.last;
    const mlTxt = b.ml.connected ? ` · Mercado Livre conectado${l?.ml && !l.ml.fatal ? ` (${l.ml.found} peças com anúncio, ${l.ml.cheaper} mais baratas lá)` : ''}` : b.ml.configured ? ' · <span class="amber">Mercado Livre: falta autorizar</span>' : ' · Mercado Livre não conectado';
    const summary = l ? `última conferência ${datetime(l.at)}: ${l.total} ${l.total === 1 ? 'link' : 'links'}, <b>${l.changed}</b> ${l.changed === 1 ? 'preço atualizado' : 'preços atualizados'}${l.review ? `, <b class="amber">${l.review} para revisar</b>` : ''}${l.unavailable ? `, ${l.unavailable} esgotados` : ''}${l.error ? `, ${l.error} sem leitura` : ''}${mlTxt}${b.ml.error ? ` <span class="amber">(${esc(b.ml.error)})</span>` : ''}` : `ainda não fez nenhuma conferência${mlTxt}`;
    box.innerHTML = `<div class="bot-bar ${b.enabled ? 'on' : 'off'}">
      <div class="bot-ic">${icon('sparkle')}</div>
      <div class="bot-txt"><b>Robô de preços ${b.enabled ? `ligado · confere todo dia a partir das ${b.hour}h` : 'desligado'}</b>
        <span>${b.running ? (b.phase ? `conferindo agora: ${esc(b.phase)}…` : `conferindo agora: ${b.done} de ${b.total} links…`) : summary}. Ele abre o link de cada peça no site do fornecedor e atualiza o custo; mudança acima de ${b.max_pct}% fica para você revisar.</span>
        ${b.running ? `<div class="bot-prog"><i style="width:${b.total ? Math.round(b.done / b.total * 100) : 0}%"></i></div>` : ''}</div>
      ${canCfg ? `<div class="row" style="gap:6px"><button class="btn sm" data-bot-cfg>${icon('settings')}Configurar</button><button class="btn sm primary" data-bot-run ${b.running || !b.links ? 'disabled' : ''}>${icon('history')}${b.running ? 'Conferindo…' : 'Conferir agora'}</button></div>` : ''}
    </div>`;
  }
  async function loadBot() {
    bot = await api.get('/api/repairs/bot');
    renderBot();
    clearTimeout(poll);
    if (bot.running) poll = setTimeout(async () => {
      const was = bot.done;
      await loadBot().catch(() => {});
      if (!bot.running || bot.done !== was) { rows = await api.get('/api/repairs/prices'); render(); }
    }, 3000);
  }
  function botConfig() {
    const m = openModal({
      title: 'Robô de preços',
      body: `<div class="grid">
        <label class="check"><input type="checkbox" data-c="enabled" ${bot.enabled ? 'checked' : ''}> Conferir os preços automaticamente todo dia</label>
        <label class="field" style="max-width:260px"><span>A partir de que horas</span><select data-c="hour">${Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${h === bot.hour ? 'selected' : ''}>${String(h).padStart(2, '0')}:00</option>`).join('')}</select></label>
        <label class="field" style="max-width:260px"><span>Mudança máxima aplicada sozinha (%)</span><input type="number" min="5" max="300" step="1" data-c="max_pct" value="${bot.max_pct}"></label>
        <div class="ml-box">
          <b>Fornecedores consultados</b>
          <p class="muted mono-sm" style="margin:0">Desmarque para arquivar: os preços desse fornecedor ficam guardados, mas saem da tabela e o robô deixa de consultar. Marque de novo para voltar a usar.</p>
          <div class="sup-list">${supplierList().map(([s, n]) => `<label class="check"><input type="checkbox" data-sup="${esc(s)}" ${(bot.suppliers_off || []).includes(s) ? '' : 'checked'}> ${esc(s || '(sem fornecedor)')} <span class="faint">· ${n} ${n === 1 ? 'preço' : 'preços'}</span></label>`).join('')}</div>
        </div>
        <div class="ml-box">
          <b>Mercado Livre ${bot.ml.connected ? '<span class="tag pos">conectado</span>' : bot.ml.configured ? '<span class="tag amber">falta autorizar</span>' : '<span class="tag">não conectado</span>'}</b>
          <p class="muted mono-sm" style="margin:0">O robô procura cada peça no Mercado Livre pela API oficial e mostra o menor preço dos anúncios novos, para você comparar. Ele não troca o custo sozinho: você clica em "usar".
            Para conectar: entre em <a href="https://developers.mercadolivre.com.br/devcenter" target="_blank" rel="noopener noreferrer">developers.mercadolivre.com.br</a> com a sua conta do Mercado Livre, crie um aplicativo (grátis) e copie o <b>Client ID</b> e a <b>Secret Key</b> para cá. Em "URL de redirecionamento" do aplicativo, cadastre <b>https://www.google.com</b> e repita aqui.</p>
          <div class="grid g2">
            <label class="field"><span>Client ID</span><input data-ml="client_id" inputmode="numeric" maxlength="40" placeholder="${bot.ml.client_id ? esc(bot.ml.client_id) + ' (já salvo)' : 'número do aplicativo'}"></label>
            <label class="field"><span>Secret Key</span><input data-ml="client_secret" type="password" maxlength="80" autocomplete="off" placeholder="${bot.ml.configured ? '•••••• (já salva)' : ''}"></label>
            <label class="field span2"><span>URL de redirecionamento</span><input data-ml="redirect_uri" maxlength="300" value="${esc(bot.ml.redirect_uri || 'https://www.google.com')}"></label>
          </div>
          <div class="row" style="gap:6px;flex-wrap:wrap"><button class="btn sm primary" data-ml-save>${icon('link')}Salvar e testar</button>${bot.ml.configured ? '<button class="btn sm ghost" data-ml-off>Desconectar</button>' : ''}</div>
          <div data-ml-auth></div>
          <div class="mono-sm" data-ml-msg></div>
        </div>
        <p class="muted mono-sm" style="margin:0">O sistema precisa estar ligado nesse horário. Se o computador estiver desligado, o robô confere assim que o sistema abrir de novo no mesmo dia (ou no dia seguinte). Mudança maior que o limite não é aplicada: aparece no sino para você conferir e aplicar.</p>
        <div class="form-error" data-err></div></div>`,
      foot: `<button class="btn" data-close>Cancelar</button><button class="btn primary" data-save>${icon('save')}Salvar</button>`,
    });
    const mlMsg = (ok, t) => { const x = m.el.querySelector('[data-ml-msg]'); x.className = `mono-sm ${ok ? 'pos' : 'neg'}`; x.textContent = t; };
    const showAuth = url => {
      m.el.querySelector('[data-ml-auth]').innerHTML = url ? `<div class="ml-auth"><p class="mono-sm" style="margin:0">Se a busca não liberou só com as chaves, autorize com a sua conta: <a href="${esc(url)}" target="_blank" rel="noopener noreferrer"><b>1. clique aqui e autorize</b></a>; o Mercado Livre manda para o Google com <b>?code=...</b> no endereço. <b>2.</b> Copie o endereço inteiro e cole abaixo.</p>
        <div class="row" style="gap:6px"><input data-ml-code placeholder="https://www.google.com/?code=TG-..." style="flex:1"><button class="btn sm primary" data-ml-send>Conectar</button></div></div>` : '';
    };
    m.el.addEventListener('click', async e => {
      if (e.target.closest('[data-ml-save]')) {
        const v = k => m.el.querySelector(`[data-ml="${k}"]`).value.trim();
        const body = { client_id: v('client_id') || (bot.ml.configured ? null : ''), client_secret: v('client_secret'), redirect_uri: v('redirect_uri') };
        if (!body.client_id) return mlMsg(false, bot.ml.configured ? 'Para trocar as chaves, digite o Client ID de novo.' : 'Informe o Client ID.');
        mlMsg(true, 'Testando…');
        try { const r = await api.put('/api/repairs/bot/ml', body); bot = r; renderBot(); mlMsg(r.test.ok, r.test.msg); if (!r.test.ok) showAuth(r.authorize_url); } catch (ex) { mlMsg(false, ex.message); }
      }
      if (e.target.closest('[data-ml-send]')) {
        mlMsg(true, 'Conectando…');
        try { const r = await api.post('/api/repairs/bot/ml/code', { code: m.el.querySelector('[data-ml-code]').value }); bot = r; renderBot(); mlMsg(r.test.ok, r.test.msg); } catch (ex) { mlMsg(false, ex.message); }
      }
      if (e.target.closest('[data-ml-off]')) {
        if (!await confirmDialog({ title: 'Desconectar Mercado Livre', message: 'Apagar as chaves do Mercado Livre e os preços de referência de lá?', confirmLabel: 'Desconectar', danger: true })) return;
        try { bot = await api.del('/api/repairs/bot/ml'); renderBot(); m.close(); await load(); toast('Mercado Livre desconectado.'); } catch (ex) { toastError(ex); }
      }
    });
    m.el.querySelector('[data-save]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      try {
        bot = await api.put('/api/repairs/bot', { enabled: m.el.querySelector('[data-c=enabled]').checked, hour: m.el.querySelector('[data-c=hour]').value, max_pct: m.el.querySelector('[data-c=max_pct]').value });
        const off = [...m.el.querySelectorAll('[data-sup]')].filter(i => !i.checked).map(i => i.dataset.sup);
        const changed = off.slice().sort().join('|') !== (bot.suppliers_off || []).slice().sort().join('|');
        if (changed) { bot = await api.put('/api/repairs/suppliers', { off }); f.sup = ''; await load(); }
        renderBot(); m.close(); toast(changed ? 'Robô salvo. Fornecedores atualizados.' : 'Robô de preços salvo.');
      } catch (ex) { m.el.querySelector('[data-err]').textContent = ex.message; }
    }));
  }
  function supplierList() {
    return [...rows.reduce((m, r) => m.set(r.supplier, (m.get(r.supplier) || 0) + 1), new Map())].sort((a, b) => a[0].localeCompare(b[0]));
  }
  async function showHistory(r) {
    const h = await api.get(`/api/repairs/prices/${r.id}/history`);
    openModal({
      title: `Histórico · ${r.service} ${r.model}`,
      body: h.length ? `<table><thead><tr><th>Quando</th><th class="num">Era</th><th class="num">Ficou</th><th>Por</th></tr></thead><tbody>${h.map(x => `<tr><td>${datetime(x.created_at)}</td><td class="num">${money(x.old_cost)}</td><td class="num ${x.new_cost > x.old_cost ? 'neg' : 'pos'}">${money(x.new_cost)}</td><td>${esc(x.source)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">O preço desta peça ainda não mudou desde que entrou na tabela.</p>',
      foot: '<button class="btn" data-close>Fechar</button>',
    });
  }

  async function load() { rows = await api.get('/api/repairs/prices'); fill(); render(); }

  el.addEventListener('change', e => {
    const k = e.target.dataset.pf;
    if (k && k !== 'q') { f[k] = e.target.value; render(); }
  });
  el.querySelector('[data-pf="q"]').addEventListener('input', debounce(e => { f.q = e.target.value.trim(); render(); }));

  function form(p) {
    const services = getServices().filter(s => s.active || s.id === p?.service_id);
    const m = openModal({
      title: p ? `Editar preço · ${p.model}` : 'Adicionar preço de peça',
      body: `<form class="grid g2" data-form>
        <label class="field"><span>Aparelho <b>*</b></span><input name="model" list="prModels" maxlength="60" required value="${esc(p?.model || f.model || '')}" placeholder="Ex.: iPhone 13"></label>
        ${modelsDatalist('prModels')}
        <label class="field"><span>Serviço <b>*</b></span><select name="service_id" required>${services.map(s => `<option value="${s.id}" ${String(s.id) === String(p?.service_id ?? f.service_id) ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Qualidade da peça</span><input name="quality" maxlength="60" value="${esc(p?.quality || '')}" placeholder="Ex.: Incell, OLED, original"></label>
        <label class="field"><span>Custo da peça (R$) <b>*</b></span><input name="part_cost" type="number" min="0" step="0.01" required value="${p?.part_cost ?? ''}"></label>
        <label class="field"><span>Fornecedor</span><input name="supplier" maxlength="80" value="${esc(p?.supplier || '')}"></label>
        <label class="field"><span>Link da peça</span><input name="url" maxlength="400" value="${esc(p?.url || '')}" placeholder="https://"></label>
        <div class="form-error span2" data-err></div></form>`,
      foot: `<button class="btn" data-close>Cancelar</button><button class="btn primary" data-save>${icon('save')}Salvar</button>`,
    });
    m.el.querySelector('[data-save]').addEventListener('click', e => submitting(e.currentTarget, async () => {
      const body = Object.fromEntries(new FormData(m.el.querySelector('[data-form]')));
      try {
        if (p) await api.put(`/api/repairs/prices/${p.id}`, body); else await api.post('/api/repairs/prices', body);
        toast('Preço salvo.');
        m.close();
        await load();
      } catch (ex) { m.el.querySelector('[data-err]').textContent = ex.message; }
    }));
  }

  el.addEventListener('click', async e => {
    if (e.target.closest('[data-new]')) return form(null);
    if (e.target.closest('[data-bot-cfg]')) return botConfig();
    if (e.target.closest('[data-bot-run]')) {
      try { bot = await api.post('/api/repairs/bot/run', {}); toast(bot.started ? 'Robô conferindo os preços. Leva alguns minutos; pode continuar usando o sistema.' : 'O robô já está conferindo.'); await loadBot(); } catch (ex) { toastError(ex); }
      return;
    }
    const tr = e.target.closest('tr[data-id]');
    if (!tr) return;
    const p = rows.find(x => String(x.id) === tr.dataset.id);
    if (e.target.closest('[data-calc]')) {
      sessionStorage.setItem('gb.calcDraft', JSON.stringify({ device_model: p.model, items: [{ service_id: p.service_id, description: p.service, part_cost: p.part_cost ?? '', labor: '', warranty_days: '' }] }));
      return ctx.navigate('calculadora');
    }
    if (e.target.closest('[data-edit]')) return form(p);
    if (e.target.closest('[data-hist]')) return showHistory(p).catch(toastError);
    if (e.target.closest('[data-use-ml]')) {
      if (!await confirmDialog({ title: 'Usar preço do Mercado Livre', message: `Trocar o custo da peça de <b>${money(p.part_cost)}</b> para <b>${money(p.ml_min)}</b> (menor anúncio novo no Mercado Livre)? Confira o anúncio antes: o link abre a busca.`, confirmLabel: 'Usar' })) return;
      try { await api.post(`/api/repairs/prices/${p.id}/use-ml`, {}); toast('Custo atualizado com o preço do Mercado Livre.'); await load(); } catch (ex) { toastError(ex); }
      return;
    }
    if (e.target.closest('[data-apply],[data-ignore]')) {
      const ignore = !!e.target.closest('[data-ignore]');
      try {
        await api.post(`/api/repairs/prices/${p.id}/apply`, { ignore });
        toast(ignore ? 'Preço do site ignorado.' : `Custo da peça atualizado para ${money(p.bot_price)}.`);
        await load();
      } catch (ex) { toastError(ex); }
      return;
    }
    if (e.target.closest('[data-del]')) {
      const ok = await confirmDialog({ title: 'Excluir preço', message: `Excluir <b>${esc(p.service)}</b> do <b>${esc(p.model)}</b>${p.quality ? ` (${esc(p.quality)})` : ''} da tabela?`, confirmLabel: 'Excluir', danger: true });
      if (!ok) return;
      try { await api.del(`/api/repairs/prices/${p.id}`); toast('Preço excluído.'); await load(); } catch (ex) { toastError(ex); }
    }
  });

  await Promise.all([load(), loadBot()]);
  return { reload: () => load().catch(toastError) };
}
