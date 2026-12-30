import { api } from '../api.js';
import { icon } from '../icons.js';
import { BANNER_STYLES, LOGO_STYLES, bannerArt, bannerUrl, logoSvg, logoUrl, monogram } from '../brand.js';
import { nowStamp, receiptHtml } from '../receipt.js';
import { $, confirmDialog, datetime, debounce, emptyRow, esc, openModal, submitting, toast, toastError } from '../ui.js';
import { mountCellSettings } from './cell-settings.js';

const kb = n => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);

export default async function settings(el, ctx) {
  const admin = ctx.isAdmin();
  const canAudit = ctx.can('audit.view');
  // Cada loja tem as suas configurações; conta, usuários, backup e registro valem para as duas.
  const cell = ctx.biz === 'cell';
  const storeLabel = cell ? (ctx.settings.cell_name || 'LC Cell') : (ctx.settings.store_name || 'Adega');

  el.innerHTML = `
    <div class="set-biz-head"><span class="tag ${cell ? 'info' : 'amber'}">${esc(storeLabel)}</span><span class="faint">Configurações desta loja. Para ver as da ${cell ? esc(ctx.settings.store_name || 'Adega') : 'LC Cell'}, troque a loja lá em cima.</span></div>
    <div id="cellCfg" class="grid" style="gap:inherit"${cell ? '' : ' hidden'}></div>
    <div id="adegaCfg" class="grid" style="gap:inherit"${cell ? ' hidden' : ''}>
    ${admin ? `
    <section class="panel">
      <div class="panel-head"><h2>Identidade da loja</h2><span class="sub">nome, slogan, logo e banner</span></div>
      <div class="panel-body brand-edit">
        <div class="brand-preview">
          <div class="bp-logo" id="bpLogo"></div>
          <div class="bp-text"><b id="bpName"></b><span id="bpTag"></span></div>
          <div class="bp-mono" id="bpMonoWrap">Monograma do logo: <b id="bpMono"></b></div>
        </div>
        <div class="grid g2 set-form">
          <label class="field"><span>Nome da loja</span><input data-k="store_name" maxlength="80"></label>
          <label class="field"><span>Slogan</span><input data-k="store_tagline" maxlength="60" placeholder="Ex.: Whiskies e destilados selecionados"><small>Aparece abaixo do nome, no menu e no login.</small></label>
          <label class="field"><span>Iniciais do logo</span><input data-k="logo_initials" maxlength="3" autocapitalize="characters" id="bpInitials"><small>Até 3 letras. Em branco, usa as iniciais do nome.</small></label>
          <label class="field"><span>Mensagem do banner do Dashboard</span><input data-k="banner_message" maxlength="160" placeholder="Ex.: Meta do mês: 300 garrafas vendidas"><small>Em branco, mostra "Aqui está o resumo da sua loja".</small></label>
          <input type="hidden" data-k="logo_style"><input type="hidden" data-k="banner_style">
        </div>
      </div>
      <div class="panel-body brand-pick">
        <div class="pick-head"><h3>Logo</h3><span>Escolha um emblema ou envie o logo da sua loja.</span></div>
        <div class="pick-grid" id="logoPick" role="radiogroup" aria-label="Logo"></div>
        <div class="pick-head"><h3>Banner do Dashboard</h3><span>Ilustração do banner de boas-vindas e da tela de login. Um banner enviado aparece inteiro, acima da saudação.</span></div>
        <div class="pick-grid wide" id="bannerPick" role="radiogroup" aria-label="Banner"></div>
        <input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp" hidden>
        <input type="file" id="bannerFile" accept="image/png,image/jpeg,image/webp" hidden>
        <div class="row end settings-save"><button class="btn primary" data-save-settings>${icon('save')}Salvar identidade</button></div>
      </div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Loja e listas</h2></div>
      <div class="panel-body grid g2 set-form" id="setForm">
        <label class="field"><span>Estoque mínimo padrão para novos volumes</span><input type="number" min="0" step="1" data-k="default_min_stock"></label>
        <label class="field"><span>Venda de produto sem estoque</span><select data-k="negative_stock_mode">
          <option value="auto">Registrar a entrada automaticamente (estoque nunca fica negativo)</option>
          <option value="autorizar">Exigir autorização de um administrador (estoque pode ficar negativo)</option></select></label>
        <label class="field"><span>Formas de pagamento (uma por linha)</span><textarea data-k="payment_methods" rows="6"></textarea></label>
        <label class="field"><span>Categorias de despesa (uma por linha)</span><textarea data-k="expense_categories" rows="6"></textarea></label>
        <div class="row end span-all settings-save"><button class="btn primary" id="setSave">${icon('save')}Salvar configurações</button></div>
      </div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Recibo</h2><span class="sub">dados da loja impressos no recibo de venda</span></div>
      <div class="panel-body rcfg">
        <div class="grid g2 set-form">
          <label class="field"><span>CNPJ ou CPF</span><input data-k="store_document" maxlength="30" placeholder="00.000.000/0000-00"></label>
          <label class="field"><span>Telefone / WhatsApp</span><input data-k="store_phone" maxlength="40" inputmode="tel" placeholder="(00) 00000-0000"></label>
          <label class="field span2"><span>Endereço</span><input data-k="store_address" maxlength="160" placeholder="Rua, número, bairro, cidade/UF"></label>
          <label class="field"><span>Instagram</span><input data-k="store_instagram" maxlength="40" placeholder="nomedaloja" autocapitalize="none"><small>Só o nome do perfil, sem @.</small></label>
          <label class="field"><span>Formato padrão</span><select data-k="receipt_format"><option value="80mm">Cupom 80 mm (impressora térmica)</option><option value="a4">Folha A4</option></select></label>
          <label class="field span2"><span>Mensagem no fim do recibo</span><input data-k="receipt_footer" maxlength="200" placeholder="Ex.: Obrigado pela preferência! Volte sempre."></label>
          <p class="faint mono-sm span2" style="margin:0">O recibo usa o logo e o nome da loja da Identidade acima e sempre informa "Documento sem valor fiscal". Campos em branco não aparecem.</p>
          <div class="row end span-all settings-save"><button class="btn primary" data-save-settings>${icon('save')}Salvar recibo</button></div>
        </div>
        <div><div class="section-label" style="margin:0 0 8px">Pré-visualização com uma venda de exemplo</div><div class="rcfg-preview" id="rcfgPreview"></div></div>
      </div>
    </section>
    <section class="panel" id="catalogPanel">
      <div class="panel-head"><h2>Catálogo online</h2><span class="sub">link para os clientes verem o estoque e pedirem pelo WhatsApp</span><span class="grow"></span><span id="catStatus"></span></div>
      <div class="panel-body cat-cfg">
        <div class="grid g2 cat-form">
          <label class="check span2"><input type="checkbox" data-ck="catalog_enabled"> Catálogo no ar (o link funciona para os clientes)</label>
          <label class="field"><span>WhatsApp que recebe os pedidos</span><input data-ck="catalog_whatsapp" maxlength="40" inputmode="tel" placeholder="(21) 99999-9999"><small>Vazio: usa o telefone do Recibo.</small></label>
          <label class="field"><span>O que aparece</span><select data-ck="catalog_mode"><option value="estoque">Só o que tem no estoque</option><option value="todos">Todos com preço (sem estoque: "sob consulta")</option></select></label>
          <label class="field"><span>Entrega</span><select data-ck="catalog_delivery"><option value="ambos">Entrega e retirada</option><option value="entrega">Só entrega</option><option value="retirada">Só retirada na loja</option></select></label>
          <label class="check" style="align-self:end;padding-bottom:10px"><input type="checkbox" data-ck="catalog_show_qty"> Mostrar quantas unidades tem</label>
          <label class="field span2"><span>Recado no topo do catálogo</span><input data-ck="catalog_message" maxlength="240" placeholder="Ex.: Entregamos no bairro todo · Bebida gelada · Aberto até 23h"></label>
          <label class="field span2"><span>Link público na internet</span><input data-ck="catalog_public_url" maxlength="200" placeholder="https://..." autocapitalize="none"><small>Endereço pelo qual os clientes abrem o catálogo de qualquer lugar. Enquanto estiver vazio, o link só funciona neste computador.</small></label>
          <p class="faint span2" style="margin:0">Só aparecem produtos <b>ativos com preço de venda</b>. Custo, lucro e fornecedores nunca aparecem. O pedido chega no seu WhatsApp como mensagem pronta; nada é registrado no sistema até você fazer a venda.</p>
          <div class="row end span-all"><button class="btn primary" id="catSave">${icon('save')}Salvar catálogo</button></div>
        </div>
        <div class="cat-share">
          <div class="section-label" style="margin:0 0 8px">Link para enviar e postar</div>
          <div class="cat-link" id="catLink"></div>
          <div class="cat-acts">
            <a class="btn" id="catOpen" target="_blank" rel="noopener">${icon('eye')}Abrir catálogo</a>
            <button class="btn" id="catCopy">${icon('copy')}Copiar link</button>
            <button class="btn" id="catPost">${icon('copy')}Copiar texto</button>
            <a class="btn primary" id="catWa" target="_blank" rel="noopener">${icon('chat')}Enviar no WhatsApp</a>
          </div>
          <p class="faint mono-sm" id="catHint" style="margin:10px 0 0"></p>
        </div>
      </div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Cartão de crédito e débito</h2><span class="sub">taxas da maquininha da adega</span><span class="grow"></span>
        ${ctx.can('repairs.view') ? '<button class="btn sm ghost" id="feeCopy">Copiar taxas do LC Cell</button>' : ''}</div>
      <div class="panel-body grid">
        <p class="faint" style="margin:0">Informe a taxa que a maquininha cobra em cada forma. Na venda, o sistema mostra a taxa e o valor da parcela, e você escolhe se repassa a taxa ao cliente. Se a loja paga a taxa, ela entra sozinha nas despesas (categoria <b>Taxas de cartão</b>) e sai do lucro líquido; se a venda for cancelada, sai também. Deixe zero onde não houver taxa.</p>
        <label class="field" style="max-width:200px"><span>Débito (%)</span><input type="number" min="0" max="49.99" step="0.01" id="adDebit" placeholder="0"></label>
        <div class="fee-grid">${Array.from({ length: 12 }, (_, i) => `<label class="field"><span>Crédito ${i + 1}x (%)</span><input type="number" min="0" max="49.99" step="0.01" data-adfee="${i}" placeholder="0"></label>`).join('')}</div>
        <div class="row end"><button class="btn primary" id="feeSave">${icon('save')}Salvar taxas</button></div>
      </div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Busca no Google Shopping</h2><span class="sub">opcional · usada em Preços do mercado</span><span class="grow"></span><span id="serpStatus"></span></div>
      <div class="panel-body serp-box">
        <div class="serp-steps">
          <p>A busca de preços no <b>Buscapé</b> já funciona sem configurar nada. Se quiser buscar também no <b>Google Shopping</b>, o sistema usa o serviço <b>SerpApi</b>: o plano gratuito permite algumas centenas de buscas por mês, e cada clique em "Google Shopping" usa uma.</p>
          <ol>
            <li>Crie uma conta em <a href="https://serpapi.com/users/sign_up" target="_blank" rel="noopener noreferrer">serpapi.com</a>.</li>
            <li>No painel da SerpApi, copie a sua <b>API Key</b>.</li>
            <li>Cole a chave aqui e salve.</li>
          </ol>
          <p class="faint mono-sm">O sistema envia ao Google Shopping apenas o nome do produto pesquisado. Sem a chave, a busca no Buscapé e o registro à mão continuam funcionando.</p>
        </div>
        <div class="serp-form">
          <label class="field"><span>Chave da SerpApi (API Key)</span><input id="serpKey" type="password" autocomplete="off" spellcheck="false" placeholder="Cole a chave aqui"></label>
          <div class="row end"><button class="btn" id="serpRemove" hidden>${icon('trash')}Remover chave</button><button class="btn primary" id="serpSave">${icon('save')}Salvar chave</button></div>
        </div>
      </div>
    </section>` : ''}
    </div>
    <div class="section-label set-shared">Vale para as duas lojas</div>
    <section class="panel">
      <div class="panel-head"><h2>Minha conta</h2><span class="sub">${esc(ctx.user.name)} · ${esc(ctx.user.username)} · ${esc(ctx.user.roleLabel)}</span></div>
      <div class="panel-body"><form class="grid g4" id="pwForm" style="align-items:end">
        <label class="field"><span>Senha atual</span><input type="password" name="current" autocomplete="current-password" required></label>
        <label class="field"><span>Nova senha</span><input type="password" name="next" autocomplete="new-password" required minlength="6"></label>
        <label class="field"><span>Confirmar nova senha</span><input type="password" name="next2" autocomplete="new-password" required></label>
        <button class="btn" type="submit">${icon('save')}Alterar senha</button>
      </form></div>
    </section>
    ${admin ? `
    <section class="panel">
      <div class="panel-head"><h2>Usuários e permissões</h2><span class="grow"></span><button class="btn sm primary" id="uNew">${icon('plus')}Novo usuário</button></div>
      <div class="panel-body faint mono-sm" style="padding-bottom:0">
        Administrador: acesso total, incluindo usuários, configurações, backup e autorização de venda sem estoque.
        Gerente: vendas, entradas de estoque, estoque, produtos, fornecedores, financeiro, relatórios e preços do mercado.
        Vendedor: registra vendas e consulta estoque e produtos, sem ver custos ou lucro.
      </div>
      <div class="panel-body flush table-wrap" id="uTable"></div>
    </section>
    <section class="panel">
      <div class="panel-head"><h2>Backup dos dados</h2></div>
      <div class="panel-body grid" style="gap:12px">
        <p class="muted" style="margin:0">Um backup automático é feito todos os dias ao iniciar o sistema, com os dados das duas lojas. Baixe uma cópia regularmente e guarde fora deste computador.</p>
        <div class="row set-form" style="align-items:end;gap:8px"><label class="field" style="max-width:260px"><span>Backups automáticos diários a manter</span><input type="number" min="1" step="1" data-k="auto_backup_keep"></label><button class="btn" data-save-settings>${icon('save')}Salvar</button></div>
        <div class="row">
          <button class="btn primary" id="bDown">${icon('download')}Baixar backup agora</button>
          <label class="btn" for="bFile">${icon('upload')}Restaurar de um arquivo…</label>
          <input type="file" id="bFile" accept=".db,.sqlite,application/octet-stream" hidden>
        </div>
      </div>
      <div class="panel-body flush table-wrap" id="bTable"></div>
    </section>` : ''}
    ${canAudit ? `
    <section class="panel">
      <div class="panel-head"><h2>Registro de operações</h2><span class="sub">quem fez o quê e quando</span><span class="grow"></span>
        <input id="aQ" placeholder="Pesquisar" style="width:220px;height:28px"></div>
      <div class="panel-body flush table-wrap" id="aTable" style="max-height:480px;overflow-y:auto"></div>
    </section>` : ''}`;

  // LC Cell: as configurações dele
  if (cell) {
    if (ctx.can('repairs.view')) mountCellSettings($('#cellCfg', el), ctx).catch(toastError);
    else $('#cellCfg', el).hidden = true;
  }

  // Senha
  $('#pwForm', el).addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.currentTarget;
    if (f.next.value !== f.next2.value) { toast('As senhas não conferem.', 'error'); return; }
    await submitting(f.querySelector('button'), async () => {
      try {
        await api.post('/api/auth/password', { current: f.current.value, next: f.next.value });
        f.reset();
        toast('Senha alterada. Outras sessões abertas foram encerradas.');
      } catch (ex) { toastError(ex); }
    });
  });

  if (admin) {
    const s = await api.get('/api/settings');
    el.querySelectorAll('.set-form [data-k]').forEach(i => {
      const v = s[i.dataset.k];
      i.value = Array.isArray(v) ? v.join('\n') : v ?? '';
    });
    const field = k => el.querySelector(`.set-form [data-k="${k}"]`);
    let ver = { logo: s.logo_v || '', banner: s.banner_v || '' };
    const pickCard = (kind, id, label, art, extra = '') => {
      const on = field(`${kind}_style`).value === id;
      return `<button type="button" class="pick${on ? ' on' : ''}" role="radio" aria-checked="${on}" data-${kind}="${id}">
        <span class="pick-art">${art}</span><span class="pick-label">${label}${extra}</span></button>`;
    };
    const uploadCard = (kind, label, hint) => `<div class="pick upload${ver[kind] && field(`${kind}_style`).value === 'imagem' ? ' on' : ''}">
        ${ver[kind]
          ? `<button type="button" class="pick-art pick-img" data-${kind}="imagem" role="radio" aria-checked="${field(`${kind}_style`).value === 'imagem'}" aria-label="Usar ${label.toLowerCase()}"><img src="${kind === 'logo' ? logoUrl(ver.logo) : bannerUrl(ver.banner)}" alt=""></button>`
          : `<label class="pick-art pick-drop" for="${kind}File">${icon('upload')}<small>${hint}</small></label>`}
        <span class="pick-label"><span class="nw">${label}</span><span class="pick-acts">
          <label class="link" for="${kind}File">${ver[kind] ? 'trocar' : 'enviar'}</label>${ver[kind] ? `<button type="button" class="link danger" data-remove="${kind}">remover</button>` : ''}</span></span></div>`;
    const preview = () => {
      const name = field('store_name').value.trim() || 'Minha Adega';
      const initials = field('logo_initials').value.trim();
      const style = field('logo_style').value;
      const opts = { style, initials, logoV: ver.logo };
      $('#bpLogo', el).innerHTML = logoSvg(name, opts);
      $('#bpName', el).textContent = name;
      $('#bpTag', el).textContent = field('store_tagline').value.trim() || 'Gestão de bebidas';
      $('#bpMono', el).textContent = (initials || monogram(name)).toUpperCase();
      $('#bpMonoWrap', el).hidden = style === 'imagem';
      $('#bpInitials', el).placeholder = monogram(name);
      $('#logoPick', el).innerHTML = LOGO_STYLES.map(l => pickCard('logo', l.id, l.label, logoSvg(name, { style: l.id, initials }))).join('')
        + uploadCard('logo', 'Seu logo', 'PNG, JPG ou WebP');
      $('#bannerPick', el).innerHTML = BANNER_STYLES.map(b => pickCard('banner', b.id, b.label, bannerArt({ style: b.id }))).join('')
        + uploadCard('banner', 'Seu banner', 'Imagem horizontal');
    };
    el.querySelectorAll('[data-k="store_name"], [data-k="store_tagline"], [data-k="logo_initials"]').forEach(i => i.addEventListener('input', preview));
    $('.brand-pick', el).addEventListener('click', async e => {
      const pick = e.target.closest('[data-logo], [data-banner]');
      if (pick) {
        const kind = pick.dataset.logo ? 'logo' : 'banner';
        field(`${kind}_style`).value = pick.dataset[kind];
        preview();
        el.querySelector(`[data-${kind}="${pick.dataset[kind]}"]`)?.focus();
        return;
      }
      const rm = e.target.closest('[data-remove]');
      if (rm && await confirmDialog({ title: 'Remover imagem', message: rm.dataset.remove === 'logo' ? 'Remover o logo enviado? O sistema volta a usar o emblema Garrafa.' : 'Remover o banner enviado? O sistema volta a usar a ilustração Garrafas.', confirmLabel: 'Remover', danger: true })) {
        try {
          await api.del(`/api/brand/${rm.dataset.remove}`);
          await ctx.reloadSettings();
          const fresh = ctx.settings;
          ver = { logo: fresh.logo_v || '', banner: fresh.banner_v || '' };
          field(`${rm.dataset.remove}_style`).value = fresh[`${rm.dataset.remove}_style`];
          preview();
          toast('Imagem removida.');
        } catch (ex) { toastError(ex); }
      }
    });
    const upload = kind => async e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      try {
        const image = await shrinkImage(file, kind);
        const r = await api.put(`/api/brand/${kind}`, { image });
        ver[kind] = r.v;
        field(`${kind}_style`).value = 'imagem';
        await ctx.reloadSettings();
        preview();
        toast(kind === 'logo' ? 'Logo enviado e aplicado.' : 'Banner enviado e aplicado.');
      } catch (ex) { toastError(ex); }
    };
    $('#logoFile', el).addEventListener('change', upload('logo'));
    $('#bannerFile', el).addEventListener('change', upload('banner'));
    preview();
    const save = e => submitting(e.currentTarget, async () => {
      const body = {};
      el.querySelectorAll('.set-form [data-k]').forEach(i => {
        body[i.dataset.k] = i.tagName === 'TEXTAREA' ? i.value.split('\n').map(x => x.trim()).filter(Boolean) : i.value;
      });
      try { await api.put('/api/settings', body); await ctx.reloadSettings(); toast('Configurações salvas.'); } catch (ex) { toastError(ex); }
    });
    el.querySelectorAll('#setSave, [data-save-settings]').forEach(b => b.addEventListener('click', save));

    // Catálogo online
    const ck = k => el.querySelector(`[data-ck="${k}"]`);
    el.querySelectorAll('[data-ck]').forEach(i => {
      const v = s[i.dataset.ck] ?? '';
      if (i.type === 'checkbox') i.checked = v === '1'; else i.value = v;
    });
    const catUrl = () => ck('catalog_public_url').value.trim().replace(/\/+$/, '') || `${location.origin}/loja/`;
    const isLocal = u => /\/\/(localhost|127\.|192\.168\.|10\.)/.test(u);
    let catInfo = null;
    const postText = () => {
      const name = ctx.settings.store_name || 'Adega';
      const top = (catInfo?.items || []).filter(i => i.available).slice(0, 8);
      return [`🥃 *${name}*${ctx.settings.store_tagline ? ` · ${ctx.settings.store_tagline}` : ''}`,
        'Confira o que temos hoje e faça seu pedido direto pelo WhatsApp:',
        ...(top.length ? ['', ...top.map(i => `• ${i.brand} ${i.product} ${i.size} — ${i.price.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`)] : []),
        '', `👉 ${catUrl()}`].join('\n');
    };
    const paintCat = async () => {
      try { catInfo = await api.get('/api/loja'); } catch { catInfo = null; }
      const url = catUrl();
      $('#catLink', el).innerHTML = `<code>${esc(url)}</code>`;
      $('#catOpen', el).href = url;
      $('#catWa', el).href = `https://wa.me/?text=${encodeURIComponent(postText())}`;
      const n = catInfo?.enabled ? catInfo.items.length : 0;
      $('#catStatus', el).innerHTML = !catInfo?.enabled ? '<span class="tag">fora do ar</span>'
        : `<span class="tag ${n ? 'pos' : 'warn'}">${n} produto(s) no catálogo</span>`;
      const tips = [];
      if (catInfo?.enabled && !n) tips.push(ck('catalog_mode').value === 'estoque'
        ? 'Nenhum produto aparece agora: não há produto com estoque e preço de venda. Registre as entradas em Estoque e os preços em Produtos, ou escolha "Todos com preço".'
        : 'Nenhum produto tem preço de venda. Cadastre os preços em Produtos.');
      if (catInfo?.enabled && !catInfo.whatsapp) tips.push('Informe o WhatsApp que recebe os pedidos.');
      if (isLocal(url)) tips.push('Este link só abre neste computador (ou na mesma rede Wi-Fi). Para os clientes abrirem de qualquer lugar, o catálogo precisa de um link público na internet.');
      $('#catHint', el).innerHTML = tips.map(esc).join('<br>');
    };
    paintCat();
    $('#catSave', el).addEventListener('click', e => submitting(e.currentTarget, async () => {
      const body = {};
      el.querySelectorAll('[data-ck]').forEach(i => { body[i.dataset.ck] = i.type === 'checkbox' ? (i.checked ? '1' : '0') : i.value; });
      try { await api.put('/api/settings', body); await ctx.reloadSettings(); toast('Catálogo salvo.'); paintCat(); } catch (ex) { toastError(ex); }
    }));
    const copy = async (txt, msg) => { try { await navigator.clipboard.writeText(txt); toast(msg); } catch { toast('Não foi possível copiar. Selecione e copie manualmente.', 'error'); } };
    $('#catCopy', el).addEventListener('click', () => copy(catUrl(), 'Link copiado.'));
    $('#catPost', el).addEventListener('click', () => copy(postText(), 'Texto copiado. Cole no WhatsApp, no status ou no Instagram.'));
    if (location.hash.includes('catalogo')) setTimeout(() => $('#catalogPanel', el)?.scrollIntoView({ behavior: 'smooth' }), 200);

    // Taxas da maquininha (adega)
    const fillFees = (debit, fees) => {
      $('#adDebit', el).value = Number(debit) || '';
      el.querySelectorAll('[data-adfee]').forEach(i => { i.value = Number(fees?.[i.dataset.adfee]) || ''; });
    };
    fillFees(s.debit_fee, Array.isArray(s.card_fees) ? s.card_fees : []);
    $('#feeSave', el).addEventListener('click', e => submitting(e.currentTarget, async () => {
      const body = { debit_fee: $('#adDebit', el).value || 0, card_fees: [...el.querySelectorAll('[data-adfee]')].map(i => i.value || 0) };
      try { await api.put('/api/settings', body); await ctx.reloadSettings(); toast('Taxas do cartão salvas.'); } catch (ex) { toastError(ex); }
    }));
    $('#feeCopy', el)?.addEventListener('click', async () => {
      try {
        const c = await api.get('/api/repairs/config');
        if (!c.cell_debit_fee && !(c.cell_card_fees || []).some(Number)) { toast('O LC Cell ainda não tem taxas cadastradas (Serviços e preços).', 'error'); return; }
        fillFees(c.cell_debit_fee, c.cell_card_fees);
        toast('Taxas copiadas do LC Cell. Confira e clique em Salvar taxas.');
      } catch (ex) { toastError(ex); }
    });

    // Pré-visualização do recibo com uma venda de exemplo (não é gravada)
    const sample = {
      id: 1, sale_date: nowStamp(), customer: '', user_name: ctx.user.name, payment_method: 'Pix', status: 'ativa',
      subtotal: 0, discount: 0, total: 0, notes: '',
      items: [{ full_name: 'Produto de exemplo 1 litro', qty: 2, unit_price: 100 }, { full_name: 'Outro produto de exemplo 750 ml', qty: 1, unit_price: 50 }],
    };
    sample.subtotal = sample.total = sample.items.reduce((a, i) => a + i.qty * i.unit_price, 0);
    const rcPreview = () => {
      const cur = { ...s };
      el.querySelectorAll('.set-form [data-k]').forEach(i => { cur[i.dataset.k] = i.value; });
      const fmt = cur.receipt_format === 'a4' ? 'a4' : '80mm';
      $('#rcfgPreview', el).innerHTML = `<div class="rc-paper rc-paper-${fmt}"${fmt === 'a4' ? ' style="width:640px;zoom:.5"' : ''}>${receiptHtml(sample, cur, fmt)}</div>`;
    };
    el.querySelectorAll('.set-form [data-k]').forEach(i => i.addEventListener('input', rcPreview));
    rcPreview();

    const loadSerp = async () => {
      const c = await api.get('/api/market/config');
      $('#serpStatus', el).innerHTML = c.configured ? `<span class="tag pos">ativa · chave ${esc(c.masked.slice(-4))}</span>` : '<span class="tag">desativada</span>';
      $('#serpKey', el).value = '';
      $('#serpKey', el).placeholder = c.configured ? `Chave salva (${c.masked}). Cole outra para trocar.` : 'Cole a chave aqui';
      $('#serpRemove', el).hidden = !c.configured;
    };
    $('#serpSave', el).addEventListener('click', e => submitting(e.currentTarget, async () => {
      const key = $('#serpKey', el).value.trim();
      if (!key) { toast('Cole a chave da SerpApi.', 'error'); return; }
      try { await api.put('/api/market/config', { serpapi_key: key }); toast('Busca no Google Shopping ativada.'); await loadSerp(); } catch (ex) { toastError(ex); }
    }));
    $('#serpRemove', el).addEventListener('click', async () => {
      if (!await confirmDialog({ title: 'Remover chave', message: 'Desativar a busca no Google Shopping? A busca no Buscapé continua funcionando e os preços já registrados continuam salvos.', confirmLabel: 'Remover', danger: true })) return;
      try { await api.put('/api/market/config', { serpapi_key: '' }); toast('Busca no Google Shopping desativada.'); await loadSerp(); } catch (ex) { toastError(ex); }
    });
    loadSerp().catch(toastError);

    const loadUsers = async () => {
      const users = await api.get('/api/users');
      $('#uTable', el).innerHTML = `<table><thead><tr><th>Nome</th><th>Usuário</th><th>Perfil</th><th>Situação</th><th class="hide-sm">Criado em</th><th></th></tr></thead>
        <tbody>${users.map(u => `<tr data-id="${u.id}" class="${u.active ? '' : 'canceled'}"><td class="cell-title">${esc(u.name)}</td><td>${esc(u.username)}</td>
          <td><span class="tag ${u.role === 'admin' ? 'amber' : ''}">${esc(u.roleLabel)}</span></td><td class="keep">${u.active ? 'ativo' : 'inativo'}</td>
          <td class="hide-sm muted">${datetime(u.created_at)}</td>
          <td class="num keep"><button class="btn ghost sm icon" data-edit aria-label="Editar" title="Editar">${icon('edit')}</button></td></tr>`).join('')}</tbody></table>`;
      $('#uTable', el).onclick = e => {
        const b = e.target.closest('[data-edit]');
        if (b) userForm(users.find(u => String(u.id) === b.closest('tr').dataset.id));
      };
    };
    const userForm = u => {
      const m = openModal({
        title: u ? `Editar · ${u.username}` : 'Novo usuário',
        body: `<div class="grid g2">
            <label class="field span2"><span>Nome <b>*</b></span><input data-f="name" maxlength="80" value="${esc(u?.name || '')}"></label>
            <label class="field"><span>Usuário <b>*</b></span><input data-f="username" maxlength="40" value="${esc(u?.username || '')}" ${u ? 'disabled' : ''} autocapitalize="none"></label>
            <label class="field"><span>Perfil <b>*</b></span><select data-f="role">
              ${[['vendedor', 'Vendedor'], ['gerente', 'Gerente'], ['admin', 'Administrador']].map(([k, l]) => `<option value="${k}" ${u?.role === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
            <label class="field span2"><span>${u ? 'Nova senha (deixe em branco para manter)' : 'Senha <b>*</b>'}</span><input type="password" data-f="password" autocomplete="new-password"><small>Mínimo de 6 caracteres.</small></label>
            ${u ? `<label class="check span2"><input type="checkbox" data-active ${u.active ? 'checked' : ''}> Usuário ativo (pode entrar no sistema)</label>` : ''}
          </div><div class="form-error" data-err></div>`,
        foot: '<button class="btn" data-close>Cancelar</button><button class="btn primary" data-ok>Salvar</button>',
      });
      m.el.querySelector('[data-ok]').addEventListener('click', e => submitting(e.currentTarget, async () => {
        const body = {};
        m.el.querySelectorAll('[data-f]').forEach(i => { if (!i.disabled) body[i.dataset.f] = i.value; });
        if (u) { body.active = m.el.querySelector('[data-active]').checked; if (!body.password) delete body.password; }
        try {
          if (u) await api.put(`/api/users/${u.id}`, body); else await api.post('/api/users', body);
          m.close();
          toast('Usuário salvo.');
          loadUsers().catch(toastError);
        } catch (ex) { m.el.querySelector('[data-err]').textContent = ex.message; }
      }));
    };
    $('#uNew', el).addEventListener('click', () => userForm(null));

    const loadBackups = async () => {
      const files = await api.get('/api/backups');
      $('#bTable', el).innerHTML = `<table><thead><tr><th>Arquivo</th><th class="num">Tamanho</th><th></th></tr></thead>
        <tbody>${files.length ? files.map(f => `<tr><td>${esc(f.name)}</td><td class="num">${kb(f.size)}</td>
          <td class="num"><button class="btn ghost sm" data-file="${esc(f.name)}">${icon('download')}Baixar</button></td></tr>`).join('') : emptyRow(3, 'Nenhum backup ainda.')}</tbody></table>`;
      $('#bTable', el).onclick = e => {
        const b = e.target.closest('[data-file]');
        if (b) api.download(`/api/backups/${encodeURIComponent(b.dataset.file)}`).catch(toastError);
      };
    };
    $('#bDown', el).addEventListener('click', e => submitting(e.currentTarget, async () => {
      try { await api.download('/api/backup/download'); toast('Backup gerado.'); loadBackups().catch(toastError); } catch (ex) { toastError(ex); }
    }));
    $('#bFile', el).addEventListener('change', async e => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      const ok = await confirmDialog({
        title: 'Restaurar backup',
        message: `Todos os dados atuais serão substituídos pelo conteúdo de <b>${esc(file.name)}</b>. Uma cópia de segurança do estado atual será salva antes. Você precisará entrar novamente.`,
        confirmLabel: 'Restaurar', danger: true,
      });
      if (!ok) return;
      try {
        const r = await api.upload('/api/backup/restore', file);
        toast(`Backup restaurado. Cópia anterior: ${r.safetyCopy}`);
        setTimeout(() => location.reload(), 1200);
      } catch (ex) { toastError(ex); }
    });
    await Promise.all([loadUsers(), loadBackups()]);
  }

  if (canAudit) {
    const loadAudit = async (q = '') => {
      const rows = await api.get('/api/audit', { q, limit: 300 });
      $('#aTable', el).innerHTML = `<table><thead><tr><th>Data</th><th>Usuário</th><th>Ação</th><th>Detalhes</th></tr></thead>
        <tbody>${rows.length ? rows.map(a => `<tr><td class="nowrap">${datetime(a.created_at)}</td><td>${esc(a.user_name || '—')}</td>
          <td class="nowrap">${esc(a.action)} ${esc(a.entity)}${a.entity_id ? ` nº ${a.entity_id}` : ''}</td><td class="muted">${esc(a.details || '')}</td></tr>`).join('') : emptyRow(4, 'Nenhum registro.')}</tbody></table>`;
    };
    $('#aQ', el).addEventListener('input', debounce(e => loadAudit(e.target.value.trim()).catch(toastError)));
    await loadAudit();
  }
}

/** Reduz a imagem no navegador antes de enviar: logo quadrado de 256 px, banner com até 1600 px de largura. */
function shrinkImage(file, kind) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { reject(new Error('Envie uma imagem PNG, JPG ou WebP.')); return; }
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      const g = c.getContext('2d');
      if (kind === 'logo') {
        // Quadrado de 384 px com a imagem inteira (sem cortar) e fundo transparente.
        const scale = Math.min(384 / img.naturalWidth, 384 / img.naturalHeight, 1);
        const w = Math.round(img.naturalWidth * scale), h = Math.round(img.naturalHeight * scale);
        c.width = c.height = Math.max(w, h);
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, (c.width - w) / 2, (c.height - h) / 2, w, h);
        resolve(c.toDataURL('image/png'));
      } else {
        const scale = Math.min(1, 1600 / img.naturalWidth);
        c.width = Math.round(img.naturalWidth * scale);
        c.height = Math.round(img.naturalHeight * scale);
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, 0, 0, c.width, c.height);
        // Arte em PNG mantém a nitidez dos textos; foto grande vira JPG.
        const png = file.type === 'image/png' ? c.toDataURL('image/png') : '';
        resolve(png && png.length < 1500000 ? png : c.toDataURL('image/jpeg', .9));
      }
    };
    img.onerror = () => reject(new Error('Não foi possível ler esta imagem.'));
    const reader = new FileReader();
    reader.onload = () => { img.src = reader.result; };
    reader.onerror = () => reject(new Error('Não foi possível ler esta imagem.'));
    reader.readAsDataURL(file);
  });
}
