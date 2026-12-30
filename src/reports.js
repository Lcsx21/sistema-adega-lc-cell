import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { all, getSetting } from './db.js';
import { pnl, profitBy } from './analytics.js';
import { MOVEMENT_TYPES } from './inventory.js';
import { round2 } from './util.js';

// Tipos de coluna: text | int | money | pct | date | datetime
const profitCols = first => [
  { key: 'name', label: first, type: 'text', width: 3 },
  { key: 'units', label: 'Garrafas', type: 'int' },
  { key: 'revenue', label: 'Faturamento', type: 'money' },
  { key: 'cogs', label: 'Custo (CMV)', type: 'money' },
  { key: 'profit', label: 'Lucro bruto', type: 'money' },
  { key: 'margin', label: 'Margem', type: 'pct' },
];
const sumCols = (rows, keys) => Object.fromEntries(keys.map(k => [k, round2(rows.reduce((s, r) => s + (Number(r[k]) || 0), 0))]));
function profitReport(dim, title, first) {
  return ({ from, to }) => {
    const rows = profitBy(dim, from, to);
    const totals = sumCols(rows, ['units', 'revenue', 'cogs', 'profit']);
    totals.margin = totals.revenue > 0 ? round2((totals.profit / totals.revenue) * 100) : 0;
    totals.name = 'Total';
    return { title, columns: profitCols(first), rows, totals };
  };
}

