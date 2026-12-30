// Recibo de venda personalizado: logo e dados da loja, itens, total e pagamento.
// Dois formatos: cupom de 80 mm (impressora térmica) e folha A4. Também envia o texto pelo WhatsApp.
// Não é documento fiscal: o próprio recibo informa isso.
import { api } from './api.js';
import { icon } from './icons.js';
import { logoSvg } from './brand.js';
import { date, datetime, esc, isoDateTimeLocal, money, openModal, submitting, toast, toastError } from './ui.js';
import { htmlToPdf, saveFile } from './snapshot.js';

/** Cupom colorido: o cupom de 80 mm com as cores da marca, numa "bobina" com bordas picotadas (para PDF e WhatsApp). */
export const ribbonHtml = (inner, brand = 'adega') => `<div class="rc-ribbon rc-${brand === 'cell' ? 'cell' : 'adega'}"><div class="rc-ribbon-paper">${inner}</div></div>`;
const RIBBON_W = 334; // px: 302 px de papel (80 mm) + margens da bobina
const RIBBON_MM = 80 * RIBBON_W / 302;

/** Data e hora locais (não UTC), no formato usado pelas vendas. */
export const nowStamp = () => isoDateTimeLocal().replace('T', ' ');

const num6 = id => String(id).padStart(6, '0');
/** Nome seguro para arquivo (sem acentos e espaços). */
export const slug = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
/** Código do cliente com 4 dígitos (0001, 0002...). */
export const custCode = code => String(code).padStart(4, '0');
const custRef = sale => (sale.customer_code ? `cód. ${custCode(sale.customer_code)}${sale.customer_seq ? ` · compra nº ${sale.customer_seq}` : ''}` : '');
const qtyFmt = n => Number(n).toLocaleString('pt-BR');

function storeInfo(st) {
  return {
    name: st.store_name || 'Minha Adega',
    tagline: st.store_tagline || '',
    document: st.store_document || '',
    address: st.store_address || '',
    phone: st.store_phone || '',
    instagram: st.store_instagram || '',
    footer: st.receipt_footer || '',
  };
}

// ---------- Valor por extenso (reais e centavos) ----------
const UNI = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'catorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DEZ = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CEN = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
function ate999(n) {
  if (n === 100) return 'cem';
  const c = Math.floor(n / 100), r = n % 100, parts = [];
  if (c) parts.push(CEN[c]);
  if (r) parts.push(r < 20 ? UNI[r] : DEZ[Math.floor(r / 10)] + (r % 10 ? ` e ${UNI[r % 10]}` : ''));
  return parts.join(' e ');
}
function inteiro(n) {
  if (n === 0) return 'zero';
  const groups = [[1e9, 'bilhão', 'bilhões'], [1e6, 'milhão', 'milhões'], [1e3, 'mil', 'mil'], [1, '', '']];
  const parts = [];
  let rest = n;
  for (const [size, one, many] of groups) {
    const g = Math.floor(rest / size);
    rest %= size;
    if (!g) continue;
    const txt = size === 1e3 ? (g === 1 ? 'mil' : `${ate999(g)} mil`) : size === 1 ? ate999(g) : `${ate999(g)} ${g === 1 ? one : many}`;
    parts.push([g, txt]);
  }
  // "e" antes de um grupo menor que 100 ou de centena redonda (mil e duzentos; dois milhões e quinhentos mil)
  return parts.map(([g, t], i) => (i === 0 ? t : (g < 100 || g % 100 === 0 ? ' e ' : ' ') + t)).join('');
}
/** Ex.: 1234.5 → "mil, duzentos e trinta e quatro reais e cinquenta centavos". */
export function extenso(valor) {
  const cents = Math.round(Math.abs(Number(valor) || 0) * 100);
  const r = Math.floor(cents / 100), c = cents % 100;
  const big = r >= 1e6 && r % 1e6 === 0; // "um milhão de reais"
  const reais = r ? `${inteiro(r)}${big ? ' de' : ''} ${r === 1 ? 'real' : 'reais'}` : '';
  const cent = c ? `${inteiro(c)} ${c === 1 ? 'centavo' : 'centavos'}` : '';
  return reais && cent ? `${reais} e ${cent}` : reais || cent || 'zero real';
}

