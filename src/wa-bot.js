// Robô do WhatsApp do LC Cell: responde orçamentos com os valores da tabela de preços (repair_prices).
// Não mostra custo da peça, fornecedor nem mão de obra: só o valor do conserto, "a partir de".
// O valor é o mesmo "Cobrar (Pix)" da tabela (peça + mão de obra do serviço), arredondado para cima de R$ 5 em R$ 5,
// igual às imagens do Instagram. Conversa guardada por telefone em wa_sessions; mensagens em wa_messages.
import { all, getSetting, one, run, ACTIVE_SUPPLIER_SQL } from './db.js';
import { laborFor } from './routes/repairs.js';
import { nowLocal } from './util.js';

const HUMAN_HOURS = 12; // depois que chama o técnico, o robô fica quieto por esse tempo
const LABEL = { 'Troca de vidro traseiro': 'Troca de traseira' };
const label = name => LABEL[name] || name;
// Defeitos que precisam de avaliação: o robô não dá preço e chama o técnico
const NEEDS_LOOK = /(molh|agua|liquido|oxid|placa|nao liga|não liga|desligou e nao|reinici|travad|logo da apple|curto)/;

const SVC_WORDS = [
  ['Troca de tela', /(tela|display|touch|lcd|oled|frontal quebr|vidro da frente|trinc)/],
  ['Troca de bateria', /(bateria|descarreg|carga (nao|não) dura|desliga sozinho|saude|inchad|estufad)/],
  ['Troca de vidro traseiro', /(traseir|tampa|vidro de tras|atras|costas)/],
  ['Conector de carga', /(conector|nao carrega|não carrega|entrada do carregador|carregar)/],
  ['Câmera frontal', /(camera frontal|selfie)/],
  ['Câmera traseira', /(camera traseira|camera de tras|camera principal)/],
  ['Lente da câmera', /(lente)/],
  ['Alto-falante', /(alto.?falante|auricular|som baixo|nao sai som|não sai som)/],
  ['Microfone', /(microfone)/],
  ['Botões (power / volume)', /(botao|botoes|power|volume)/],
  ['Face ID', /(face ?id)/],
];

export const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

/** Chave do aparelho: "iPhone 13 Pro Max" -> "13promax"; "iPhone SE (2ª geração)" -> "se2". */
export function modelKey(model) {
  const m = norm(model).replace('iphone', '').replace(/\((\d)a? geracao\)/, '$1').replace(/[^a-z0-9]/g, '');
  return m;
}

/** Acha o aparelho na mensagem do cliente. Devolve a chave ("13promax") ou "se" (SE sem geração), ou null. */
export function findModel(text) {
  const t = ` ${norm(text).replace(/iphone|ip\b/g, ' ').replace(/\+/g, ' plus ')} `;
  const se = t.match(/\bse\b\s*(2|3|2020|2022|2a|3a)?/);
  if (se && !/\bse\b\s*(pode|tiver|for|der|quiser|nao|não)/.test(t)) {
    const g = se[1] ? (/^(2|2020|2a)$/.test(se[1]) ? '2' : '3') : '';
    return `se${g}`;
  }
  if (/\bair\b/.test(t)) return 'air';
  const m = t.match(/\b(1[1-7]|8|x[sr]?)\s*(e\b|pro ?max|promax|pm\b|pro\b|plus\b|mini\b|max\b)?/);
  if (!m) return null;
  let suf = (m[2] || '').replace(/\s/g, '');
  if (suf === 'pm') suf = 'promax';
  if (m[1] === 'xs' && suf === 'max') return 'xsmax';
  if (suf === 'max') suf = 'promax';
  return m[1] + suf;
}

export function findService(text) {
  const t = norm(text);
  for (const [name, re] of SVC_WORDS) if (re.test(t)) return name;
  return null;
}

/** Ordem de exibição dos aparelhos (mais novo primeiro). */
export const MODEL_ORDER = ['iPhone 17 Pro Max', 'iPhone 17 Pro', 'iPhone Air', 'iPhone 17', 'iPhone 16e', 'iPhone 16 Pro Max', 'iPhone 16 Pro', 'iPhone 16 Plus', 'iPhone 16',
  'iPhone 15 Pro Max', 'iPhone 15 Pro', 'iPhone 15 Plus', 'iPhone 15', 'iPhone 14 Pro Max', 'iPhone 14 Pro', 'iPhone 14 Plus', 'iPhone 14',
  'iPhone 13 Pro Max', 'iPhone 13 Pro', 'iPhone 13', 'iPhone 13 mini', 'iPhone 12 Pro Max', 'iPhone 12 Pro', 'iPhone 12', 'iPhone 12 mini',
  'iPhone 11 Pro Max', 'iPhone 11 Pro', 'iPhone 11', 'iPhone SE (3ª geração)', 'iPhone SE (2ª geração)', 'iPhone XS Max', 'iPhone XS', 'iPhone XR', 'iPhone X', 'iPhone 8 Plus', 'iPhone 8'];
