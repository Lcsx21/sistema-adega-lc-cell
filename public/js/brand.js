// Identidade visual: logos (emblemas com o monograma da loja) e ilustrações dos banners.
// Tudo em SVG desenhado aqui, sem imagens externas. A loja também pode enviar a própria
// imagem de logo e uma foto para o banner (servidas por /api/brand/logo e /api/brand/banner).

const STOP = new Set(['adega', 'do', 'da', 'de', 'dos', 'das', 'e', 'the', 'casa', 'emporio', 'empório', 'bar']);

/** Monograma da loja: "Adega do LC" -> "LC"; "Empório Central" -> "C"; "Minha Adega" -> "MA". */
export function monogram(name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean);
  const caps = words.find(w => /^[A-ZÀ-Ý0-9]{2,3}$/.test(w));
  if (caps) return caps;
  const meaningful = words.filter(w => !STOP.has(w.toLowerCase()));
  const src = meaningful.length ? meaningful : words;
  return (src.slice(0, 2).map(w => w[0]).join('') || 'A').toUpperCase();
}

export const LOGO_STYLES = [
  { id: 'garrafa', label: 'Garrafa' },
  { id: 'selo', label: 'Selo' },
  { id: 'brasao', label: 'Brasão' },
  { id: 'barril', label: 'Barril' },
  { id: 'copo', label: 'Copo' },
  { id: 'monograma', label: 'Monograma' },
];

export const BANNER_STYLES = [
  { id: 'garrafas', label: 'Garrafas' },
  { id: 'barris', label: 'Barris' },
  { id: 'brinde', label: 'Brinde' },
  { id: 'deco', label: 'Art déco' },
];

/** Preferências de marca da loja (vindas das configurações). */
const cfg = { logo: 'garrafa', initials: '', banner: 'garrafas', logoV: '', bannerV: '' };
export function setBrand(c = {}) {
  for (const k of Object.keys(cfg)) if (c[k] !== undefined && c[k] !== null) cfg[k] = String(c[k]);
}
export const getBrand = () => ({ ...cfg });
export const logoUrl = v => `/api/brand/logo?v=${encodeURIComponent(v)}`;
export const bannerUrl = v => `/api/brand/banner?v=${encodeURIComponent(v)}`;

let uid = 0;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const SANS = "Jakarta, 'Plus Jakarta Sans', system-ui, sans-serif";
const SERIF = "Georgia, 'Times New Roman', serif";
const r1 = n => Math.round(n * 10) / 10;

function defs(id) {
  return `<defs>
      <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFE1A0"/><stop offset=".45" stop-color="#F5BD45"/><stop offset="1" stop-color="#A8721A"/></linearGradient>
      <linearGradient id="${id}b" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2E2414"/><stop offset="1" stop-color="#0F0C07"/></linearGradient>
      <radialGradient id="${id}r" cx=".5" cy=".35" r=".6"><stop offset="0" stop-color="#F5BD45" stop-opacity=".28"/><stop offset="1" stop-color="#F5BD45" stop-opacity="0"/></radialGradient>
      <linearGradient id="${id}w" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#5E3810"/><stop offset=".5" stop-color="#C98A34"/><stop offset="1" stop-color="#5E3810"/></linearGradient>
    </defs>`;
}
const frame = id => `<rect x="1" y="1" width="62" height="62" rx="18" fill="url(#${id}b)"/>
    <rect x="1" y="1" width="62" height="62" rx="18" fill="url(#${id}r)"/>
    <rect x="1.5" y="1.5" width="61" height="61" rx="17.5" fill="none" stroke="url(#${id}g)" stroke-opacity=".55"/>`;

/** Estrela de quatro pontas (brilho) centrada em x,y. */
function star(x, y, s, attrs = '') {
  const a = r1(s * .28), b = r1(s * .72);
  return `<path d="M${x} ${r1(y - s)}l${a} ${b} ${b} ${a}-${b} ${a}-${a} ${b}-${a}-${b}-${b}-${a} ${b}-${a}z" ${attrs}/>`;
}