export const REPORTS = {
  dre: {
    label: 'Demonstrativo de resultado',
    perm: 'finance.view',
    build: ({ from, to }) => {
      const p = pnl(from, to);
      const rows = [
        { line: 'Vendas brutas', value: p.gross_sales },
        { line: '(-) Descontos concedidos', value: -p.discounts },
        { line: '= Faturamento líquido', value: p.revenue, strong: true },
        { line: '(-) Custo das mercadorias vendidas (custo médio ponderado)', value: -p.cogs },
        { line: '= Lucro bruto', value: p.gross_profit, strong: true },
        { line: '(-) Despesas operacionais', value: -p.expenses },
        { line: '(-) Perdas e avarias (pelo custo)', value: -p.losses },
        { line: '(+/-) Ajustes de inventário (pelo custo)', value: p.adjustments },
        { line: '= Lucro líquido estimado', value: p.net_profit, strong: true },
        { line: 'Margem bruta', value: p.gross_margin, type: 'pct' },
        { line: 'Margem líquida', value: p.net_margin, type: 'pct' },
        { line: 'Vendas realizadas', value: p.sales, type: 'int' },
        { line: 'Garrafas vendidas', value: p.units_sold, type: 'int' },
        { line: 'Ticket médio', value: p.avg_ticket },
        { line: 'Entradas de estoque no período', value: p.purchased_total },
        { line: 'Garrafas que entraram no período', value: p.units_bought, type: 'int' },
      ];
      return { title: 'Demonstrativo de resultado', columns: [
        { key: 'line', label: 'Descrição', type: 'text', width: 4 },
        { key: 'value', label: 'Valor', type: 'money' },
      ], rows, totals: null };
    },
  },
  vendas: {
    label: 'Vendas',
    perm: 'finance.view',
    build: ({ from, to }) => {
      const rows = all(`SELECT s.id, s.sale_date, IFNULL(s.customer,'') AS customer, s.payment_method, s.subtotal, s.discount, s.total, s.cogs, s.gross_profit,
          CASE WHEN s.total > 0 THEN ROUND(s.gross_profit * 100.0 / s.total, 2) ELSE 0 END AS margin, s.status, u.name AS user_name,
          (SELECT SUM(qty) FROM sale_items i WHERE i.sale_id = s.id) AS units
        FROM sales s LEFT JOIN users u ON u.id = s.user_id WHERE date(s.sale_date) BETWEEN ? AND ? ORDER BY s.sale_date, s.id`, from, to);
      const active = rows.filter(r => r.status === 'ativa');
      const totals = { id: 'Total (ativas)', ...sumCols(active, ['units', 'subtotal', 'discount', 'total', 'cogs', 'gross_profit']) };
      totals.margin = totals.total > 0 ? round2((totals.gross_profit / totals.total) * 100) : 0;
      return { title: 'Vendas', columns: [
        { key: 'id', label: 'Nº', type: 'text' },
        { key: 'sale_date', label: 'Data', type: 'datetime' },
        { key: 'customer', label: 'Cliente', type: 'text', width: 2 },
        { key: 'payment_method', label: 'Pagamento', type: 'text' },
        { key: 'units', label: 'Garrafas', type: 'int' },
        { key: 'subtotal', label: 'Subtotal', type: 'money' },
        { key: 'discount', label: 'Desconto', type: 'money' },
        { key: 'total', label: 'Total', type: 'money' },
        { key: 'cogs', label: 'Custo', type: 'money' },
        { key: 'gross_profit', label: 'Lucro', type: 'money' },
        { key: 'margin', label: 'Margem', type: 'pct' },
        { key: 'status', label: 'Situação', type: 'text' },
        { key: 'user_name', label: 'Vendedor', type: 'text' },
      ], rows, totals };
    },
  },
  'vendas-itens': {
    label: 'Itens vendidos',
    perm: 'finance.view',
    build: ({ from, to }) => {
      const rows = all(`SELECT s.id AS sale_id, s.sale_date, b.name || ' ' || pr.name || ' ' || sz.label AS item, i.qty, i.unit_price, i.discount, i.total,
          i.unit_cost, i.cogs, i.profit, CASE WHEN i.total > 0 THEN ROUND(i.profit * 100.0 / i.total, 2) ELSE 0 END AS margin
        FROM sale_items i JOIN sales s ON s.id = i.sale_id JOIN variants v ON v.id = i.variant_id JOIN products pr ON pr.id = v.product_id
        JOIN brands b ON b.id = pr.brand_id JOIN sizes sz ON sz.id = v.size_id
        WHERE s.status = 'ativa' AND date(s.sale_date) BETWEEN ? AND ? ORDER BY s.sale_date, s.id`, from, to);
      const totals = { sale_id: 'Total', ...sumCols(rows, ['qty', 'discount', 'total', 'cogs', 'profit']) };
      totals.margin = totals.total > 0 ? round2((totals.profit / totals.total) * 100) : 0;
      return { title: 'Itens vendidos', columns: [
        { key: 'sale_id', label: 'Venda', type: 'text' },
        { key: 'sale_date', label: 'Data', type: 'datetime' },
        { key: 'item', label: 'Produto', type: 'text', width: 3 },
        { key: 'qty', label: 'Qtd', type: 'int' },
        { key: 'unit_price', label: 'Preço unit.', type: 'money' },
        { key: 'discount', label: 'Desconto', type: 'money' },
        { key: 'total', label: 'Total', type: 'money' },
        { key: 'unit_cost', label: 'Custo unit.', type: 'money' },
        { key: 'cogs', label: 'Custo', type: 'money' },
        { key: 'profit', label: 'Lucro', type: 'money' },
        { key: 'margin', label: 'Margem', type: 'pct' },
      ], rows, totals };
    },
  },
  compras: {
    label: 'Compras',
    perm: 'purchases.view',
    build: ({ from, to }) => {
      const rows = all(`SELECT p.id, p.purchase_date, IFNULL(s.name, '—') AS supplier,
          (SELECT SUM(qty) FROM purchase_items i WHERE i.purchase_id = p.id) AS units,
          p.items_total, p.freight + p.other_costs AS extras, p.total, p.status, u.name AS user_name
        FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id LEFT JOIN users u ON u.id = p.user_id
        WHERE p.purchase_date BETWEEN ? AND ? ORDER BY p.purchase_date, p.id`, from, to);
      const totals = { id: 'Total (ativas)', ...sumCols(rows.filter(r => r.status === 'ativa'), ['units', 'items_total', 'extras', 'total']) };
      return { title: 'Compras', columns: [
        { key: 'id', label: 'Nº', type: 'text' },
        { key: 'purchase_date', label: 'Data', type: 'date' },
        { key: 'supplier', label: 'Fornecedor', type: 'text', width: 2 },
        { key: 'units', label: 'Garrafas', type: 'int' },
        { key: 'items_total', label: 'Mercadorias', type: 'money' },
        { key: 'extras', label: 'Frete/despesas', type: 'money' },
        { key: 'total', label: 'Total', type: 'money' },
        { key: 'status', label: 'Situação', type: 'text' },
        { key: 'user_name', label: 'Registrado por', type: 'text' },
      ], rows, totals };
    },
  },
  'lucro-produto': { label: 'Lucro por produto', perm: 'finance.view', build: profitReport('product', 'Lucro por produto', 'Produto') },
  'lucro-item': { label: 'Lucro por produto e volume', perm: 'finance.view', build: profitReport('variant', 'Lucro por produto e volume', 'Produto / volume') },
  'lucro-marca': { label: 'Lucro por marca', perm: 'finance.view', build: profitReport('brand', 'Lucro por marca', 'Marca') },
  'lucro-tamanho': { label: 'Lucro por tamanho de garrafa', perm: 'finance.view', build: profitReport('size', 'Lucro por tamanho de garrafa', 'Volume') },
  'lucro-categoria': { label: 'Lucro por categoria', perm: 'finance.view', build: profitReport('category', 'Lucro por categoria', 'Categoria') },
  estoque: {
    label: 'Posição de estoque (atual)',
    perm: 'costs.view',
    ignoresPeriod: true,
    build: () => {
      const rows = all(`SELECT b.name || ' ' || p.name || ' ' || s.label AS item, c.name AS category, v.qty, v.min_stock, v.avg_cost, v.sale_price,
          ROUND(v.qty * v.avg_cost, 2) AS value_cost, ROUND(v.qty * v.sale_price, 2) AS value_sale,
          CASE WHEN v.sale_price > 0 AND v.avg_cost > 0 THEN ROUND((v.sale_price - v.avg_cost) * 100.0 / v.sale_price, 2) END AS margin
        FROM variants v JOIN products p ON p.id = v.product_id JOIN brands b ON b.id = p.brand_id
        JOIN categories c ON c.id = p.category_id JOIN sizes s ON s.id = v.size_id
        WHERE v.qty <> 0 ORDER BY c.sort, b.name, p.name, s.ml`);
      const totals = { item: 'Total', ...sumCols(rows, ['qty', 'value_cost', 'value_sale']) };
      return { title: 'Posição de estoque', columns: [
        { key: 'item', label: 'Produto / volume', type: 'text', width: 3 },
        { key: 'category', label: 'Categoria', type: 'text' },
        { key: 'qty', label: 'Qtd', type: 'int' },
        { key: 'min_stock', label: 'Mínimo', type: 'int' },
        { key: 'avg_cost', label: 'Custo médio', type: 'money' },
        { key: 'sale_price', label: 'Preço venda', type: 'money' },
        { key: 'value_cost', label: 'Valor (custo)', type: 'money' },
        { key: 'value_sale', label: 'Valor (venda)', type: 'money' },
        { key: 'margin', label: 'Margem', type: 'pct' },
      ], rows, totals };
    },
  },
  movimentacoes: {
    label: 'Movimentações de estoque',
    perm: 'costs.view',
    build: ({ from, to }) => {
      const rows = all(`SELECT m.movement_date, m.type, b.name || ' ' || pr.name || ' ' || sz.label AS item, m.qty, m.unit_cost, m.total_cost,
          m.qty_after, IFNULL(m.reason, '') AS reason, IFNULL(u.name, '') AS user_name,
          CASE WHEN m.ref_id IS NOT NULL THEN m.ref_type || ' #' || m.ref_id ELSE '' END AS ref
        FROM stock_movements m JOIN variants v ON v.id = m.variant_id JOIN products pr ON pr.id = v.product_id
        JOIN brands b ON b.id = pr.brand_id JOIN sizes sz ON sz.id = v.size_id LEFT JOIN users u ON u.id = m.user_id
        WHERE date(m.movement_date) BETWEEN ? AND ? ORDER BY m.id`, from, to).map(r => ({ ...r, type: MOVEMENT_TYPES[r.type] }));
      return { title: 'Movimentações de estoque', columns: [
        { key: 'movement_date', label: 'Data', type: 'datetime' },
        { key: 'type', label: 'Tipo', type: 'text' },
        { key: 'item', label: 'Produto / volume', type: 'text', width: 3 },
        { key: 'qty', label: 'Qtd', type: 'int' },
        { key: 'unit_cost', label: 'Custo unit.', type: 'money' },
        { key: 'total_cost', label: 'Valor', type: 'money' },
        { key: 'qty_after', label: 'Saldo', type: 'int' },
        { key: 'ref', label: 'Origem', type: 'text' },
        { key: 'reason', label: 'Motivo', type: 'text', width: 2 },
        { key: 'user_name', label: 'Usuário', type: 'text' },
      ], rows, totals: null };
    },
  },
  despesas: {
    label: 'Despesas operacionais',
    perm: 'finance.view',
    build: ({ from, to }) => {
      const rows = all(`SELECT e.expense_date, e.category, e.description, e.amount, IFNULL(u.name,'') AS user_name
        FROM expenses e LEFT JOIN users u ON u.id = e.user_id WHERE e.expense_date BETWEEN ? AND ? ORDER BY e.expense_date, e.id`, from, to);
      return { title: 'Despesas operacionais', columns: [
        { key: 'expense_date', label: 'Data', type: 'date' },
        { key: 'category', label: 'Categoria', type: 'text' },
        { key: 'description', label: 'Descrição', type: 'text', width: 3 },
        { key: 'amount', label: 'Valor', type: 'money' },
        { key: 'user_name', label: 'Registrado por', type: 'text' },
      ], rows, totals: { expense_date: 'Total', ...sumCols(rows, ['amount']) } };
    },
  },
  fornecedores: {
    label: 'Compras por fornecedor',
    perm: 'purchases.view',
    build: ({ from, to }) => {
      const rows = all(`SELECT IFNULL(s.name, 'Sem fornecedor') AS supplier, IFNULL(s.cnpj,'') AS cnpj, IFNULL(s.phone,'') AS phone,
          COUNT(p.id) AS purchases, (SELECT SUM(i.qty) FROM purchase_items i JOIN purchases p2 ON p2.id = i.purchase_id
            WHERE p2.status = 'ativa' AND p2.purchase_date BETWEEN ? AND ? AND IFNULL(p2.supplier_id, 0) = IFNULL(s.id, 0)) AS units,
          ROUND(SUM(p.total), 2) AS total, MAX(p.purchase_date) AS last_purchase
        FROM purchases p LEFT JOIN suppliers s ON s.id = p.supplier_id
        WHERE p.status = 'ativa' AND p.purchase_date BETWEEN ? AND ? GROUP BY s.id ORDER BY total DESC`, from, to, from, to);
      return { title: 'Compras por fornecedor', columns: [
        { key: 'supplier', label: 'Fornecedor', type: 'text', width: 2 },
        { key: 'cnpj', label: 'CNPJ', type: 'text' },
        { key: 'phone', label: 'Telefone', type: 'text' },
        { key: 'purchases', label: 'Compras', type: 'int' },
        { key: 'units', label: 'Garrafas', type: 'int' },
        { key: 'total', label: 'Total comprado', type: 'money' },
        { key: 'last_purchase', label: 'Última compra', type: 'date' },
      ], rows, totals: { supplier: 'Total', ...sumCols(rows, ['purchases', 'units', 'total']) } };
    },
  },
};

