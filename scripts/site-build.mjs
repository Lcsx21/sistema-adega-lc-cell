// Monta a página do cliente do LC Cell para o GitHub Pages (pasta docs/).
// A página online lê os preços e envia os pedidos pelo Supabase (projeto lc-cell-site);
// o sistema da loja manda os preços para lá e busca os pedidos (src/site-sync.js).
// Uso: node scripts/site-build.mjs   (depois: git add docs && git commit && git push)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Endereço do projeto e chave PÚBLICA (publishable): feita para ficar no navegador. A senha do sistema nunca vai aqui.
const SUPABASE_URL = 'https://egkxxpxinahzgruwwmej.supabase.co';
const SUPABASE_KEY = 'sb_publishable_VGWxB_BGQ8YOJQ4HVcdFvw_J8sJH8Ns';

const out = path.join(ROOT, 'docs');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'fonts'), { recursive: true });
const src = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const write = (p, s) => fs.writeFileSync(path.join(out, p), s);

const swap = (s, a, b) => { if (!s.includes(a)) throw new Error(`não achei "${a}" ao montar a página`); return s.split(a).join(b); };
let html = src('public/lc/index.html');
html = swap(html, '/lc/lc.css', './lc.css');
html = swap(html, '/lc/lc.js', './lc.js');
html = swap(html, '<meta name="theme-color"', `<meta name="lc-site" content="${SUPABASE_URL}|${SUPABASE_KEY}">\n  <meta name="theme-color"`);
write('index.html', html);
write('lc.js', swap(src('public/lc/lc.js'), "from '/js/brand.js'", "from './brand.js'"));
write('lc.css', swap(src('public/lc/lc.css'), "url('/vendor/fonts/plus-jakarta-sans-latin-wght-normal.woff2')", "url('./fonts/plus-jakarta-sans-latin-wght-normal.woff2')"));
write('brand.js', src('public/js/brand.js'));
fs.copyFileSync(path.join(ROOT, 'node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2'), path.join(out, 'fonts/plus-jakarta-sans-latin-wght-normal.woff2'));
write('.nojekyll', ''); // o GitHub Pages serve os arquivos como estão
console.log('Página montada em docs/ (', fs.readdirSync(out).join(', '), ')');