/** Cabeçalho com logo e dados do negócio (venda e ordem de serviço). */
export function docHead(logo, s) {
  const contact = [s.phone && `Tel./WhatsApp ${esc(s.phone)}`, s.instagram && `@${esc(s.instagram)}`].filter(Boolean).join(' · ');
  return `<header class="rc-head">
      <div class="rc-logo">${logo}</div>
      <div class="rc-store">
        <h1>${esc(s.name)}</h1>
        ${s.tagline ? `<p class="rc-tag">${esc(s.tagline)}</p>` : ''}
        ${s.document ? `<p>CNPJ/CPF ${esc(s.document)}</p>` : ''}
        ${s.address ? `<p>${esc(s.address)}</p>` : ''}
        ${contact ? `<p>${contact}</p>` : ''}
      </div>
    </header>`;
}

/** Faixa com o tipo do documento, o número e a data. */
export const docBand = (title, number, when) => `<div class="rc-band"><div><span>${esc(title)}</span><b>${esc(number)}</b></div>${when ? `<small>${esc(when)}</small>` : ''}</div>`;

/** "Recebemos de ... a importância de ..." */
export const docDecl = (who, amount, ref, how) => `<p class="rc-decl">Recebemos${who ? ` de <b>${esc(who)}</b>` : ''} a importância de <b>${money(amount)}</b> (${extenso(amount)}), ${ref}${how ? `, pago via ${esc(how)}` : ''}.</p>`;

let sealSeq = 0;
/** Carimbo redondo "PAGO" com o nome do negócio e a data. */
export function sealSvg(name, when, word = 'PAGO') {
  const id = `rcs${++sealSeq}`;
  const top = String(name || '').toUpperCase().slice(0, 24);
  return `<svg class="rc-seal" viewBox="0 0 120 120" aria-label="${esc(word)}">
    <defs><path id="${id}t" d="M21 60a39 39 0 0 1 78 0"/><path id="${id}b" d="M17 60a43 43 0 0 0 86 0"/></defs>
    <circle cx="60" cy="60" r="56" fill="none" stroke="currentColor" stroke-width="3"/>
    <circle cx="60" cy="60" r="34" fill="none" stroke="currentColor" stroke-width="1.2"/>
    <text font-size="10" font-weight="800" letter-spacing="1.6" fill="currentColor" text-anchor="middle"><textPath href="#${id}t" startOffset="50%">${esc(top)}</textPath></text>
    <text font-size="9" font-weight="700" letter-spacing="1.4" fill="currentColor" text-anchor="middle"><textPath href="#${id}b" startOffset="50%">${esc(when || '')}</textPath></text>
    <text x="60" y="66" font-size="${word.length > 6 ? 13 : 19}" font-weight="900" letter-spacing="${word.length > 6 ? 0.6 : 1.5}" fill="currentColor" text-anchor="middle">${esc(word)}</text>
    <path d="M44 74h32" stroke="currentColor" stroke-width="1.2"/>
    <path d="M13 60l3-2 3 2-3 2zM101 60l3-2 3 2-3 2z" fill="currentColor"/>
  </svg>`;
}

/** Ícone de escudo (garantia). */
export const shieldSvg = '<svg class="rc-shield" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5 4.5 5.3v6.2c0 4.6 3.1 8.6 7.5 10 4.4-1.4 7.5-5.4 7.5-10V5.3z" fill="currentColor" opacity=".14"/><path d="M12 2.5 4.5 5.3v6.2c0 4.6 3.1 8.6 7.5 10 4.4-1.4 7.5-5.4 7.5-10V5.3z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="m8.6 12.1 2.4 2.4 4.6-4.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** Topo do A4: marca à esquerda e quadro do documento à direita. */
export function docTopA4(logo, s, { title, number, when, whenLabel = 'Emissão' }) {
  const lines = [
    s.document && `CNPJ/CPF ${esc(s.document)}`,
    s.address && esc(s.address),
    [s.phone && `WhatsApp ${esc(s.phone)}`, s.instagram && `@${esc(s.instagram)}`].filter(Boolean).join('  ·  '),
  ].filter(Boolean);
  return `<div class="rc-accent"></div>
    <header class="rc-top">
      <div class="rc-brand">
        <div class="rc-logo">${logo}</div>
        <div class="rc-store"><h1>${esc(s.name)}</h1>${s.tagline ? `<p class="rc-tag">${esc(s.tagline)}</p>` : ''}${lines.map(l => `<p>${l}</p>`).join('')}</div>
      </div>
      <div class="rc-doc">
        <span>${esc(title)}</span>
        <b>${esc(number)}</b>
        ${when ? `<small>${esc(whenLabel)} · ${esc(when)}</small>` : ''}
      </div>
    </header>`;
}