/** Folhas de louro ao longo de um arco (ângulos em graus, 90 = embaixo). */
function laurel(cx, cy, r, a0, a1, n, fill) {
  const pt = a => [r1(cx + r * Math.cos(a * Math.PI / 180)), r1(cy + r * Math.sin(a * Math.PI / 180))];
  const [x0, y0] = pt(a0), [x1, y1] = pt(a1);
  let out = `<path d="M${x0} ${y0}A${r} ${r} 0 0 ${a1 > a0 ? 1 : 0} ${x1} ${y1}" fill="none" stroke="${fill}" stroke-width=".7" stroke-linecap="round"/>`;
  for (let i = 0; i < n; i++) {
    const a = a0 + (a1 - a0) * (i + .5) / n;
    const rad = a * Math.PI / 180;
    const tan = a + (a1 > a0 ? 90 : -90);
    for (const side of [-1, 1]) {
      const x = r1(cx + (r + side * 1.5) * Math.cos(rad)), y = r1(cy + (r + side * 1.5) * Math.sin(rad));
      out += `<ellipse cx="${x}" cy="${y}" rx="2.5" ry="1" transform="rotate(${r1(tan + side * 32)} ${x} ${y})" fill="${fill}"/>`;
    }
  }
  return out;
}

const LOGOS = {
  garrafa(id, mono) {
    const fs = mono.length >= 3 ? 5.2 : 8.6;
    return `${frame(id)}
    <circle cx="32" cy="33" r="24" fill="none" stroke="url(#${id}g)" stroke-opacity=".22" stroke-dasharray="1.2 2.4"/>
    <path d="M28.6 8.5h6.8v3.2h-.5v7.1c0 1.5.8 2.9 2 3.7 3.4 2.3 5.3 5.6 5.3 9.6V51.5a3 3 0 0 1-3 3H24.8a3 3 0 0 1-3-3V32.1c0-4 1.9-7.3 5.3-9.6 1.2-.8 2-2.2 2-3.7v-7.1h-.5z" fill="url(#${id}g)"/>
    <rect x="28.6" y="8.5" width="6.8" height="3.2" rx="1" fill="#7A5313" opacity=".55"/>
    <rect x="24.6" y="33.5" width="14.8" height="12.6" rx="2.2" fill="#15110A"/>
    <rect x="24.6" y="33.5" width="14.8" height="12.6" rx="2.2" fill="none" stroke="#FFE1A0" stroke-opacity=".35" stroke-width=".6"/>
    <text x="32" y="42.6" text-anchor="middle" font-family="${SANS}" font-weight="800" font-size="${fs}" letter-spacing=".4" fill="url(#${id}g)">${esc(mono)}</text>
    <path d="M25.8 30.2c.7-2.7 2.2-4.8 4.3-6.3" fill="none" stroke="#FFF4D6" stroke-opacity=".75" stroke-width="1.4" stroke-linecap="round"/>`;
  },

  selo(id, mono, name) {
    const base = String(name || mono).toUpperCase().trim().slice(0, 34);
    const times = Math.max(1, Math.round(30 / (base.length + 3)));
    const ring = `${Array(times).fill(base).join(' • ')} • `;
    const fs = mono.length >= 3 ? 9.5 : mono.length === 1 ? 15 : 12.5;
    return `${frame(id)}
    <circle cx="32" cy="32" r="25.6" fill="none" stroke="url(#${id}g)" stroke-width="1.3"/>
    <circle cx="32" cy="32" r="17.4" fill="#120E08" stroke="url(#${id}g)" stroke-opacity=".7" stroke-width=".8"/>
    <path id="${id}c" d="M32 32m-20.6 0a20.6 20.6 0 1 1 41.2 0a20.6 20.6 0 1 1-41.2 0" fill="none"/>
    <text font-family="${SANS}" font-weight="700" font-size="4.6" fill="url(#${id}g)"><textPath href="#${id}c" textLength="128.5" lengthAdjust="spacing">${esc(ring)}</textPath></text>
    ${star(32, 21.4, 2.2, `fill="url(#${id}g)"`)}
    <text x="32" y="${r1(32 + fs * .36)}" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="${fs}" fill="url(#${id}g)">${esc(mono)}</text>
    <path d="M25 41.6h14" stroke="url(#${id}g)" stroke-opacity=".7" stroke-width=".7" stroke-linecap="round"/>`;
  },

  brasao(id, mono) {
    const fs = mono.length >= 3 ? 7.6 : mono.length === 1 ? 13 : 10.6;
    return `${frame(id)}
    ${laurel(32, 34, 19.5, 118, 212, 5, `url(#${id}g)`)}
    ${laurel(32, 34, 19.5, 62, -32, 5, `url(#${id}g)`)}
    <path d="M25.6 14.6l-1.3-6.4 4.3 3L32 6.4l3.4 4.8 4.3-3-1.3 6.4z" fill="url(#${id}g)"/>
    <circle cx="24.3" cy="7.6" r="1" fill="#FFE1A0"/><circle cx="32" cy="5.6" r="1.1" fill="#FFE1A0"/><circle cx="39.7" cy="7.6" r="1" fill="#FFE1A0"/>
    <path d="M32 16.8l12.2 3.4v10.9c0 9-5 15.4-12.2 19.4-7.2-4-12.2-10.4-12.2-19.4V20.2z" fill="#15110A" stroke="url(#${id}g)" stroke-width="1.5" stroke-linejoin="round"/>
    <path d="M32 19.9l9.4 2.6v8.8c0 7.2-3.9 12.4-9.4 15.8-5.5-3.4-9.4-8.6-9.4-15.8v-8.8z" fill="none" stroke="url(#${id}g)" stroke-opacity=".45" stroke-width=".6"/>
    <text x="32" y="${r1(33.4 + fs * .36)}" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="${fs}" fill="url(#${id}g)">${esc(mono)}</text>`;
  },

  barril(id, mono) {
    const fs = mono.length >= 3 ? 5.6 : 7.4;
    const body = 'M20 12.6c8-2.4 16-2.4 24 0 3.2 6 4.8 12.4 4.8 19.4s-1.6 13.4-4.8 19.4c-8 2.4-16 2.4-24 0-3.2-6-4.8-12.4-4.8-19.4s1.6-13.4 4.8-19.4z';
    return `${frame(id)}
    <path d="${body}" fill="url(#${id}w)"/>
    <g fill="none" stroke="#2A1806" stroke-opacity=".5" stroke-width=".7">
      <path d="M25.2 11.4c-1.4 6.6-2.1 13.4-2.1 20.6s.7 14 2.1 20.6"/><path d="M38.8 11.4c1.4 6.6 2.1 13.4 2.1 20.6s-.7 14-2.1 20.6"/><path d="M32 10.8v42.4"/>
    </g>
    <path d="${body}" fill="none" stroke="url(#${id}g)" stroke-width="1.2"/>
    <g fill="none" stroke-linecap="round">
      <path d="M17.6 19.6c9.4-2.2 19.4-2.2 28.8 0" stroke="#1A1208" stroke-width="2.8"/><path d="M17.6 19.6c9.4-2.2 19.4-2.2 28.8 0" stroke="url(#${id}g)" stroke-width=".9"/>
      <path d="M17.6 44.4c9.4 2.2 19.4 2.2 28.8 0" stroke="#1A1208" stroke-width="2.8"/><path d="M17.6 44.4c9.4 2.2 19.4 2.2 28.8 0" stroke="url(#${id}g)" stroke-width=".9"/>
    </g>
    <rect x="22.4" y="26.4" width="19.2" height="11.2" rx="2.4" fill="#15110A" stroke="url(#${id}g)" stroke-width=".8"/>
    <text x="32" y="${r1(32 + fs * .36)}" text-anchor="middle" font-family="${SANS}" font-weight="800" font-size="${fs}" letter-spacing=".3" fill="url(#${id}g)">${esc(mono)}</text>
    <path d="M21.6 15.4c-1.4 4.4-2.2 9-2.4 13.8" fill="none" stroke="#FFE7B0" stroke-opacity=".5" stroke-width="1.3" stroke-linecap="round"/>`;
  },

  copo(id, mono) {
    const fs = mono.length >= 3 ? 6.6 : 8.4;
    const glass = 'M16.6 16.6h30.8l-2.6 31.6a4.6 4.6 0 0 1-4.6 4.2H23.8a4.6 4.6 0 0 1-4.6-4.2z';
    return `${frame(id)}
    <path d="${glass}" fill="#FFF4D6" fill-opacity=".06"/>
    <path d="M17.9 32.8h28.2l-1.3 15.4a4.6 4.6 0 0 1-4.6 4.2H23.8a4.6 4.6 0 0 1-4.6-4.2z" fill="url(#${id}g)"/>
    <path d="M18.4 32.8h27.2" stroke="#FFF4D6" stroke-opacity=".7" stroke-width=".8"/>
    <rect x="21.4" y="25.6" width="9.4" height="9.4" rx="2.2" transform="rotate(-12 26.1 30.3)" fill="#FFF4D6" fill-opacity=".2" stroke="#FFF4D6" stroke-opacity=".75" stroke-width=".7"/>
    <rect x="31.6" y="27.4" width="8.4" height="8.4" rx="2" transform="rotate(15 35.8 31.6)" fill="#FFF4D6" fill-opacity=".16" stroke="#FFF4D6" stroke-opacity=".65" stroke-width=".7"/>
    <text x="32" y="${r1(44.2 + fs * .36)}" text-anchor="middle" font-family="${SANS}" font-weight="800" font-size="${fs}" letter-spacing=".4" fill="#3A2507">${esc(mono)}</text>
    <path d="${glass}" fill="none" stroke="url(#${id}g)" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M20.2 19.6l1.9 24" stroke="#FFF4D6" stroke-opacity=".4" stroke-width="1.2" stroke-linecap="round"/>
    ${star(47.5, 11.5, 3, 'fill="#FFE1A0" opacity=".85"')}${star(13.5, 24, 1.8, 'fill="#FFE1A0" opacity=".6"')}`;
  },

  monograma(id, mono) {
    const fs = mono.length >= 3 ? 10.5 : mono.length === 1 ? 20 : 14.5;
    let rays = '';
    for (let a = 0; a < 360; a += 10) {
      const rad = a * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
      rays += `M${r1(32 + 17 * c)} ${r1(32 + 17 * s)}L${r1(32 + 28.5 * c)} ${r1(32 + 28.5 * s)}`;
    }
    return `${frame(id)}
    <path d="${rays}" stroke="url(#${id}g)" stroke-opacity=".32" stroke-width=".6"/>
    <path d="M32 8.6L55.4 32 32 55.4 8.6 32z" fill="#120E08" stroke="url(#${id}g)" stroke-width="1.3" stroke-linejoin="round"/>
    <path d="M32 13L51 32 32 51 13 32z" fill="none" stroke="url(#${id}g)" stroke-opacity=".45" stroke-width=".6"/>
    <path d="M27.4 21.4h9.2M27.4 42.6h9.2" stroke="url(#${id}g)" stroke-opacity=".75" stroke-width=".8" stroke-linecap="round"/>
    <circle cx="32" cy="17.4" r=".9" fill="#FFE1A0"/><circle cx="32" cy="46.6" r=".9" fill="#FFE1A0"/>
    <text x="32" y="${r1(32 + fs * .35)}" text-anchor="middle" font-family="${SERIF}" font-weight="700" font-size="${fs}" fill="url(#${id}g)">${esc(mono)}</text>`;
  },
};

/** Logo da loja: emblema em SVG no estilo escolhido, ou a imagem enviada. */
export function logoSvg(name, { cls = 'logo', style = cfg.logo, initials = cfg.initials, logoV = cfg.logoV } = {}) {
  if (style === 'imagem' && logoV) return `<img class="${cls} logo-img" src="${logoUrl(logoV)}" alt="Logo ${esc(name || '')}">`;
  const id = `lg${++uid}`;
  const mono = (String(initials || '').trim() || monogram(name)).toUpperCase().slice(0, 3);
  const draw = LOGOS[style] || LOGOS.garrafa;
  return `<svg class="${cls}" viewBox="0 0 64 64" role="img" aria-label="Logo ${esc(name || '')}">
    ${defs(id)}
    ${draw(id, mono, name)}
  </svg>`;
}

/** Favicon com o logo da loja. */
export function faviconHref(name) {
  if (cfg.logo === 'imagem' && cfg.logoV) return logoUrl(cfg.logoV);
  const svg = logoSvg(name).replace(/class="logo" /, 'xmlns="http://www.w3.org/2000/svg" ').replace(/\s+role="img"[^>]*?>/, '>');
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function artDefs(id) {
  return `<defs>
      <linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFD98A"/><stop offset="1" stop-color="#B07A1E"/></linearGradient>
      <linearGradient id="${id}l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F5BD45" stop-opacity=".55"/><stop offset="1" stop-color="#C4831F" stop-opacity=".85"/></linearGradient>
      <linearGradient id="${id}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#F5BD45" stop-opacity=".16"/><stop offset="1" stop-color="#F5BD45" stop-opacity=".02"/></linearGradient>
      <radialGradient id="${id}h" cx=".6" cy=".55" r=".55"><stop offset="0" stop-color="#F5BD45" stop-opacity=".22"/><stop offset="1" stop-color="#F5BD45" stop-opacity="0"/></radialGradient>
      <radialGradient id="${id}w" cx=".42" cy=".38" r=".7"><stop offset="0" stop-color="#C98A34" stop-opacity=".5"/><stop offset="1" stop-color="#6E4212" stop-opacity=".22"/></radialGradient>
    </defs>`;
}
const sparkles = `<g fill="#FFE1A0">
      <path d="M180 52l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" opacity=".7"/>
      <path d="M402 70l1.4 3.6 3.6 1.4-3.6 1.4-1.4 3.6-1.4-3.6-3.6-1.4 3.6-1.4z" opacity=".6"/>
      <circle cx="228" cy="186" r="1.6" opacity=".5"/><circle cx="318" cy="22" r="1.4" opacity=".5"/><circle cx="424" cy="150" r="1.6" opacity=".4"/>
    </g>`;

/** Cabeça de barril vista de frente (tábuas, aros e torneira). */
function caskHead(id, cx, cy, r, tap) {
  let planks = '';
  const ri = r - 7;
  for (const k of [-.62, -.21, .21, .62]) {
    const dy = ri * k, half = Math.sqrt(ri * ri - dy * dy);
    planks += `M${r1(cx - half)} ${r1(cy + dy)}H${r1(cx + half)}`;
  }
  return `<g>
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#${id}w)" stroke="url(#${id}g)" stroke-width="1.6"/>
      <circle cx="${cx}" cy="${cy}" r="${r - 3.5}" fill="none" stroke="url(#${id}g)" stroke-opacity=".55" stroke-width="2.4"/>
      <circle cx="${cx}" cy="${cy}" r="${ri}" fill="none" stroke="url(#${id}g)" stroke-opacity=".35"/>
      <path d="${planks}" stroke="url(#${id}g)" stroke-opacity=".3"/>
      ${tap ? `<path d="M${cx - 5} ${cy + r - 14}h10v6h-3v6h-4v-6h-3z" fill="url(#${id}g)" opacity=".85"/>` : `<circle cx="${cx}" cy="${cy}" r="4" fill="none" stroke="url(#${id}g)" stroke-opacity=".6"/>`}
      <path d="M${cx - r + 9} ${cy - 8}a${r - 9} ${r - 9} 0 0 1 ${r - 17} ${-(r - 20)}" fill="none" stroke="#FFF4D6" stroke-opacity=".4" stroke-width="2" stroke-linecap="round"/>
    </g>`;
}

const glassPath = 'M2 0h66l-6 76a8 8 0 0 1-8 7H16a8 8 0 0 1-8-7z';

const ARTS = {
  garrafas(id) {
    return `<ellipse cx="285" cy="112" rx="150" ry="86" fill="url(#${id}h)"/>
    <path d="M70 196a200 200 0 0 1 360-120" fill="none" stroke="url(#${id}g)" stroke-opacity=".14"/>
    <path d="M110 196a160 160 0 0 1 300-90" fill="none" stroke="url(#${id}g)" stroke-opacity=".1" stroke-dasharray="2 5"/>
    <g transform="translate(196 18)" opacity=".55">
      <path d="M14 0h12v8h-1v20c0 3 1.5 5.5 4 7.3 6 4.3 9 10 9 17V160a6 6 0 0 1-6 6H8a6 6 0 0 1-6-6V52.3c0-7 3-12.7 9-17 2.5-1.8 4-4.3 4-7.3V8h-1z" fill="url(#${id}f)" stroke="url(#${id}g)" stroke-width="1.3"/>
      <rect x="7" y="78" width="26" height="34" rx="3" fill="none" stroke="url(#${id}g)" stroke-width="1"/>
    </g>
    <g transform="translate(250 46)">
      <path d="M22 0h14v10h-1v14c0 3 2 5 4.6 6.3C50 35 56 42 56 52v82a8 8 0 0 1-8 8H10a8 8 0 0 1-8-8V52c0-10 6-17 16.4-21.7C21 29 23 27 23 24V10h-1z" fill="url(#${id}f)" stroke="url(#${id}g)" stroke-width="1.5"/>
      <path d="M2 92h54v42a8 8 0 0 1-8 8H10a8 8 0 0 1-8-8z" fill="url(#${id}l)" opacity=".55"/>
      <rect x="10" y="58" width="38" height="28" rx="4" fill="#120F09" stroke="url(#${id}g)" stroke-width="1.1"/>
      <path d="M17 67h24M20 74h18M23 80h12" stroke="url(#${id}g)" stroke-width="1.1" stroke-linecap="round" opacity=".8"/>
      <path d="M9 46c2-6 6-10 11-12.5" fill="none" stroke="#FFF4D6" stroke-opacity=".55" stroke-width="2" stroke-linecap="round"/>
    </g>
    <g transform="translate(330 104)">
      <path d="${glassPath}" fill="url(#${id}f)" stroke="url(#${id}g)" stroke-width="1.5"/>
      <path d="M5.2 34h59.6l-3.4 42a8 8 0 0 1-8 7H16.6a8 8 0 0 1-8-7z" fill="url(#${id}l)" opacity=".8"/>
      <rect x="16" y="24" width="18" height="18" rx="4" transform="rotate(-12 25 33)" fill="#FFF4D6" fill-opacity=".14" stroke="#FFF4D6" stroke-opacity=".6"/>
      <rect x="34" y="28" width="16" height="16" rx="4" transform="rotate(14 42 36)" fill="#FFF4D6" fill-opacity=".12" stroke="#FFF4D6" stroke-opacity=".5"/>
      <path d="M12 10l2.6 34" stroke="#FFF4D6" stroke-opacity=".35" stroke-width="2" stroke-linecap="round"/>
    </g>
    ${sparkles}`;
  },

  barris(id) {
    return `<ellipse cx="300" cy="120" rx="150" ry="90" fill="url(#${id}h)"/>
    <path d="M186 198V104c0-52 55-90 124-90s124 38 124 90v94" fill="none" stroke="url(#${id}g)" stroke-opacity=".16"/>
    <path d="M204 198V108c0-44 47-76 106-76s106 32 106 76v90" fill="none" stroke="url(#${id}g)" stroke-opacity=".09" stroke-dasharray="2 5"/>
    ${caskHead(id, 262, 152, 40, true)}
    ${caskHead(id, 350, 152, 40, true)}
    ${caskHead(id, 306, 80, 40, false)}
    <path d="M206 194h208" stroke="url(#${id}g)" stroke-opacity=".5" stroke-width="1.4" stroke-linecap="round"/>
    ${sparkles}`;
  },

  brinde(id) {
    const glass = (tx, rot, n) => {
      const t = `translate(${tx} 58) rotate(${rot} 33 42)`, level = n ? 108 : 104;
      return `<path transform="${t}" d="${glassPath}" fill="url(#${id}f)"/>
      <clipPath id="${id}c${n}"><path transform="${t}" d="${glassPath}"/></clipPath>
      <g clip-path="url(#${id}c${n})">
        <rect x="${tx - 30}" y="${level}" width="130" height="80" fill="url(#${id}l)" opacity=".8"/>
        <path d="M${tx - 30} ${level}h130" stroke="#FFF4D6" stroke-opacity=".5"/>
      </g>
      <g transform="${t}">
        <rect x="${n ? 30 : 18}" y="34" width="17" height="17" rx="4" transform="rotate(${n ? 10 : -14} ${n ? 38 : 26} 42)" fill="#FFF4D6" fill-opacity=".14" stroke="#FFF4D6" stroke-opacity=".6"/>
        <path d="${glassPath}" fill="none" stroke="url(#${id}g)" stroke-width="1.5" stroke-linejoin="round"/>
        <path d="M12 10l2.6 34" stroke="#FFF4D6" stroke-opacity=".35" stroke-width="2" stroke-linecap="round"/>
      </g>`;
    };
    return `<ellipse cx="306" cy="104" rx="150" ry="90" fill="url(#${id}h)"/>
    <path d="M90 196a220 220 0 0 1 340-150" fill="none" stroke="url(#${id}g)" stroke-opacity=".12"/>
    ${glass(232, 14, 0)}
    ${glass(316, -14, 1)}
    <g fill="url(#${id}g)">
      <circle cx="300" cy="44" r="2.4"/><circle cx="313" cy="36" r="1.7"/><circle cx="320" cy="48" r="2"/><circle cx="293" cy="52" r="1.5"/><circle cx="307" cy="26" r="1.3"/><circle cx="326" cy="30" r="1"/><circle cx="287" cy="36" r="1.1"/>
    </g>
    <g fill="none" stroke="url(#${id}g)" stroke-linecap="round" stroke-width="1.4">
      <path d="M299 58c-4-4-10-6-17-5" opacity=".6"/><path d="M315 58c4-4 10-6 17-5" opacity=".6"/><path d="M303 54c-2-5-6-9-11-11" opacity=".45"/><path d="M311 54c2-5 6-9 11-11" opacity=".45"/>
    </g>
    ${star(272, 30, 6, 'fill="#FFE1A0" opacity=".8"')}${star(352, 24, 4.5, 'fill="#FFE1A0" opacity=".7"')}
    ${sparkles}`;
  },

  deco(id) {
    let rays = '';
    for (let a = 184; a <= 356; a += 8) {
      const rad = a * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
      rays += `<path d="M${r1(320 + 46 * c)} ${r1(200 + 46 * s)}L${r1(320 + 196 * c)} ${r1(200 + 196 * s)}" stroke="url(#${id}g)" stroke-opacity="${(a / 8) % 2 ? .16 : .08}"/>`;
    }
    return `<ellipse cx="320" cy="170" rx="160" ry="110" fill="url(#${id}h)"/>
    ${rays}
    <path d="M140 200a180 180 0 0 1 360 0" fill="none" stroke="url(#${id}g)" stroke-opacity=".22"/>
    <path d="M190 200a130 130 0 0 1 260 0" fill="none" stroke="url(#${id}g)" stroke-opacity=".3" stroke-dasharray="2 5"/>
    <path d="M236 200a84 84 0 0 1 168 0" fill="none" stroke="url(#${id}g)" stroke-opacity=".4"/>
    <path d="M274 200a46 46 0 0 1 92 0z" fill="url(#${id}l)" opacity=".55" stroke="url(#${id}g)" stroke-width="1.2"/>
    <path d="M296 200a24 24 0 0 1 48 0" fill="none" stroke="#FFF4D6" stroke-opacity=".45"/>
    <path d="M320 34l12 12-12 12-12-12z" fill="#120F09" stroke="url(#${id}g)" stroke-width="1.3"/>
    <path d="M320 40l6 6-6 6-6-6z" fill="url(#${id}g)"/>
    <path d="M320 64v40M320 8v14" stroke="url(#${id}g)" stroke-opacity=".5"/>
    <path d="M226 46h70M344 46h70" stroke="url(#${id}g)" stroke-opacity=".35"/>
    <path d="M246 54h50M344 54h50" stroke="url(#${id}g)" stroke-opacity=".2"/>
    ${star(232, 110, 5, 'fill="#FFE1A0" opacity=".7"')}${star(410, 96, 4, 'fill="#FFE1A0" opacity=".6"')}`;
  },
};

/** Ilustração dos banners no estilo escolhido (em traço dourado). */
export function bannerArt({ cls = 'banner-art', style = cfg.banner } = {}) {
  const id = `ba${++uid}`;
  const draw = ARTS[style] || ARTS.garrafas;
  return `<svg class="${cls}" viewBox="0 0 440 200" aria-hidden="true">
    ${artDefs(id)}
    ${draw(id)}
  </svg>`;
}

// ---------- LC Cell (assistência técnica) ----------
/** Desenho do logo do LC Cell (Lucas Carvalho): L branco, C azul e o raio. Coordenadas próprias (≈ 500 × 480). */
export const LC_MARK = {
  L: 'M112 118L216 118L175 336L301 336L286 420L58 420Z',
  C: 'M556 112L542 186L404 186C372 186 356 200 349 232L333 306C326 338 338 350 366 350L506 350L490 420L330 420C262 420 236 388 249 324L265 242C281 160 320 112 396 112Z',
  bolt: 'M470 30L224 304L300 298L170 520L408 242L330 248Z',
};
function lcMark(id, { ink = '#FFFFFF', outline = '#05070B' } = {}) {
  return `<path d="${LC_MARK.L}" fill="${ink}"/>
    <path d="${LC_MARK.C}" fill="url(#${id}c)"/>
    <path d="${LC_MARK.bolt}" fill="url(#${id}z)" stroke="${outline}" stroke-width="14" stroke-linejoin="round" paint-order="stroke"/>`;
}
function lcDefs(id) {
  return `<defs>
      <linearGradient id="${id}c" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3C8BFF"/><stop offset="1" stop-color="#1159E0"/></linearGradient>
      <linearGradient id="${id}z" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5A9DFF"/><stop offset="1" stop-color="#0A55D6"/></linearGradient>
      <radialGradient id="${id}g" cx=".55" cy=".45" r=".6"><stop offset="0" stop-color="#1E6BF0" stop-opacity=".35"/><stop offset="1" stop-color="#1E6BF0" stop-opacity="0"/></radialGradient>
    </defs>`;
}

/** Logo do LC Cell: monograma LC com o raio, em fundo preto com brilho azul. */
export function cellLogoSvg(name = 'LC Cell', { cls = 'logo' } = {}) {
  const id = `cl${++uid}`;
  return `<svg class="${cls}" viewBox="0 0 64 64" role="img" aria-label="Logo ${esc(name)}">
    ${lcDefs(id)}
    <rect x="1" y="1" width="62" height="62" rx="16" fill="#05070B"/>
    <rect x="1" y="1" width="62" height="62" rx="16" fill="url(#${id}g)"/>
    <rect x="1.5" y="1.5" width="61" height="61" rx="15.5" fill="none" stroke="#2F7DFF" stroke-opacity=".45"/>
    <g transform="translate(32 32.5) scale(.1) translate(-307 -275)">${lcMark(id)}</g>
  </svg>`;
}

/** Logo completo (monograma + "LUCAS CARVALHO / Manutenção de iPhones"), para telas largas. */
export function cellWordmarkSvg({ cls = 'lc-wordmark', title = 'LUCAS CARVALHO', sub = 'Manutenção de iPhones' } = {}) {
  const id = `cw${++uid}`;
  return `<svg class="${cls}" viewBox="0 0 1500 300" role="img" aria-label="${esc(title)}">
    ${lcDefs(id)}
    <g transform="translate(150 150) scale(.52) translate(-307 -275)">${lcMark(id, { outline: '#000' })}</g>
    <path d="M330 40V260" stroke="#FFFFFF" stroke-opacity=".35" stroke-width="3"/>
    <text x="380" y="140" font-family="${SANS}" font-weight="600" font-size="78" letter-spacing="26" fill="#FFFFFF">${esc(title)}</text>
    <text x="384" y="214" font-family="${SANS}" font-weight="500" font-size="40" letter-spacing="10" fill="#FFFFFF" fill-opacity=".75">${esc(sub)}</text>
  </svg>`;
}

/** Favicon do LC Cell. */
export function cellFaviconHref(name) {
  const svg = cellLogoSvg(name).replace(/class="logo" /, 'xmlns="http://www.w3.org/2000/svg" ').replace(/\s+role="img"[^>]*?>/, '>');
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Ilustração do banner do LC Cell: iPhones e ferramentas em traço dourado. */
export function cellBannerArt({ cls = 'banner-art' } = {}) {
  const id = `cb${++uid}`;
  const blue = `<defs>
      <linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7DB2FF"/><stop offset="1" stop-color="#1450C8"/></linearGradient>
      <linearGradient id="${id}l" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2F7DFF" stop-opacity=".55"/><stop offset="1" stop-color="#0E43AA" stop-opacity=".85"/></linearGradient>
      <linearGradient id="${id}f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2F7DFF" stop-opacity=".18"/><stop offset="1" stop-color="#2F7DFF" stop-opacity=".02"/></linearGradient>
      <radialGradient id="${id}h" cx=".6" cy=".55" r=".55"><stop offset="0" stop-color="#1E6BF0" stop-opacity=".35"/><stop offset="1" stop-color="#1E6BF0" stop-opacity="0"/></radialGradient>
    </defs>`;
  const phone = (x, y, w, h, op, extra = '') => `<g transform="translate(${x} ${y})" opacity="${op}">
      <rect width="${w}" height="${h}" rx="${r1(w * .18)}" fill="url(#${id}f)" stroke="url(#${id}g)" stroke-width="1.5"/>
      <rect x="${r1(w * .07)}" y="${r1(w * .07)}" width="${r1(w * .86)}" height="${r1(h - w * .14)}" rx="${r1(w * .13)}" fill="none" stroke="url(#${id}g)" stroke-opacity=".4"/>
      <rect x="${r1(w * .36)}" y="${r1(w * .12)}" width="${r1(w * .28)}" height="${r1(w * .08)}" rx="${r1(w * .04)}" fill="url(#${id}g)"/>${extra}</g>`;
  return `<svg class="${cls}" viewBox="0 0 440 200" aria-hidden="true">
    ${blue}
    <ellipse cx="290" cy="110" rx="150" ry="86" fill="url(#${id}h)"/>
    <path d="M70 196a200 200 0 0 1 360-120" fill="none" stroke="url(#${id}g)" stroke-opacity=".14"/>
    <path d="M110 196a160 160 0 0 1 300-90" fill="none" stroke="url(#${id}g)" stroke-opacity=".1" stroke-dasharray="2 5"/>
    ${phone(196, 40, 58, 118, .45)}
    ${phone(262, 18, 76, 156, 1, `
      <path d="M22 70l8 8 18-20" fill="none" stroke="url(#${id}g)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M18 104h40M24 114h28M28 124h20" stroke="url(#${id}g)" stroke-width="1.2" stroke-linecap="round" opacity=".7"/>`)}
    <g transform="translate(352 56)" opacity=".8">
      <rect x="10" y="0" width="34" height="96" rx="7" fill="url(#${id}f)" stroke="url(#${id}g)" stroke-width="1.3"/>
      <rect x="15" y="6" width="24" height="30" rx="5" fill="none" stroke="url(#${id}g)" stroke-width="1.1"/>
      <circle cx="22" cy="14" r="4" fill="none" stroke="url(#${id}g)"/><circle cx="32" cy="14" r="4" fill="none" stroke="url(#${id}g)"/><circle cx="22" cy="27" r="4" fill="none" stroke="url(#${id}g)"/>
    </g>
    <g transform="rotate(-38 236 160)"><rect x="231" y="120" width="10" height="34" rx="4" fill="url(#${id}l)" stroke="url(#${id}g)"/><path d="M234.5 154h3l.8 22-2.3 4-2.3-4z" fill="url(#${id}g)"/></g>
    ${star(232, 26, 5, 'fill="#9CC2FF" opacity=".7"')}${star(418, 40, 4, 'fill="#9CC2FF" opacity=".6"')}
    <g fill="#9CC2FF"><circle cx="404" cy="170" r="1.6" opacity=".5"/><circle cx="180" cy="90" r="1.4" opacity=".4"/></g>
  </svg>`;
}
