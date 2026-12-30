// LC Cell: documento da ordem de serviço (orçamento, entrada do aparelho e comprovante de entrega).
import { api } from './api.js';
import { cellLogoSvg } from './brand.js';
import { STATUS, osNum, whatsLink } from './cell.js';
import { slug, custCode, docBand, docDecl, docFoot, docFootA4, docHead, docTopA4, extenso, infoCard, openDocPreview, sealSvg, shieldSvg } from './receipt.js';
import { date, datetime, esc, money, toastError } from './ui.js';

/** Data em que a garantia termina (a partir da entrega). */
export function warrantyUntil(o) {
  if (!o.delivered_at || !o.warranty_days) return null;
  const d = new Date(`${o.delivered_at.slice(0, 10)}T12:00:00`);
  d.setDate(d.getDate() + o.warranty_days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const quick = o => o.source === 'rapido';
const docTitle = o => (quick(o) ? 'Recibo de serviço' : o.status === 'orcamento' ? 'Orçamento' : o.status === 'entregue' ? 'Comprovante de serviço' : 'Ordem de serviço');

function info(cfg) {
  return {
    name: cfg.cell_name || 'LC Cell', tagline: cfg.cell_tagline || '', document: cfg.cell_document || '', address: cfg.cell_address || '',
    phone: cfg.cell_phone || '', instagram: cfg.cell_instagram || '', footer: cfg.cell_footer || '', terms: cfg.cell_terms || '',
  };
}

export function osHtml(o, cfg, format) {
  const s = info(cfg);
  const canceled = o.status === 'cancelado';
  const until = warrantyUntil(o);
  const paid = o.status === 'entregue' && o.amount_charged != null;
  const title = docTitle(o);
  // A situação só aparece quando o título não a diz (orçamento, comprovante e recibo já dizem)
  const showStatus = !canceled && !quick(o) && !['orcamento', 'entregue'].includes(o.status);
  const items = format === 'a4'
    ? `<table class="rc-table"><thead><tr><th class="rc-n">#</th><th>Serviço</th><th class="r">Garantia</th><th class="r">Valor</th></tr></thead><tbody>
        ${o.items.map((i, n) => `<tr><td class="rc-n">${n + 1}</td><td>${esc(i.description)}</td><td class="r">${i.warranty_days ? `${i.warranty_days} dias` : '—'}</td><td class="r b">${money(i.price)}</td></tr>`).join('')}</tbody></table>`
    : `<div class="rc-items">${o.items.map(i => `<div class="rc-item"><div class="rc-item-line"><span class="rc-item-name">${esc(i.description)}</span><b>${money(i.price)}</b></div>
        ${i.warranty_days ? `<div class="rc-item-line rc-sub"><span>garantia de ${i.warranty_days} dias</span></div>` : ''}</div>`).join('')}</div>`;
  const device = [
    o.device_model && `<div><span>Modelo</span><b>${esc(o.device_model)}${o.device_color ? ` · ${esc(o.device_color)}` : ''}</b></div>`,
    o.imei && `<div><span>IMEI / série</span><b>${esc(o.imei)}</b></div>`,
    !quick(o) && o.defect && `<div><span>Defeito relatado</span><b>${esc(o.defect)}</b></div>`,
    o.device_condition && `<div><span>Estado na entrada</span><b>${esc(o.device_condition)}</b></div>`,
  ].filter(Boolean).join('');
  let pay = '';
  if (paid) {
    pay = `<div class="rc-pay"><span>${esc(o.payment_method)}${o.installments > 1 ? ` · ${o.installments}x` : ''}</span><em class="rc-paid">Pago</em></div>
      ${o.amount_charged > o.total + 0.004 ? `<div><span>Valor pago (inclui taxa do cartão de ${money(o.amount_charged - o.total)})</span><span>${money(o.amount_charged)}</span></div>` : ''}`;
  } else if (canceled) {
    pay = '<div class="rc-pay"><span>Ordem cancelada</span><em class="rc-tag-off">cancelada</em></div>';
  } else if (o.status === 'orcamento') {
    pay = '<div class="rc-pay"><span>Aguardando sua aprovação</span><em class="rc-tag-off">orçamento</em></div>';
  } else {
    pay = `<div class="rc-pay"><span>A pagar na retirada</span><em class="rc-tag-off">${money(o.total)}</em></div>`;
  }
  if (format === 'a4') {
    const statusBox = paid ? '' : canceled ? ''
      : o.status === 'orcamento' ? `<div class="rc-await"><b>Orçamento aguardando sua aprovação</b><span>Total de ${money(o.total)} (${extenso(o.total)}).</span></div>`
      : `<div class="rc-await"><b>A pagar na retirada: ${money(o.total)}</b><span>Situação atual: ${STATUS[o.status]?.label || o.status}.</span></div>`;
    return `<div class="receipt rc-a4 rc-cell${canceled ? ' rc-canceled' : ''}">
    ${canceled ? '<div class="rc-stamp">CANCELADA</div>' : ''}
    ${docTopA4(cellLogoSvg(s.name, { cls: 'logo rc-logo-img' }), s, { title, number: `OS ${osNum(o.id)}`, when: datetime(o.created_at), whenLabel: quick(o) ? 'Data' : 'Entrada' })}
    <div class="rc-cards">
      ${infoCard('Cliente', esc(o.customer || 'Não informado'), [o.customer_code && `cód. ${custCode(o.customer_code)}`, o.customer_phone && `Telefone: ${esc(o.customer_phone)}`])}
      ${device ? infoCard('Aparelho', o.device_model ? `${esc(o.device_model)}${o.device_color ? ` · ${esc(o.device_color)}` : ''}` : '', [
        o.imei && `IMEI / série: ${esc(o.imei)}`,
        !quick(o) && o.defect && `Defeito relatado: ${esc(o.defect)}`,
        o.device_condition && `Estado na entrada: ${esc(o.device_condition)}`,
      ]) : ''}
      ${showStatus || (o.status === 'entregue' && o.delivered_at && !quick(o)) ? infoCard('Andamento', showStatus ? (STATUS[o.status]?.label || o.status) : 'Entregue', [o.status === 'entregue' && o.delivered_at ? `Entregue em ${datetime(o.delivered_at)}` : '']) : ''}
    </div>
    ${items}
    <div class="rc-sum">
      <div class="rc-sum-l">
        ${paid ? `<div class="rc-paidbox">${sealSvg(s.name, date(o.delivered_at || o.created_at))}${docDecl(o.customer, o.amount_charged, `referente ${o.items.length === 1 ? 'ao serviço' : 'aos serviços'} acima`, `${o.payment_method}${o.installments > 1 ? ` em ${o.installments}x` : ''}`)}</div>` : statusBox}
      </div>
      <div class="rc-totals">
        <div><span>Subtotal</span><span>${money(o.subtotal ?? o.total)}</span></div>
        ${o.discount ? `<div><span>Desconto</span><span>-${money(o.discount)}</span></div>` : ''}
        <div class="rc-total"><span>Total</span><span>${money(o.total)}</span></div>
        ${pay}
      </div>
    </div>
    ${o.warranty_days && !canceled ? `<div class="rc-guar">${shieldSvg}<div><b>Garantia de ${o.warranty_days} dias</b><span>${until ? `Válida até ${date(until)}` : 'Contada a partir da entrega do aparelho'}</span>${s.terms ? `<p>${esc(s.terms)}</p>` : ''}</div></div>` : ''}
    ${o.notes ? `<p class="rc-notes"><b>Observações:</b> ${esc(o.notes)}</p>` : ''}
    ${canceled ? `<p class="rc-notes"><b>Ordem cancelada</b> em ${datetime(o.canceled_at)}${o.cancel_reason ? `: ${esc(o.cancel_reason)}` : ''}</p>` : ''}
    ${!canceled && !quick(o) ? `<div class="rc-sign"><span>Assinatura do cliente</span><span>${esc(s.name)}</span></div>` : ''}
    ${docFootA4(s)}
  </div>`;
  }
  return `<div class="receipt rc-${format}${canceled ? ' rc-canceled' : ''}">
    ${canceled ? '<div class="rc-stamp">CANCELADA</div>' : ''}
    ${docHead(cellLogoSvg(s.name, { cls: 'logo rc-logo-img' }), s)}
    ${docBand(title, `OS ${osNum(o.id)}`, `${quick(o) ? '' : 'Entrada '}${datetime(o.created_at)}`)}
    <dl class="rc-meta">
      <div><dt>Cliente</dt><dd>${esc(o.customer || 'Não informado')}${o.customer_code ? `<small class="rc-cust">cód. ${custCode(o.customer_code)}</small>` : ''}</dd></div>
      ${o.customer_phone ? `<div><dt>Telefone</dt><dd>${esc(o.customer_phone)}</dd></div>` : ''}
      ${showStatus ? `<div><dt>Situação</dt><dd>${STATUS[o.status]?.label || o.status}</dd></div>` : ''}
      ${o.status === 'entregue' && o.delivered_at && !quick(o) ? `<div><dt>Entregue em</dt><dd>${datetime(o.delivered_at)}</dd></div>` : ''}
    </dl>
    ${device ? `<div class="rc-sec"><span>Aparelho</span></div><div class="rc-device">${device}</div>` : ''}
    <div class="rc-sec"><span>Serviços</span><span>${o.items.length} ${o.items.length === 1 ? 'item' : 'itens'}</span></div>
    ${items}
    <div class="rc-totals">
      ${o.discount ? `<div><span>Subtotal</span><span>${money(o.subtotal)}</span></div><div><span>Desconto</span><span>-${money(o.discount)}</span></div>` : ''}
      <div class="rc-total"><span>Total</span><span>${money(o.total)}</span></div>
      ${pay}
    </div>
    ${paid ? docDecl(o.customer, o.amount_charged, `referente ${o.items.length === 1 ? 'ao serviço' : 'aos serviços'} acima`, '') : ''}
    ${o.warranty_days && !canceled ? `<div class="rc-warranty">${shieldSvg}<b>Garantia de ${o.warranty_days} dias</b><span>${until ? `válida até ${date(until)}` : 'a partir da entrega do aparelho'}</span></div>` : ''}
    ${o.notes ? `<p class="rc-notes"><b>Observações:</b> ${esc(o.notes)}</p>` : ''}
    ${canceled ? `<p class="rc-notes"><b>Ordem cancelada</b> em ${datetime(o.canceled_at)}${o.cancel_reason ? `: ${esc(o.cancel_reason)}` : ''}</p>` : ''}
    ${s.terms && !canceled ? `<p class="rc-terms">${esc(s.terms)}</p>` : ''}
    ${!canceled && !quick(o) ? `<div class="rc-sign"><span>Assinatura do cliente</span>${format === 'a4' ? `<span>${esc(s.name)}</span>` : ''}</div>` : ''}
    ${docFoot(s)}
  </div>`;
}

export function osText(o, cfg) {
  const s = info(cfg);
  const until = warrantyUntil(o);
  const lines = [
    `*${s.name}*`, s.tagline, '',
    `*${docTitle(o)} OS ${osNum(o.id)}*`,
    `Data: ${datetime(o.created_at)}`,
    o.customer ? `Cliente: ${o.customer}` : '',
    o.device_model ? `Aparelho: ${o.device_model}${o.device_color ? ` (${o.device_color})` : ''}` : '',
    quick(o) ? '' : `Situação: ${STATUS[o.status]?.label || o.status}`,
    '',
    ...o.items.map(i => `• ${i.description}: ${money(i.price)}`),
    o.discount ? `Desconto: -${money(o.discount)}` : '',
    `*Total: ${money(o.total)}*`,
    o.status === 'entregue' && o.amount_charged != null ? `Pago: ${money(o.amount_charged)} (${o.payment_method}${o.installments > 1 ? ` ${o.installments}x` : ''})\n_${extenso(o.amount_charged)}_` : '',
    o.status === 'orcamento' ? '_Aguardando sua aprovação_' : '',
    o.warranty_days ? `Garantia: ${o.warranty_days} dias${until ? `, até ${date(until)}` : ' a partir da entrega'}` : '',
    '',
    s.footer,
    [s.phone, s.instagram && `@${s.instagram}`].filter(Boolean).join(' · '),
  ];
  return lines.filter((l, i, a) => l !== '' || (a[i - 1] !== '' && i > 0)).join('\n').trim();
}

/** Pré-visualização da ordem de serviço, com impressão e WhatsApp para o cliente. */
export async function openOsDoc(id, ctx) {
  let o, cfg;
  try {
    [o, cfg] = await Promise.all([api.get(`/api/repairs/orders/${id}`), api.get('/api/repairs/config')]);
  } catch (e) { toastError(e); return; }
  openDocPreview({
    title: `${docTitle(o)} · OS ${osNum(o.id)}`,
    format: '80mm',
    render: fmt => osHtml(o, cfg, fmt),
    text: osText(o, cfg),
    whatsHref: whatsLink(o.customer_phone, osText(o, cfg)),
    brand: 'cell',
    fileName: `${slug(docTitle(o))}-${osNum(o.id)}${o.customer ? `-${slug(o.customer)}` : ''}`,
    settingsHint: ctx?.can?.('repairs.config') ? 'Dados do LC Cell e termos da garantia: <a href="#/servicos" data-close>Serviços e preços</a>' : '',
  });
}
