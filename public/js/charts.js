import { esc, money } from './ui.js';

// Paleta validada (CVD, luminosidade e contraste) sobre o card #171715.
// Lucro (verde) é sempre linha e custo (azul) sempre barra: a forma diferencia os dois.
export const C1 = '#C48D2A'; // faturamento / série principal (dourado)
export const C2 = '#5B9BE6'; // custo / compras (azul)
export const C3 = '#3FAF7A'; // lucro (verde)
const GRID = 'rgba(255,255,255,.06)';
const TEXT = '#99958B';

const MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export function bucketLabel(key, gran) {
  if (gran === 'month') { const [y, m] = key.split('-'); return `${MONTHS[Number(m) - 1]}/${y.slice(2)}`; }
  const [, m, d] = key.split('-');
  return `${d}/${m}`;
}
export function bucketLong(key, gran) {
  if (gran === 'month') { const [y, m] = key.split('-'); return `${MONTHS[Number(m) - 1]} de ${y}`; }
  const [y, m, d] = key.split('-');
  return gran === 'week' ? `Semana de ${d}/${m}/${y}` : `${d}/${m}/${y}`;
}

let configured = false;
function setup() {
  if (configured || !window.Chart) return;
  const { Chart } = window;
  Chart.defaults.font.family = "'Jakarta', 'Plus Jakarta Sans', system-ui, sans-serif";
  Chart.defaults.font.size = 12;
  Chart.defaults.color = TEXT;
  Chart.defaults.borderColor = GRID;
  Chart.defaults.animation.duration = 500;
  Chart.defaults.plugins.legend.display = false;
  Object.assign(Chart.defaults.plugins.tooltip, {
    backgroundColor: '#24231F', borderColor: '#3A3833', borderWidth: 1, cornerRadius: 10,
    titleColor: '#F5F3EE', bodyColor: '#F5F3EE', padding: 12, boxPadding: 6, usePointStyle: true,
    titleFont: { weight: '700', size: 13 }, bodyFont: { size: 12.5 },
  });
  configured = true;
}

const shortMoney = v => {
  const a = Math.abs(v);
  if (a >= 1e6) return `R$ ${(v / 1e6).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mi`;
  if (a >= 1e3) return `R$ ${(v / 1e3).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} mil`;
  return `R$ ${v.toLocaleString('pt-BR', { maximumFractionDigits: 0 })}`;
};

function areaFill(color) {
  return ctx => {
    const { chart } = ctx;
    const { ctx: c, chartArea } = chart;
    if (!chartArea) return 'transparent';
    const g = c.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
    g.addColorStop(0, `${color}38`);
    g.addColorStop(1, `${color}00`);
    return g;
  };
}

/**
 * Gráfico de barras e/ou linhas numa única escala (nunca eixo duplo).
 * series: [{ label, data, color, type?: 'bar'|'line', fill?: boolean }]
 */
export function drawChart(canvas, { type = 'bar', labels, longLabels, series, valueFmt = money }) {
  setup();
  if (!window.Chart) return null;
  const existing = window.Chart.getChart(canvas);
  if (existing) existing.destroy();
  const many = labels.length > 20;
  return new window.Chart(canvas, {
    type,
    data: {
      labels,
      datasets: series.map((s, i) => {
        const t = s.type || type;
        const isLine = t === 'line';
        return {
          type: t,
          label: s.label,
          data: s.data,
          order: isLine ? 0 : 1 + i,
          backgroundColor: isLine ? (s.fill ? areaFill(s.color) : s.color) : s.color,
          borderColor: s.color,
          borderWidth: isLine ? 2.5 : 0,
          pointRadius: isLine ? (many ? 0 : 3) : undefined,
          pointBackgroundColor: s.color,
          pointBorderColor: '#171715',
          pointBorderWidth: 2,
          pointHoverRadius: 6,
          pointHoverBorderWidth: 3,
          tension: 0.35,
          fill: isLine && !!s.fill,
          borderRadius: 6,
          borderSkipped: 'start',
          maxBarThickness: 30,
          categoryPercentage: series.filter(x => (x.type || type) === 'bar').length > 1 ? 0.72 : 0.62,
          barPercentage: 0.88,
        };
      }),
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      layout: { padding: { top: 6 } },
      scales: {
        x: { grid: { display: false }, border: { display: false }, ticks: { maxRotation: 0, autoSkipPadding: 14 } },
        y: {
          beginAtZero: true, grid: { color: GRID }, border: { display: false }, grace: '8%',
          ticks: { padding: 8, callback: v => (valueFmt === money ? shortMoney(v) : v.toLocaleString('pt-BR')) },
        },
      },
      plugins: {
        tooltip: {
          callbacks: {
            title: items => (longLabels ? longLabels[items[0].dataIndex] : items[0].label),
            label: item => ` ${item.dataset.label}: ${valueFmt(item.raw)}`,
          },
        },
      },
    },
  });
}

/** Tabela equivalente ao gráfico (acessibilidade e conferência dos números). */
export function chartTable({ longLabels, series, valueFmt = money }) {
  return `<div class="table-wrap" style="max-height:300px"><table>
    <thead><tr><th>Período</th>${series.map(s => `<th class="num">${esc(s.label)}</th>`).join('')}</tr></thead>
    <tbody>${longLabels.map((l, i) => `<tr><td>${esc(l)}</td>${series.map(s => `<td class="num">${valueFmt(s.data[i])}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>`;
}

export function legend(series, defaultType = 'bar') {
  return `<div class="legend">${series.map(s => `<span><i class="${(s.type || defaultType) === 'line' ? 'is-line' : ''}" style="background:${s.color}"></i>${esc(s.label)}</span>`).join('')}</div>`;
}
