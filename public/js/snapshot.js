// Transforma um documento (recibo, OS) numa imagem e num PDF, exatamente como aparece na tela.
// Tudo acontece no navegador: o HTML vira SVG, o SVG é desenhado num canvas e a imagem vai para um PDF
// do tamanho do cupom (largura da bobina de 80 mm, altura do próprio conteúdo).

let cssCache = null;

async function toDataUrl(url) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Não foi possível carregar ${url}`);
  const blob = await res.blob();
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  });
}

/** CSS do sistema com as fontes embutidas (a imagem SVG não pode buscar arquivos). */
async function pageCss() {
  if (cssCache) return cssCache;
  const href = document.querySelector('link[rel=stylesheet][href*="app.css"]')?.getAttribute('href') || '/css/app.css';
  let css = await (await fetch(href, { credentials: 'same-origin' })).text();
  const fonts = [...new Set([...css.matchAll(/url\(['"]?(\/vendor\/fonts\/[^'")]+)['"]?\)/g)].map(m => m[1]))];
  for (const u of fonts) css = css.split(u).join(await toDataUrl(u));
  cssCache = css.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return cssCache;
}

/**
 * Desenha o HTML num canvas. width = largura em px CSS; scale = nitidez (3 = bem nítido no celular).
 * Devolve { canvas, width, height } (width/height em px CSS).
 */
export async function htmlToCanvas(html, { width, scale = 3, background = '#fff' }) {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = `position:fixed;left:-20000px;top:0;width:${width}px;pointer-events:none;`;
  host.innerHTML = html;
  document.body.appendChild(host);
  try {
    for (const img of host.querySelectorAll('img')) {
      const src = img.getAttribute('src') || '';
      if (src && !src.startsWith('data:')) img.setAttribute('src', await toDataUrl(src));
    }
    await Promise.all([...host.querySelectorAll('img')].map(i => i.decode().catch(() => {})));
    await document.fonts?.ready;
    const height = Math.ceil(host.getBoundingClientRect().height);
    const css = await pageCss();
    const body = [...host.childNodes].map(n => new XMLSerializer().serializeToString(n)).join('');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject x="0" y="0" width="${width}" height="${height}"><div xmlns="http://www.w3.org/1999/xhtml" style="width:${width}px"><style>${css}</style>${body}</div></foreignObject></svg>`;
    const img = new Image();
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const g = canvas.getContext('2d');
    g.fillStyle = background;
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { canvas, width, height };
  } finally {
    host.remove();
  }
}

/** PDF de uma página com a imagem JPEG ocupando a página toda. pageWidthPt = largura em pontos (1 pt = 1/72"). */
export function jpegToPdf(jpeg, imgW, imgH, pageWidthPt, title = '') {
  const W = +pageWidthPt.toFixed(2);
  const H = +(pageWidthPt * imgH / imgW).toFixed(2);
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [];
  let len = 0;
  const push = x => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); len += b.length; };
  const obj = (n, body) => { offsets[n] = len; push(`${n} 0 obj\n${body}\nendobj\n`); };
  // Título só com caracteres simples (o PDF básico não usa acentos aqui)
  const safeTitle = String(title).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '').replace(/[()\\]/g, '');
  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  offsets[4] = len;
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg);
  push('\nendstream\nendobj\n');
  const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  obj(6, `<< /Title (${safeTitle}) >>`);
  const xref = len;
  let table = 'xref\n0 7\n0000000000 65535 f \n';
  for (let n = 1; n <= 6; n++) table += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
  push(`${table}trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

/** Gera o PDF do HTML. paperMm = largura do papel em mm correspondente a `width` px. */
export async function htmlToPdf(html, { width, paperMm, title, background }) {
  const { canvas } = await htmlToCanvas(html, { width, background });
  const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.92));
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  return jpegToPdf(jpeg, canvas.width, canvas.height, paperMm * 72 / 25.4, title);
}

/** Entrega o arquivo: no celular abre o compartilhar (WhatsApp etc.); no computador baixa. */
export async function saveFile(blob, fileName) {
  const file = new File([blob], fileName, { type: blob.type });
  const mobile = window.matchMedia?.('(pointer: coarse)').matches;
  if (mobile && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: fileName }); return 'shared'; } catch (e) { if (e?.name === 'AbortError') return 'canceled'; }
  }
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30e3);
  return 'downloaded';
}