// ---------- Formatação ----------
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const fmtDate = s => (s ? s.slice(0, 10).split('-').reverse().join('/') : '');
export function fmtCell(v, type) {
  if (v === null || v === undefined || v === '') return '';
  switch (type) {
    case 'money': return typeof v === 'number' ? brl.format(v) : String(v);
    case 'pct': return typeof v === 'number' ? `${v.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%` : String(v);
    case 'int': return typeof v === 'number' ? v.toLocaleString('pt-BR') : String(v);
    case 'date': return /^\d{4}-\d{2}-\d{2}/.test(v) ? fmtDate(v) : String(v);
    case 'datetime': return /^\d{4}-\d{2}-\d{2}/.test(v) ? `${fmtDate(v)} ${String(v).slice(11, 16)}` : String(v);
    default: return String(v);
  }
}

const periodText = (rep, def, { from, to }) => def.ignoresPeriod ? `Posição em ${fmtCell(to, 'date')}` : `Período: ${from === '2000-01-01' ? 'todo o histórico' : fmtCell(from, 'date')} a ${fmtCell(to, 'date')}`;

export async function toXlsx(rep, def, period, userName) {
  const wb = new ExcelJS.Workbook();
  wb.creator = getSetting('store_name');
  wb.created = new Date();
  const ws = wb.addWorksheet(rep.title.slice(0, 31));
  const cols = rep.columns;
  ws.addRow([`${getSetting('store_name')} — ${rep.title}`]).font = { bold: true, size: 14 };
  ws.addRow([periodText(rep, def, period)]);
  ws.addRow([`Gerado em ${new Date().toLocaleString('pt-BR')} por ${userName}`]);
  ws.addRow([]);
  const header = ws.addRow(cols.map(c => c.label));
  header.font = { bold: true, color: { argb: 'FF000000' } };
  header.eachCell(cell => { cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFB800' } }; });
  const numFmt = { money: '"R$" #,##0.00;[Red]-"R$" #,##0.00', pct: '0.0"%"', int: '#,##0' };
  const addData = (r, bold) => {
    const row = ws.addRow(cols.map(c => {
      const v = r[c.key];
      if (v == null) return null;
      if (c.type === 'date' || c.type === 'datetime') return fmtCell(v, c.type);
      return v;
    }));
    cols.forEach((c, i) => {
      const type = r.type && c.key === 'value' ? r.type : c.type;
      if (numFmt[type]) row.getCell(i + 1).numFmt = numFmt[type];
    });
    if (bold || r.strong) row.font = { bold: true };
  };
  rep.rows.forEach(r => addData(r));
  if (rep.totals) addData(rep.totals, true);
  ws.columns.forEach((col, i) => { col.width = Math.max(12, (cols[i]?.width || 1) * 14); });
  return wb.xlsx.writeBuffer();
}

export function toPdf(rep, def, period, userName, stream) {
  const doc = new PDFDocument({ size: 'A4', layout: rep.columns.length > 6 ? 'landscape' : 'portrait', margin: 36, bufferPages: true });
  doc.pipe(stream);
  const W = doc.page.width - 72;
  const totalW = rep.columns.reduce((s, c) => s + (c.width || 1), 0);
  const widths = rep.columns.map(c => (W * (c.width || 1)) / totalW);
  const right = c => ['money', 'pct', 'int'].includes(c.type);
  const fontSize = rep.columns.length > 10 ? 7 : 8;

  doc.font('Helvetica-Bold').fontSize(14).text(`${getSetting('store_name')} — ${rep.title}`);
  doc.font('Helvetica').fontSize(9).fillColor('#444').text(periodText(rep, def, period));
  doc.text(`Gerado em ${new Date().toLocaleString('pt-BR')} por ${userName}`).fillColor('#000');
  doc.moveDown(0.8);

  const drawRow = (cells, { bold = false, fill = null } = {}) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
    const h = Math.max(...cells.map((t, i) => doc.heightOfString(t, { width: widths[i] - 6 }))) + 6;
    if (doc.y + h > doc.page.height - 50) { doc.addPage(); drawHeader(); doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize); }
    const y = doc.y;
    if (fill) doc.rect(36, y, W, h).fill(fill).fillColor('#000');
    let x = 36;
    cells.forEach((t, i) => {
      doc.text(t, x + 3, y + 3, { width: widths[i] - 6, align: right(rep.columns[i]) ? 'right' : 'left' });
      x += widths[i];
    });
    doc.moveTo(36, y + h).lineTo(36 + W, y + h).lineWidth(0.3).strokeColor('#BBBBBB').stroke();
    doc.y = y + h;
    doc.x = 36;
  };
  const drawHeader = () => drawRow(rep.columns.map(c => c.label), { bold: true, fill: '#FFB800' });

  drawHeader();
  if (!rep.rows.length) {
    doc.font('Helvetica').fontSize(9).text('Nenhum registro no período.', 36, doc.y + 8);
  }
  for (const r of rep.rows) {
    drawRow(rep.columns.map(c => fmtCell(r[c.key], r.type && c.key === 'value' ? r.type : c.type)), { bold: !!r.strong });
  }
  if (rep.totals) drawRow(rep.columns.map(c => fmtCell(rep.totals[c.key], c.type)), { bold: true, fill: '#EEEEEE' });

  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(i);
    doc.font('Helvetica').fontSize(7).fillColor('#777')
      .text(`Página ${i + 1} de ${range.count}`, 36, doc.page.height - 30, { width: W, align: 'right', lineBreak: false });
  }
  doc.end();
}
