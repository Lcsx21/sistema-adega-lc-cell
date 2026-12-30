// Preços do mercado: o preço de venda da loja comparado com preços de outras lojas e adegas.
import { api } from '../api.js';
import { icon } from '../icons.js';
import { $, confirmDialog, date, debounce, emptyRow, esc, isoDate, kpiCard, money, openModal, pct, round2, submitting, toNum, toast, toastError, variantPicker } from '../ui.js';

const STATUS = {
  acima: { label: 'acima', cls: 'amber', tip: 'Seu preço está acima da média do mercado' },
  na_media: { label: 'na média', cls: 'pos', tip: 'Seu preço está dentro da faixa da média' },
  abaixo: { label: 'abaixo', cls: 'info', tip: 'Seu preço está abaixo da média do mercado' },
  sem_preco: { label: 'sem seu preço', cls: '', tip: 'Cadastre o seu preço de venda para comparar' },
  sem_dados: { label: 'sem preços', cls: '', tip: 'Nenhum preço do mercado nos últimos 90 dias' },
};
const signed = v => `${v > 0 ? '+' : ''}${pct(v)}`;

/** Selo da comparação: "+12,3% acima", "na média", "-8,0% abaixo". */
function diffTag(m) {
  const s = STATUS[m.status] || STATUS.sem_dados;
  if (m.diff_pct === null) return `<span class="tag mk-tag" title="${s.tip}">${s.label}</span>`;
  return `<span class="tag mk-tag ${s.cls}" title="${s.tip}">${m.status === 'na_media' ? `${signed(m.diff_pct)} · na média` : `${signed(m.diff_pct)} ${s.label}`}</span>`;
}

/** Faixa do mercado (menor a maior) com a média e o seu preço marcados. */
function rangeBar(m, price) {
  if (!m.count) return '<span class="faint">—</span>';
  const vals = [m.min, m.max, ...(price > 0 ? [price] : [])];
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = (hi - lo || hi * .1 || 1) * .08;
  lo -= pad; hi += pad;
  const x = v => ((v - lo) / (hi - lo)) * 100;
  const tip = `Menor ${money(m.min)} · média ${money(m.avg)} · maior ${money(m.max)}${price > 0 ? ` · seu preço ${money(price)}` : ''}`;
  return `<div class="mrange" title="${esc(tip)}" role="img" aria-label="${esc(tip)}">
      <span class="mr-track" style="left:${x(m.min)}%;width:${Math.max(x(m.max) - x(m.min), .8)}%"></span>
      <span class="mr-avg" style="left:${x(m.avg)}%"></span>
      ${price > 0 ? `<span class="mr-you ${m.status}" style="left:${x(price)}%"></span>` : ''}
    </div>
    <div class="mr-lbl"><span>${money(m.min)}</span><span>${money(m.max)}</span></div>`;
}