/** Cartão de informação do A4 (cliente, atendimento, aparelho). */
export const infoCard = (label, main, rows = []) => `<div class="rc-card"><h6>${esc(label)}</h6>${main ? `<b>${main}</b>` : ''}${rows.filter(Boolean).map(r => `<p>${r}</p>`).join('')}</div>`;

/** Rodapé comum. */
export const docFoot = s => `<footer class="rc-foot">
      ${s.footer ? `<p class="rc-thanks">${esc(s.footer)}</p>` : ''}
      <p class="rc-legal">Documento sem valor fiscal</p>
      <p class="rc-printed">Emitido em ${datetime(nowStamp())}</p>
    </footer>`;

/** Rodapé do A4: agradecimento, contato e aviso, em uma faixa. */
export const docFootA4 = s => {
  const contact = [s.phone && `WhatsApp ${esc(s.phone)}`, s.instagram && `@${esc(s.instagram)}`, s.address && esc(s.address)].filter(Boolean).join('  ·  ');
  return `<footer class="rc-foot">
      ${s.footer ? `<p class="rc-thanks">${esc(s.footer)}</p>` : ''}
      ${contact ? `<p class="rc-contact">${contact}</p>` : ''}
      <p class="rc-legal">Documento sem valor fiscal  ·  emitido em ${datetime(nowStamp())}</p>
    </footer>`;
};