export const modelRank = m => { const i = MODEL_ORDER.indexOf(m); return i < 0 ? 999 : i; };
export const serviceLabel = name => LABEL[name] || name;

const ceil5 = v => Math.ceil(v / 5) * 5;
const brl = v => `R$ ${Number(v).toLocaleString('pt-BR')}`;

/** Valores da tabela agrupados por aparelho e serviço (só serviços ativos e fornecedores em uso). */
/** Consertos oferecidos aos clientes (robô e página do cliente). Lista vazia = todos os que têm preço. */
export function offeredServices() {
  try { const v = JSON.parse(getSetting('cell_public_services') || '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; }
}

export function priceBook() {
  const offered = offeredServices();
  const rows = all(`SELECT p.model, p.quality, p.part_cost, s.name AS svc, s.labor, s.labor_pct, s.warranty_days, s.sort
    FROM repair_prices p JOIN repair_services s ON s.id = p.service_id
    WHERE s.active = 1 AND p.part_cost > 0 AND ${ACTIVE_SUPPLIER_SQL}`);
  const book = new Map(); // key -> { model, svcs: Map(svc -> {std, oled, warranty}) }
  const services = new Map(); // svc -> sort
  for (const r of rows) {
    if (offered.length && !offered.includes(r.svc)) continue;
    const k = modelKey(r.model);
    if (!book.has(k)) book.set(k, { model: r.model, svcs: new Map() });
    const e = book.get(k).svcs.get(r.svc) || { std: null, oled: null, warranty: r.warranty_days };
    const v = ceil5(r.part_cost + laborFor(r, r.part_cost));
    const slot = /oled/i.test(r.quality) ? 'oled' : 'std';
    e[slot] = e[slot] === null ? v : Math.min(e[slot], v);
    book.get(k).svcs.set(r.svc, e);
    services.set(r.svc, r.sort);
  }
  return { book, services: [...services.entries()].sort((a, b) => a[1] - b[1]).map(([s]) => s) };
}

export const WA_DEFAULTS = {
  greeting: 'Olá! 👋 Aqui é o atendimento automático da {loja}, {slogan}.',
  handoff: 'Certo! Já chamei o técnico e ele te responde por aqui em breve. 🙌',
};

function cfg() {
  const loja = getSetting('cell_name') || 'LC Cell';
  const fill = s => s.replace(/\{loja\}/g, loja).replace(/\{slogan\}/g, (getSetting('cell_tagline') || 'Especialista em iPhone').replace(/^./, ch => ch.toLowerCase()))
    .replace(/\{endereco\}/g, getSetting('cell_address') || '');
  return {
    loja,
    address: getSetting('cell_address') || '',
    greeting: fill(getSetting('cell_wa_greeting') || WA_DEFAULTS.greeting),
    handoff: fill(getSetting('cell_wa_handoff') || WA_DEFAULTS.handoff),
  };
}

const listPt = a => (a.length <= 1 ? a.join('') : `troca de ${a.slice(0, -1).join(', ')} e ${a[a.length - 1]}`);

function menuText(services) {
  return `Escolha o conserto (responda com o número):\n${services.map((s, i) => `*${i + 1}* ${label(s)}`).join('\n')}\n*0* Falar com o técnico\n\nOu escreva direto, por exemplo: _tela do 13 Pro Max_`;
}

function quoteText(entry, svc, c) {
  const e = entry.svcs.get(svc);
  const lines = [];
  if (svc === 'Troca de tela' && e.std !== null && e.oled !== null) {
    lines.push(`• Tela padrão: a partir de *${brl(e.std)}*`, `• Tela OLED: a partir de *${brl(e.oled)}*`);
  } else {
    lines.push(`• A partir de *${brl(e.std ?? e.oled)}*`);
  }
  return `📱 *${entry.model}* · ${label(svc)}\n${lines.join('\n')}\n\nGarantia de ${e.warranty || 90} dias. Valores no Pix ou dinheiro; cartão: consulte.${c.address ? `\n📍 ${c.address}` : ''}\n\nResponda:\n*1* Outro orçamento\n*2* Quero fazer o conserto`;
}

/**
 * Uma mensagem do cliente -> respostas do robô (lista de textos; vazia quando o técnico assumiu a conversa).
 * state: { step, svc, model, fails }. Função pura em relação à conversa: o estado entra e sai.
 */
export function reply(state, text, { book, services }, c = cfg()) {
  const s = { step: 'start', svc: null, model: null, fails: 0, ...state };
  const t = norm(text);
  const out = [];
  const human = () => { s.step = 'human'; s.svc = null; s.model = null; s.fails = 0; out.push(c.handoff); return { state: s, replies: out, handoff: true }; };
  const done = () => ({ state: s, replies: out, handoff: false });

  if (/^(menu|inicio|voltar|recomecar)$/.test(t)) { Object.assign(s, { step: 'menu', svc: null, model: null, fails: 0 }); s.menu = null; out.push(menuText(services)); return done(); }
  if (/(atendente|tecnico|humano|pessoa|falar com (alguem|voce))/.test(t) || (s.step === 'menu' && t === '0')) return human();
  if (s.step === 'quoted' && t === '2') return human();
  if (s.step === 'quoted' && t === '1') { Object.assign(s, { step: 'menu', svc: null, model: null }); s.menu = null; out.push(menuText(services)); return done(); }

  const first = s.step === 'start';
  if (first) out.push(c.greeting);

  // Escolha pelo número do menu
  let svc = null;
  const picked = s.step === 'menu' && /^\d{1,2}$/.test(t);
  if (picked) svc = (s.menu || services)[Number(t) - 1] || null;
  svc = svc || findService(t);
  const model = picked ? null : findModel(t);
  if (svc) s.svc = svc;
  if (model) s.model = model;

  // Pediu um conserto que a loja não oferece
  if (svc && !services.includes(svc)) {
    s.svc = null; s.step = 'menu'; s.menu = null;
    out.push(`No momento a ${c.loja} faz ${listPt(services.map(x => label(x).replace(/^Troca de /, '').toLowerCase()))}. 🙏`);
    out.push(menuText(services));
    return done();
  }
  if (NEEDS_LOOK.test(t) && !svc) {
    out.push('Esse tipo de defeito precisa de uma avaliação no aparelho antes de passar o valor.');
    return human();
  }
  if (s.model === 'se') {
    s.step = 'model'; out.push('Qual iPhone SE? Responda *SE 2* (2020) ou *SE 3* (2022).'); return done();
  }
  const entry = s.model ? book.get(s.model) : null;
  if (s.model && !entry) {
    out.push('Não tenho o valor desse modelo na tabela.');
    return human();
  }
  if (s.svc && entry) {
    if (!entry.svcs.has(s.svc)) { out.push(`Para o ${entry.model}, ${label(s.svc).toLowerCase()} precisa de consulta.`); return human(); }
    out.push(quoteText(entry, s.svc, c));
    Object.assign(s, { step: 'quoted', svc: null, model: null, fails: 0 });
    return done();
  }
  if (s.svc) { s.step = 'model'; out.push(`${label(s.svc)}: qual é o modelo do seu iPhone? Ex.: _13 Pro Max_`); return done(); }
  if (entry) { s.step = 'menu'; s.menu = services.filter(x => entry.svcs.has(x)); out.push(`${entry.model}: o que precisa consertar?\n\n${menuText(s.menu)}`); return done(); }

  if (!first) {
    s.fails += 1;
    if (s.fails >= 3) return human();
    out.push('Não entendi. 😅');
  }
  s.step = 'menu';
  s.menu = null; out.push(menuText(services));
  return done();
}

// ---------- conversa guardada no banco ----------
const addHours = (h) => nowLocal(new Date(Date.now() + h * 3600e3));

/** Processa uma mensagem recebida de `phone` e grava tudo. Devolve as respostas a enviar. */
export function handleIncoming(phone, text, { sim = false, name = null } = {}) {
  const now = nowLocal();
  const row = one('SELECT * FROM wa_sessions WHERE phone = ?', phone);
  run('INSERT INTO wa_messages (phone, dir, body, created_at, sim) VALUES (?, ?, ?, ?, ?)', phone, 'in', String(text).slice(0, 2000), now, sim ? 1 : 0);
  let state = row ? JSON.parse(row.state || '{}') : {};
  // Técnico assumiu: o robô fica quieto até o prazo acabar (ou até o cliente mandar "menu")
  if (row?.human_until && row.human_until > now && norm(text) !== 'menu') {
    run('UPDATE wa_sessions SET updated_at = ? WHERE phone = ?', now, phone);
    return { replies: [], human: true };
  }
  if (row?.human_until && row.human_until <= now) state = { step: 'menu' };
  const r = reply(state, text, priceBook());
  const humanUntil = r.handoff ? addHours(HUMAN_HOURS) : null;
  run(`INSERT INTO wa_sessions (phone, name, state, human_until, updated_at, sim) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(phone) DO UPDATE SET state = excluded.state, human_until = excluded.human_until, updated_at = excluded.updated_at,
       name = COALESCE(excluded.name, wa_sessions.name)`,
  phone, name, JSON.stringify(r.state), humanUntil, now, sim ? 1 : 0);
  for (const msg of r.replies) run('INSERT INTO wa_messages (phone, dir, body, created_at, sim) VALUES (?, ?, ?, ?, ?)', phone, 'out', msg, now, sim ? 1 : 0);
  return { replies: r.replies, human: r.handoff };
}