export default async function market(el, ctx) {
  const canEdit = ctx.can('market.edit');
  const canCost = ctx.can('costs.view');
  const canPrice = ctx.can('products.edit');
  const f = { q: '', category_id: '', status: '', show: 'worked' };
  let data = { items: [], fresh_days: 90, band: 5 };
  const [cats, config] = await Promise.all([api.get('/api/categories'), api.get('/api/market/config')]);

  el.innerHTML = `
    <div class="kpis" id="mKpis" style="--cols:4"></div>
    <section class="panel">
      <div class="panel-head"><h2>Comparação de preços</h2><span class="sub" id="mSub"></span><span class="grow"></span>
        <span class="mk-legend"><span><i class="lg-you"></i>seu preço</span><span><i class="lg-avg"></i>média</span><span><i class="lg-range"></i>menor a maior</span></span></div>
      <div class="panel-body"><div class="filters">
        <label class="field search"><span>Pesquisar</span><input id="mQ" placeholder="Marca, produto, volume ou código"></label>
        <label class="field"><span>Categoria</span><select id="mCat"><option value="">Todas</option>${cats.map(c => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Situação</span><select id="mStatus">
          <option value="">Todas</option><option value="acima">Acima do mercado</option><option value="na_media">Na média</option>
          <option value="abaixo">Abaixo do mercado</option><option value="sem_dados">Sem preços do mercado</option></select></label>
        <label class="field"><span>Mostrar</span><select id="mShow">
          <option value="worked">Itens que a loja trabalha</option><option value="compared">Só itens já comparados</option><option value="all">Todos os itens do catálogo</option></select></label>
      </div></div>
      <div class="panel-body flush table-wrap" id="mTable"></div>
    </section>
    <section class="panel mk-tipbox"><div class="panel-body">
      <span class="mk-tip-ico">${icon('globe')}</span>
      <div><b>Como trazer preços da internet</b>
      <p>Clique em <b>Comparar</b> num produto e depois em <b>Buscar no Buscapé</b>: o sistema traz preços de lojas de todo o Brasil, e você marca os anúncios certos para salvar. Preços de adegas da sua região podem ser registrados à mão na mesma tela.${config.configured ? ' A busca no Google Shopping também está ativa.' : ''}</p></div>
    </div></section>`;

  if (canEdit) {
    ctx.setActions(`<button class="btn primary" data-new>${icon('plus')}Registrar preço</button>`)
      .querySelector('[data-new]').addEventListener('click', pickItem);
  }

  function kpis() {
    const items = data.items;
    const cmp = items.filter(i => i.market.count > 0);
    const n = s => cmp.filter(i => i.market.status === s).length;
    $('#mKpis', el).innerHTML = [
      kpiCard({ label: 'Itens comparados', value: String(cmp.length), note: `de ${items.length} na lista`, ico: 'scale', tone: 'gold', hero: true }),
      kpiCard({ label: 'Acima do mercado', value: String(n('acima')), note: `mais de ${data.band}% acima da média`, ico: 'arrowUp', tone: 'gold' }),
      kpiCard({ label: 'Na média', value: String(n('na_media')), note: `até ${data.band}% de diferença`, ico: 'check', tone: 'pos' }),
      kpiCard({ label: 'Abaixo do mercado', value: String(n('abaixo')), note: `mais de ${data.band}% abaixo da média`, ico: 'arrowDown', tone: 'info' }),
    ].join('');
  }

  function table() {
    const rows = data.items.filter(i => !f.status || i.market.status === f.status || (f.status === 'sem_dados' && !i.market.count));
    $('#mSub', el).textContent = `média do preço mais recente de cada loja nos últimos ${data.fresh_days} dias · ${rows.length} item(ns)`;
    $('#mTable', el).innerHTML = `<table class="mk-table">
      <thead><tr><th>Produto</th><th class="num">Seu preço</th><th class="mk-col-range">Mercado</th><th class="num">Média</th><th>Comparação</th><th class="num hide-sm">Lojas</th><th class="hide-sm">Atualizado</th><th></th></tr></thead>
      <tbody>${rows.length ? rows.map(i => `<tr class="clickable" data-id="${i.id}">
        <td class="mov-prod"><div class="cell-title">${esc(`${i.brand} ${i.product}`)}</div><div class="cell-sub">${esc(i.size)}${i.sku ? ` · ${esc(i.sku)}` : ''}</div></td>
        <td class="num">${i.sale_price > 0 ? money(i.sale_price) : '<span class="faint">sem preço</span>'}</td>
        <td class="mk-col-range">${rangeBar(i.market, i.sale_price)}</td>
        <td class="num">${money(i.market.avg)}</td>
        <td>${diffTag(i.market)}</td>
        <td class="num hide-sm">${i.market.count || '—'}</td>
        <td class="hide-sm muted">${date(i.market.last_seen)}</td>
        <td class="num keep"><button class="btn sm" data-open>${icon('scale')}Comparar</button></td></tr>`).join('')
        : emptyRow(8, f.show === 'compared' ? 'Nenhum item comparado ainda. Registre preços de outras lojas.' : 'Nenhum item encontrado.', 'scale')}</tbody></table>`;
  }

  async function load() {
    data = await api.get('/api/market', { q: f.q, category_id: f.category_id, show: f.show });
    kpis();
    table();
  }

  $('#mQ', el).addEventListener('input', debounce(e => { f.q = e.target.value.trim(); load().catch(toastError); }));
  $('#mCat', el).addEventListener('change', e => { f.category_id = e.target.value; load().catch(toastError); });
  $('#mShow', el).addEventListener('change', e => { f.show = e.target.value; load().catch(toastError); });
  $('#mStatus', el).addEventListener('change', e => { f.status = e.target.value; table(); });
  $('#mTable', el).addEventListener('click', e => {
    const tr = e.target.closest('tr[data-id]');
    if (tr) detail(Number(tr.dataset.id));
  });

  async function pickItem() {
    const variants = await api.get('/api/variants');
    const m = openModal({
      title: 'Registrar preço do mercado',
      body: `<label class="field"><span>Produto e volume</span><input id="pkQ" placeholder="Digite marca, produto ou código" autofocus></label>
        <p class="muted mono-sm" style="margin:10px 0 0">Escolha o item e depois informe a loja e o preço que você viu.</p>`,
    });
    variantPicker($('#pkQ', m.el), { items: variants, meta: v => (v.sale_price > 0 ? money(v.sale_price) : 'sem preço'), onPick: v => { m.close(); detail(v.id); } });
  }

  async function detail(id) {
    let d = await api.get(`/api/market/variant/${id}`);
    const m = openModal({ title: d.item.full_name, size: 'wide', body: '<div id="mkBody"></div>' });
    const body = $('#mkBody', m.el);
    let results = null;
    let resultsSource = 'buscape';
    let query = `${d.item.brand} ${d.item.product} ${d.item.size}`;

    const refresh = async () => {
      d = await api.get(`/api/market/variant/${id}`);
      render();
      load().catch(toastError);
    };

    function summary() {
      const mk = d.market, it = d.item;
      const marginAt = p => (it.avg_cost > 0 && p > 0 ? ((p - it.avg_cost) / p) * 100 : null);
      const cell = (label, value, note = '') => `<div class="mk-sum-cell"><span>${label}</span><b>${value}</b>${note ? `<small>${note}</small>` : ''}</div>`;
      return `<div class="mk-sum">
        ${cell('Seu preço', it.sale_price > 0 ? money(it.sale_price) : '—', canCost && marginAt(it.sale_price) !== null ? `margem ${pct(marginAt(it.sale_price))}` : '')}
        ${cell('Média do mercado', money(mk.avg), mk.count ? `${mk.count} loja(s) · mediana ${money(mk.median)}` : 'sem preços recentes')}
        ${cell('Menor preço', money(mk.min))}
        ${cell('Maior preço', money(mk.max))}
        ${canCost ? cell('Seu custo médio', it.avg_cost > 0 ? money(it.avg_cost) : '—', mk.avg && marginAt(mk.avg) !== null ? `margem na média: ${pct(marginAt(mk.avg))}` : '') : ''}
      </div>
      ${mk.count ? `<div class="mk-sum-bar">${rangeBar(mk, it.sale_price)}<div class="mk-sum-verdict">${diffTag(mk)}</div></div>` : ''}`;
    }

    function priceEditor() {
      if (!canPrice) return '';
      const mk = d.market;
      return `<div class="mk-adjust">
        <label class="field"><span>Ajustar meu preço de venda</span><input id="mkNewPrice" inputmode="decimal" value="${d.item.sale_price > 0 ? Number(d.item.sale_price).toFixed(2).replace('.', ',') : ''}"></label>
        ${mk.count ? `<button class="btn sm" data-fill="${mk.avg}">Usar média (${money(mk.avg)})</button><button class="btn sm" data-fill="${mk.min}">Usar menor (${money(mk.min)})</button>` : ''}
        <button class="btn primary sm" id="mkSavePrice">${icon('save')}Salvar preço</button>
      </div>`;
    }

    function pricesTable() {
      const price = d.item.sale_price;
      return `<div class="table-wrap"><table>
        <thead><tr><th>Loja</th><th class="num">Preço</th><th class="num">Seu preço vs. loja</th><th>Visto em</th><th class="hide-sm">Origem</th><th></th></tr></thead>
        <tbody>${d.prices.length ? d.prices.map(p => `<tr class="${p.old ? 'mk-old' : ''}">
          <td><div class="cell-title">${esc(p.store)}</div><div class="cell-sub">${esc([p.location, p.note].filter(Boolean).join(' · ') || (p.origin === 'internet' ? 'loja online' : ''))}</div></td>
          <td class="num">${money(p.price)}</td>
          <td class="num">${price > 0 ? `<span class="${price > p.price ? 'mk-up' : price < p.price ? 'mk-down' : ''}">${signed(((price - p.price) / p.price) * 100)}</span>` : '—'}</td>
          <td>${date(p.seen_at)}${p.old ? ` <span class="tag" title="Mais de ${d.fresh_days} dias: não entra na média">antigo</span>` : ''}</td>
          <td class="hide-sm muted">${p.origin === 'internet' ? 'internet' : 'manual'}${p.user_name ? ` · ${esc(p.user_name)}` : ''}</td>
          <td class="num nowrap keep">${p.url ? `<a class="btn ghost sm icon" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" title="Abrir anúncio" aria-label="Abrir anúncio">${icon('external')}</a>` : ''}
            ${canEdit ? `<button class="btn ghost sm icon" data-del="${p.id}" title="Excluir" aria-label="Excluir">${icon('trash')}</button>` : ''}</td></tr>`).join('')
          : emptyRow(6, 'Nenhum preço registrado para este item.', 'scale')}</tbody></table></div>`;
    }

    function addForm() {
      if (!canEdit) return '';
      return `<form class="mk-add" id="mkAdd" novalidate>
        <h4>Registrar preço de outra loja</h4>
        <div class="grid g3">
          <label class="field"><span>Loja ou adega <b>*</b></span><input name="store" maxlength="80" placeholder="Ex.: Adega Central"></label>
          <label class="field"><span>Cidade/UF</span><input name="location" maxlength="80" placeholder="Ex.: Campinas/SP"></label>
          <label class="field"><span>Preço <b>*</b></span><input name="price" inputmode="decimal" placeholder="0,00"></label>
          <label class="field"><span>Visto em</span><input name="seen_at" type="date" value="${isoDate()}" max="${isoDate()}"></label>
          <label class="field span2"><span>Link do anúncio</span><input name="url" maxlength="600" placeholder="https://"></label>
          <label class="field span2"><span>Observação</span><input name="note" maxlength="200" placeholder="Ex.: preço à vista, promoção"></label>
          <div class="row end"><button class="btn primary" type="submit">${icon('plus')}Adicionar</button></div>
        </div><div class="form-error" data-err></div></form>`;
    }

    function searchBox() {
      if (!canEdit) return '';
      return `<div class="mk-search">
        <h4>${icon('globe')}Buscar preços na internet</h4>
        <div class="row"><input id="mkQ" value="${esc(query)}" maxlength="120" aria-label="Termo da busca">
          <button class="btn primary" data-go="buscape">${icon('search')}Buscar no Buscapé</button>
          ${d.google_enabled ? `<button class="btn" data-go="google">${icon('search')}Google Shopping</button>` : ''}</div>
        <div id="mkResults">${resultsHtml()}</div>
      </div>`;
    }

    function resultsHtml() {
      if (!results) {
        return `<p class="muted mono-sm">O Buscapé reúne preços de lojas de todo o Brasil (Amazon, Magazine Luiza, Americanas, adegas online e outras). Confira cada anúncio e marque só os que são exatamente este produto e volume.${d.google_enabled ? '' : (ctx.isAdmin() ? ' Para buscar também no Google Shopping, ative em <a href="#/configuracoes" data-close>Configurações</a>.' : '')}</p>`;
      }
      if (!results.length) return '<p class="muted">Nenhum resultado com preço. Tente outro termo de busca, por exemplo sem o volume.</p>';
      // Marca o anúncio mais barato de cada loja entre os que parecem ser o mesmo item
      const best = new Map();
      results.forEach((x, i) => { if (!x.likely) return; const k = x.store.toLowerCase(); if (!best.has(k) || x.price < results[best.get(k)].price) best.set(k, i); });
      const checked = new Set(best.values());
      return `<div class="mk-res-head"><span>${results.length} resultado(s) no ${resultsSource === 'google' ? 'Google Shopping' : 'Buscapé'} · marcamos o menor preço de cada loja entre os que parecem ser o mesmo produto e volume</span>
          <button class="btn primary sm" id="mkSaveRes">${icon('save')}Salvar marcados</button></div>
        <div class="mk-res">${results.map((x, i) => `<label class="mk-res-row ${x.likely ? 'likely' : ''}">
          <input type="checkbox" data-i="${i}" ${checked.has(i) ? 'checked' : ''}>
          <span class="mk-res-main"><b>${esc(x.title)}</b><small>${esc(x.store)}${x.delivery ? ` · ${esc(x.delivery)}` : ''}${x.likely ? '' : ' · pode ser outro produto, volume ou kit'}</small></span>
          <span class="mk-res-price">${money(x.price)}</span>
          ${x.url ? `<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" class="btn ghost sm icon" title="Abrir anúncio" aria-label="Abrir anúncio">${icon('external')}</a>` : ''}
        </label>`).join('')}</div>`;
    }

    function render() {
      body.innerHTML = `${summary()}${priceEditor()}
        <div class="mk-section"><h4>Preços registrados</h4>${pricesTable()}</div>
        ${addForm()}${searchBox()}`;
    }
    render();

    body.addEventListener('click', async e => {
      const fill = e.target.closest('[data-fill]');
      if (fill) { $('#mkNewPrice', body).value = round2(Number(fill.dataset.fill)).toFixed(2).replace('.', ','); $('#mkNewPrice', body).focus(); return; }
      if (e.target.closest('#mkSavePrice')) {
        const v = toNum($('#mkNewPrice', body).value);
        if (!(v > 0)) { toast('Informe um preço maior que zero.', 'error'); return; }
        await submitting(e.target.closest('button'), async () => {
          try { await api.put(`/api/variants/${id}`, { sale_price: round2(v) }); toast('Preço de venda atualizado.'); await refresh(); } catch (ex) { toastError(ex); }
        });
        return;
      }
      const del = e.target.closest('[data-del]');
      if (del && await confirmDialog({ title: 'Excluir preço', message: 'Excluir este preço de referência?', confirmLabel: 'Excluir', danger: true })) {
        try { await api.del(`/api/market/prices/${del.dataset.del}`); toast('Preço excluído.'); await refresh(); } catch (ex) { toastError(ex); }
        return;
      }
      const go = e.target.closest('[data-go]');
      if (go) {
        query = $('#mkQ', body).value.trim() || query;
        await submitting(go, async () => {
          try {
            const r = await api.post('/api/market/search', { variant_id: id, q: query, source: go.dataset.go });
            results = r.results;
            resultsSource = r.source;
            $('#mkResults', body).innerHTML = resultsHtml();
          } catch (ex) { toastError(ex); }
        });
        return;
      }
      if (e.target.closest('#mkSaveRes')) {
        const picked = [...body.querySelectorAll('.mk-res input:checked')].map(i => results[Number(i.dataset.i)]);
        if (!picked.length) { toast('Marque pelo menos um anúncio.', 'error'); return; }
        await submitting(e.target.closest('button'), async () => {
          try {
            await api.post(`/api/market/variant/${id}/prices`, { items: picked.map(x => ({ store: x.store, price: x.price, url: x.url, origin: 'internet', location: 'online', note: resultsSource === 'google' ? 'via Google Shopping' : 'via Buscapé', seen_at: isoDate() })) });
            toast(`${picked.length} preço(s) salvo(s).`);
            results = null;
            await refresh();
          } catch (ex) { toastError(ex); }
        });
      }
    });
    body.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.id === 'mkQ') { e.preventDefault(); body.querySelector('[data-go]')?.click(); }
    });
    body.addEventListener('submit', async e => {
      e.preventDefault();
      const form = e.target;
      const err = form.querySelector('[data-err]');
      err.textContent = '';
      const fd = Object.fromEntries(new FormData(form));
      if (!fd.store.trim()) { err.textContent = 'Informe a loja.'; form.store.focus(); return; }
      if (!(toNum(fd.price) > 0)) { err.textContent = 'Informe o preço.'; form.price.focus(); return; }
      await submitting(form.querySelector('[type=submit]'), async () => {
        try {
          await api.post(`/api/market/variant/${id}/prices`, { ...fd, price: toNum(fd.price) });
          toast('Preço registrado.');
          await refresh();
          $('#mkAdd [name=store]', body)?.focus();
        } catch (ex) { err.textContent = ex.message; }
      });
    });
  }

  await load();
}