/** Forma de pagamento com parcelas e o valor pago (com a taxa do cartão, quando repassada). */
function salePay(sale) {
  const label = `${sale.payment_method}${sale.installments > 1 ? ` · ${sale.installments}x` : ''}`;
  const paid = sale.fee_passed && sale.amount_charged > sale.total + 0.004 ? sale.amount_charged : sale.total;
  return { label, paid, surcharge: round2(paid - sale.total), per: sale.installments > 1 ? paid / sale.installments : 0 };
}
const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** HTML do recibo (o mesmo para a tela e para a impressão). */
export function receiptHtml(sale, st, format) {
  if (isScheduled(sale)) return scheduleHtml(sale, st, format);
  const s = storeInfo(st);
  const items = sale.items || [];
  const units = items.reduce((a, i) => a + i.qty, 0);
  const canceled = sale.status === 'cancelada';
  const pay = salePay(sale);
  const payRows = `${pay.surcharge > 0 ? `<div><span>Acréscimo do cartão</span><span>${money(pay.surcharge)}</span></div><div class="rc-paidtotal"><span>Total pago</span><span>${money(pay.paid)}</span></div>` : ''}
        ${pay.per ? `<div class="rc-sub"><span>${sale.installments} parcelas de</span><span>${money(pay.per)}</span></div>` : ''}`;
  const rows = format === 'a4'
    ? items.map((i, n) => `<tr><td class="rc-n">${n + 1}</td><td>${esc(i.full_name)}</td><td class="r">${qtyFmt(i.qty)}</td><td class="r">${money(i.unit_price)}</td><td class="r b">${money(i.qty * i.unit_price)}</td></tr>`).join('')
    : items.map(i => `<div class="rc-item"><div class="rc-item-name">${esc(i.full_name)}</div>
        <div class="rc-item-line"><span>${qtyFmt(i.qty)} x ${money(i.unit_price)}</span><b>${money(i.qty * i.unit_price)}</b></div></div>`).join('');
  if (format === 'a4') {
    return `<div class="receipt rc-a4 rc-adega${canceled ? ' rc-canceled' : ''}">
    ${canceled ? '<div class="rc-stamp">CANCELADA</div>' : ''}
    ${docTopA4(logoSvg(s.name, { cls: 'logo rc-logo-img' }), s, { title: 'Recibo de venda', number: `Nº ${num6(sale.id)}`, when: datetime(sale.sale_date), whenLabel: 'Data da venda' })}
    <div class="rc-cards">
      ${infoCard('Cliente', esc(sale.customer || 'Consumidor'), [custRef(sale)])}
      ${infoCard('Atendimento', esc(sale.user_name || '—'), [`Pagamento: <b>${esc(pay.label)}</b>`, `${qtyFmt(units)} ${units === 1 ? 'unidade' : 'unidades'}`])}
    </div>
    <table class="rc-table"><thead><tr><th class="rc-n">#</th><th>Produto</th><th class="r">Qtd</th><th class="r">Preço unit.</th><th class="r">Total</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="rc-sum">
      <div class="rc-sum-l">
        ${canceled ? '' : `<div class="rc-paidbox">${sealSvg(s.name, date(sale.sale_date))}${docDecl(sale.customer, pay.paid, 'referente à compra acima', pay.label.replace(' · ', ' em '))}</div>`}
      </div>
      <div class="rc-totals">
        <div><span>Subtotal</span><span>${money(sale.subtotal)}</span></div>
        ${sale.discount ? `<div><span>Desconto</span><span>-${money(sale.discount)}</span></div>` : ''}
        <div class="rc-total"><span>Total</span><span>${money(sale.total)}</span></div>
        <div class="rc-pay"><span>${esc(pay.label)}</span>${canceled ? '<em class="rc-tag-off">cancelada</em>' : '<em class="rc-paid">Pago</em>'}</div>
        ${payRows}
      </div>
    </div>
    ${sale.notes ? `<p class="rc-notes"><b>Observações:</b> ${esc(sale.notes)}</p>` : ''}
    ${deliveredNote(sale)}
    ${canceled ? `<p class="rc-notes"><b>Venda cancelada</b> em ${datetime(sale.canceled_at)}${sale.cancel_reason ? `: ${esc(sale.cancel_reason)}` : ''}</p>` : ''}
    ${canceled ? '' : `<div class="rc-sign"><span>${esc(s.name)}${sale.user_name ? ` · ${esc(sale.user_name)}` : ''}</span></div>`}
    ${docFootA4(s)}
  </div>`;
  }
  return `<div class="receipt rc-${format}${canceled ? ' rc-canceled' : ''}">
    ${canceled ? '<div class="rc-stamp">CANCELADA</div>' : ''}
    ${docHead(logoSvg(s.name, { cls: 'logo rc-logo-img' }), s)}
    ${docBand('Recibo de venda', `Nº ${num6(sale.id)}`, datetime(sale.sale_date))}
    <dl class="rc-meta">
      <div><dt>Cliente</dt><dd>${esc(sale.customer || 'Consumidor')}${custRef(sale) ? `<small class="rc-cust">${custRef(sale)}</small>` : ''}</dd></div>
      <div><dt>Atendente</dt><dd>${esc(sale.user_name || '—')}</dd></div>
    </dl>
    <div class="rc-sec"><span>Itens</span><span>${qtyFmt(units)} ${units === 1 ? 'unidade' : 'unidades'}</span></div>
    ${format === 'a4'
      ? `<table class="rc-table"><thead><tr><th class="rc-n">#</th><th>Produto</th><th class="r">Qtd</th><th class="r">Preço unit.</th><th class="r">Total</th></tr></thead><tbody>${rows}</tbody></table>`
      : `<div class="rc-items">${rows}</div>`}
    <div class="rc-totals">
      ${sale.discount ? `<div><span>Subtotal</span><span>${money(sale.subtotal)}</span></div><div><span>Desconto</span><span>-${money(sale.discount)}</span></div>` : ''}
      <div class="rc-total"><span>Total</span><span>${money(sale.total)}</span></div>
      <div class="rc-pay"><span>Pagamento · ${esc(pay.label)}</span>${canceled ? '<em class="rc-tag-off">cancelada</em>' : '<em class="rc-paid">Pago</em>'}</div>
      ${payRows}
    </div>
    ${canceled ? '' : docDecl(sale.customer, pay.paid, 'referente à compra acima', pay.label.replace(' · ', ' em '))}
    ${sale.notes ? `<p class="rc-notes"><b>Observações:</b> ${esc(sale.notes)}</p>` : ''}
    ${deliveredNote(sale)}
    ${canceled ? `<p class="rc-notes"><b>Venda cancelada</b> em ${datetime(sale.canceled_at)}${sale.cancel_reason ? `: ${esc(sale.cancel_reason)}` : ''}</p>` : ''}
    ${format === 'a4' && !canceled ? `<div class="rc-sign"><span>${esc(s.name)}${sale.user_name ? ` · ${esc(sale.user_name)}` : ''}</span></div>` : ''}
    ${docFoot(s)}
  </div>`;
}

// ---------- Comprovante de agendamento ----------
/** Venda agendada ainda não entregue (e não cancelada): sai o comprovante de agendamento, não o recibo. */
export const isScheduled = sale => sale.schedule_status === 'agendada' && sale.status !== 'cancelada';
const deliveredNote = sale => (sale.schedule_status === 'entregue' && sale.delivered_at
  ? `<p class="rc-notes"><b>Venda agendada</b>, entregue em ${datetime(sale.delivered_at)}.</p>` : '');
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
/** Partes da data agendada: dia da semana, dia, mês por extenso, ano e hora. */
export function schedParts(stamp) {
  const [y, m, d] = String(stamp).slice(0, 10).split('-').map(Number);
  const wd = SEMANA[new Date(y, m - 1, d).getDay()];
  return { y, d, month: MESES[m - 1], wd, hour: String(stamp).slice(11, 16), long: `${wd}, ${d} de ${MESES[m - 1]} de ${y}` };
}
const schedPay = sale => {
  const pay = salePay(sale);
  return { ...pay, paidNow: !!sale.paid };
};

function scheduleHtml(sale, st, format) {
  const s = storeInfo(st);
  const items = sale.items || [];
  const units = items.reduce((a, i) => a + i.qty, 0);
  const p = schedParts(sale.sale_date);
  const pay = schedPay(sale);
  const who = sale.customer || 'Consumidor';
  const payRows = `${pay.surcharge > 0 ? `<div><span>Acréscimo do cartão</span><span>${money(pay.surcharge)}</span></div><div class="rc-paidtotal"><span>${pay.paidNow ? 'Total pago' : 'Total a pagar'}</span><span>${money(pay.paid)}</span></div>` : ''}
        ${pay.per ? `<div class="rc-sub"><span>${sale.installments} parcelas de</span><span>${money(pay.per)}</span></div>` : ''}`;
  const reserve = 'Os produtos deste pedido já estão separados e reservados para você até a data combinada. Apresente este comprovante na entrega ou retirada.';
  const dueText = `<b>A pagar na entrega: ${money(pay.paid)}</b><span>(${extenso(pay.paid)}) · forma combinada: ${esc(pay.label)}</span>`;
  if (format === 'a4') {
    const rows = items.map((i, n) => `<tr><td class="rc-n">${n + 1}</td><td>${esc(i.full_name)}</td><td class="r">${qtyFmt(i.qty)}</td><td class="r">${money(i.unit_price)}</td><td class="r b">${money(i.qty * i.unit_price)}</td></tr>`).join('');
    return `<div class="receipt rc-a4 rc-adega rc-schedule">
    ${docTopA4(logoSvg(s.name, { cls: 'logo rc-logo-img' }), s, { title: 'Comprovante de agendamento', number: `Nº ${num6(sale.id)}`, when: datetime(sale.created_at), whenLabel: 'Pedido feito em' })}
    <section class="rc-when">
      <div class="rc-cal" aria-hidden="true"><span>${esc(p.month.slice(0, 3))}</span><b>${p.d}</b><small>${p.y}</small></div>
      <div class="rc-when-txt">
        <h6>Entrega agendada</h6>
        <b>${esc(p.long)}</b>
        <p>às <strong>${esc(p.hour)}</strong> · ${qtyFmt(units)} ${units === 1 ? 'unidade reservada' : 'unidades reservadas'}</p>
      </div>
      <em class="rc-pill ${pay.paidNow ? 'is-paid' : 'is-due'}">${pay.paidNow ? 'Pago antecipado' : 'Pagar na entrega'}</em>
    </section>
    <div class="rc-cards">
      ${infoCard('Cliente', esc(who), [custRef(sale), sale.customer_phone && `Tel. ${esc(sale.customer_phone)}`])}
      ${infoCard('Atendimento', esc(sale.user_name || '—'), [`Pagamento: <b>${esc(pay.label)}</b>`])}
    </div>
    <table class="rc-table"><thead><tr><th class="rc-n">#</th><th>Produto reservado</th><th class="r">Qtd</th><th class="r">Preço unit.</th><th class="r">Total</th></tr></thead><tbody>${rows}</tbody></table>
    <div class="rc-sum">
      <div class="rc-sum-l">
        ${pay.paidNow
          ? `<div class="rc-paidbox">${sealSvg(s.name, date(sale.created_at))}${docDecl(sale.customer, pay.paid, `referente ao pedido agendado para ${date(sale.sale_date)}`, pay.label.replace(' · ', ' em '))}</div>`
          : `<div class="rc-paidbox">${sealSvg(s.name, date(sale.sale_date), 'AGENDADO')}<div class="rc-await">${dueText}</div></div>`}
      </div>
      <div class="rc-totals">
        <div><span>Subtotal</span><span>${money(sale.subtotal)}</span></div>
        ${sale.discount ? `<div><span>Desconto</span><span>-${money(sale.discount)}</span></div>` : ''}
        <div class="rc-total"><span>Total</span><span>${money(sale.total)}</span></div>
        <div class="rc-pay"><span>${esc(pay.label)}</span><em class="${pay.paidNow ? 'rc-paid' : 'rc-tag-off'}">${pay.paidNow ? 'Pago' : 'A pagar'}</em></div>
        ${payRows}
      </div>
    </div>
    <p class="rc-reserve">${reserve}</p>
    ${sale.notes ? `<p class="rc-notes"><b>Observações:</b> ${esc(sale.notes)}</p>` : ''}
    <div class="rc-sign"><span>${esc(s.name)}${sale.user_name ? ` · ${esc(sale.user_name)}` : ''}</span></div>
    <div class="rc-cut"><span>recorte aqui · canhoto da loja</span></div>
    <div class="rc-stub">
      <div><h6>Agendamento</h6><b>Nº ${num6(sale.id)}</b></div>
      <div><h6>Cliente</h6><b>${esc(who)}</b></div>
      <div><h6>Entrega</h6><b>${date(sale.sale_date)} · ${esc(p.hour)}</b></div>
      <div><h6>${pay.paidNow ? 'Pago' : 'Receber'}</h6><b>${money(pay.paid)}</b></div>
      <p class="rc-stub-sign"><span>Recebi os produtos acima · assinatura do cliente e data</span></p>
    </div>
    ${docFootA4(s)}
  </div>`;
  }
  const rows = items.map(i => `<div class="rc-item"><div class="rc-item-name">${esc(i.full_name)}</div>
        <div class="rc-item-line"><span>${qtyFmt(i.qty)} x ${money(i.unit_price)}</span><b>${money(i.qty * i.unit_price)}</b></div></div>`).join('');
  return `<div class="receipt rc-${format} rc-schedule">
    ${docHead(logoSvg(s.name, { cls: 'logo rc-logo-img' }), s)}
    ${docBand('Comprovante de agendamento', `Nº ${num6(sale.id)}`, `Pedido feito em ${datetime(sale.created_at)}`)}
    <div class="rc-whenbox"><small>Entrega agendada</small><b>${date(sale.sale_date)} · ${esc(p.hour)}</b><span>${esc(p.wd[0].toUpperCase() + p.wd.slice(1))}</span></div>
    <dl class="rc-meta">
      <div><dt>Cliente</dt><dd>${esc(who)}${custRef(sale) ? `<small class="rc-cust">${custRef(sale)}</small>` : ''}</dd></div>
      <div><dt>Atendente</dt><dd>${esc(sale.user_name || '—')}</dd></div>
    </dl>
    <div class="rc-sec"><span>Itens reservados</span><span>${qtyFmt(units)} ${units === 1 ? 'unidade' : 'unidades'}</span></div>
    <div class="rc-items">${rows}</div>
    <div class="rc-totals">
      ${sale.discount ? `<div><span>Subtotal</span><span>${money(sale.subtotal)}</span></div><div><span>Desconto</span><span>-${money(sale.discount)}</span></div>` : ''}
      <div class="rc-total"><span>Total</span><span>${money(sale.total)}</span></div>
      <div class="rc-pay"><span>Pagamento · ${esc(pay.label)}</span><em class="${pay.paidNow ? 'rc-paid' : 'rc-tag-off'}">${pay.paidNow ? 'Pago' : 'A pagar'}</em></div>
      ${payRows}
    </div>
    ${pay.paidNow
      ? docDecl(sale.customer, pay.paid, `referente ao pedido agendado para ${date(sale.sale_date)}`, pay.label.replace(' · ', ' em '))
      : `<p class="rc-decl rc-due">${dueText}</p>`}
    <p class="rc-reserve">${reserve}</p>
    ${sale.notes ? `<p class="rc-notes"><b>Observações:</b> ${esc(sale.notes)}</p>` : ''}
    <div class="rc-sign"><span>Recebi os produtos · cliente</span></div>
    ${docFoot(s)}
  </div>`;
}

/** Texto do comprovante de agendamento para o WhatsApp. */
function scheduleText(sale, st) {
  const s = storeInfo(st);
  const p = schedParts(sale.sale_date);
  const pay = schedPay(sale);
  return [
    `*${s.name}*`, s.tagline, '',
    `*Comprovante de agendamento Nº ${num6(sale.id)}*`,
    `📅 Entrega agendada: *${p.long}, às ${p.hour}*`,
    sale.customer ? `Cliente: ${sale.customer}${custRef(sale) ? ` (${custRef(sale)})` : ''}` : '',
    '',
    '*Produtos reservados*',
    ...sale.items.map(i => `${qtyFmt(i.qty)}x ${i.full_name} — ${money(i.qty * i.unit_price)}`),
    sale.discount ? `Desconto: -${money(sale.discount)}` : '',
    `*Total: ${money(sale.total)}*`,
    pay.surcharge > 0 ? `Acréscimo do cartão: ${money(pay.surcharge)} · total ${money(pay.paid)}` : '',
    pay.paidNow ? `Pagamento: ${pay.label} (pago antecipado)` : `*A pagar na entrega: ${money(pay.paid)}* (${pay.label})`,
    '',
    'Seus produtos estão separados e reservados até a data combinada.',
    s.footer,
    [s.phone, s.instagram && `@${s.instagram}`].filter(Boolean).join(' · '),
    '_Documento sem valor fiscal_',
  ].filter((l, i, a) => l !== '' || (a[i - 1] !== '' && i > 0)).join('\n').trim();
}

/** Texto simples do recibo, para enviar pelo WhatsApp. */
export function receiptText(sale, st) {
  if (isScheduled(sale)) return scheduleText(sale, st);
  const s = storeInfo(st);
  const lines = [
    `*${s.name}*`, s.tagline, '',
    `*Recibo de venda Nº ${num6(sale.id)}*`,
    `Data: ${datetime(sale.sale_date)}`,
    sale.customer ? `Cliente: ${sale.customer}${custRef(sale) ? ` (${custRef(sale)})` : ''}` : '',
    '',
    ...sale.items.map(i => `${qtyFmt(i.qty)}x ${i.full_name} — ${money(i.qty * i.unit_price)}`),
    `Subtotal: ${money(sale.subtotal)}`,
    sale.discount ? `Desconto: -${money(sale.discount)}` : '',
    `*Total: ${money(sale.total)}*`,
    `Pagamento: ${salePay(sale).label}${sale.status === 'cancelada' ? '' : ' (pago)'}`,
    salePay(sale).surcharge > 0 ? `Acréscimo do cartão: ${money(salePay(sale).surcharge)}\n*Total pago: ${money(salePay(sale).paid)}*` : '',
    salePay(sale).per ? `${sale.installments} parcelas de ${money(salePay(sale).per)}` : '',
    sale.status === 'cancelada' ? '*VENDA CANCELADA*' : `_${extenso(salePay(sale).paid)}_`,
    '',
    s.footer,
    [s.phone, s.instagram && `@${s.instagram}`].filter(Boolean).join(' · '),
    '_Documento sem valor fiscal_',
  ];
  return lines.filter((l, i, a) => l !== '' || (a[i - 1] !== '' && i > 0)).join('\n').trim();
}

/** Imprime só o recibo, no tamanho de papel certo. */
export function printReceipt(html, format) {
  document.getElementById('printRoot')?.remove();
  document.getElementById('printPage')?.remove();
  const root = document.createElement('div');
  root.id = 'printRoot';
  root.innerHTML = html;
  const page = document.createElement('style');
  page.id = 'printPage';
  page.textContent = format === 'a4' ? '@page { size: A4; margin: 14mm; }' : '@page { size: 80mm auto; margin: 3mm; }';
  document.body.append(root, page);
  document.body.classList.add('printing');
  const done = () => {
    document.body.classList.remove('printing');
    root.remove(); page.remove();
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  // Espera o logo carregar antes de abrir a janela de impressão
  const imgs = [...root.querySelectorAll('img')].filter(i => !i.complete);
  Promise.all(imgs.map(i => new Promise(r => { i.onload = i.onerror = r; }))).then(() => setTimeout(() => window.print(), 50));
}

/**
 * Janela de pré-visualização de um documento (recibo de venda, ordem de serviço):
 * troca de formato, impressão e envio pelo WhatsApp.
 */
export function openDocPreview({ title, format = '80mm', render, text, whatsHref, settingsHint = '', extraFoot = '', printLabel = 'Imprimir', brand, fileName = 'recibo' }) {
  let fmt = format === 'a4' ? 'a4' : format === 'cor' ? 'cor' : '80mm';
  const biz = brand || (document.body.dataset.biz === 'cell' ? 'cell' : 'adega');
  const html = f => (f === 'cor' ? ribbonHtml(render('80mm'), biz) : render(f));
  const m = openModal({
    title,
    size: 'wide',
    body: `<div class="rc-bar">
        <div class="seg" role="tablist" aria-label="Formato">
          <button class="seg-btn" data-fmt="80mm" role="tab">Cupom 80 mm</button>
          <button class="seg-btn" data-fmt="cor" role="tab">Cupom colorido</button>
          <button class="seg-btn" data-fmt="a4" role="tab">Folha A4</button>
        </div>
        <span class="faint mono-sm">${settingsHint}</span>
      </div>
      <div class="rc-preview" id="rcPreview"></div>`,
    foot: `<a class="btn left" id="rcWhats" target="_blank" rel="noopener noreferrer">${icon('chat')}Enviar por WhatsApp</a>${extraFoot}
      <button class="btn" data-close>Fechar</button>
      <button class="btn" id="rcPdf" title="Baixa o cupom colorido em PDF, do tamanho da bobina, para mandar no WhatsApp">${icon('download')}Baixar PDF</button>
      <button class="btn primary" id="rcPrint">${icon('receipt')}${printLabel}</button>`,
  });
  const paint = () => {
    m.el.querySelector('#rcPreview').innerHTML = fmt === 'cor' ? html('cor') : `<div class="rc-paper rc-paper-${fmt}">${render(fmt)}</div>`;
    m.el.querySelectorAll('[data-fmt]').forEach(b => { const on = b.dataset.fmt === fmt; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); });
  };
  paint();
  m.el.querySelector('#rcWhats').href = whatsHref || `https://wa.me/?text=${encodeURIComponent(text)}`;
  m.el.querySelector('.rc-bar').addEventListener('click', e => {
    const b = e.target.closest('[data-fmt]');
    if (b) { fmt = b.dataset.fmt; paint(); }
  });
  m.el.querySelector('#rcPrint').addEventListener('click', () => printReceipt(html(fmt), fmt === 'cor' ? '80mm' : fmt));
  m.el.querySelector('#rcPdf').addEventListener('click', e => submitting(e.currentTarget, async () => {
    if (fmt !== 'cor') { fmt = 'cor'; paint(); }
    try {
      const pdf = await htmlToPdf(html('cor'), { width: RIBBON_W, paperMm: RIBBON_MM, title });
      const how = await saveFile(pdf, `${fileName}.pdf`);
      if (how === 'downloaded') toast(`PDF baixado: ${fileName}.pdf. É só anexar na conversa do WhatsApp.`);
    } catch (err) { console.error(err); toastError(new Error('Não foi possível gerar o PDF. Use Imprimir → Salvar como PDF.')); }
  }));
  return m;
}

/** Abre a pré-visualização do recibo de uma venda. */
export async function openReceipt(saleId, ctx) {
  let sale, st;
  try {
    [sale, st] = await Promise.all([api.get(`/api/sales/${saleId}`), api.get('/api/settings')]);
  } catch (e) { toastError(e); return; }
  const sched = isScheduled(sale);
  openDocPreview({
    title: sched ? `Comprovante de agendamento · venda nº ${sale.id}` : `Recibo · venda nº ${sale.id}`,
    format: st.receipt_format,
    render: fmt => receiptHtml(sale, st, fmt),
    text: receiptText(sale, st),
    printLabel: sched ? 'Imprimir comprovante' : 'Imprimir recibo',
    brand: 'adega',
    fileName: `${sched ? 'agendamento' : 'recibo'}-${num6(sale.id)}${sale.customer ? `-${slug(sale.customer)}` : ''}`,
    settingsHint: ctx?.isAdmin?.() ? 'Dados da loja e mensagem do rodapé: <a href="#/configuracoes" data-close>Configurações → Recibo</a>' : '',
  });
}
