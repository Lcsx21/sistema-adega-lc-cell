// Imagens da marca enviadas pela loja: logo próprio e foto do banner.
// Ficam guardadas na tabela de configurações (entram no backup) e são servidas como imagem.
import { Router } from 'express';
import crypto from 'node:crypto';
import { getSetting, one, run } from '../db.js';
import { audit, requirePerm } from '../auth.js';
import { HttpError, wrap } from '../util.js';

const r = Router();
const adminOnly = requirePerm('admin.only');

export const LOGO_STYLES = ['garrafa', 'selo', 'brasao', 'barril', 'copo', 'monograma', 'imagem'];
export const BANNER_STYLES = ['garrafas', 'barris', 'brinde', 'deco', 'imagem'];

const KINDS = {
  logo: { key: 'logo_image', styleKey: 'logo_style', fallback: 'garrafa', max: 400 * 1024, label: 'logo' },
  banner: { key: 'banner_image', styleKey: 'banner_style', fallback: 'garrafas', max: 1200 * 1024, label: 'foto do banner' },
};
const TYPES = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };

const stored = key => one('SELECT value FROM settings WHERE key = ?', key)?.value || '';
const version = v => (v ? crypto.createHash('sha1').update(v).digest('hex').slice(0, 10) : '');

/** Versões das imagens enviadas (mudam quando a imagem muda; vazias se não houver). */
export function brandImageVersions() {
  return { logo_v: version(stored('logo_image')), banner_v: version(stored('banner_image')) };
}

/** Dados públicos da marca, usados também na tela de login. */
export function publicBrand() {
  const v = brandImageVersions();
  return {
    logoStyle: getSetting('logo_style'), logoInitials: getSetting('logo_initials'), bannerStyle: getSetting('banner_style'),
    logoV: v.logo_v, bannerV: v.banner_v,
  };
}

/** Confere se a imagem enviada é PNG, JPEG ou WebP de verdade e dentro do tamanho. */
function parseImage(dataUrl, kind) {
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw new HttpError(400, 'Envie uma imagem PNG, JPG ou WebP.');
  const buf = Buffer.from(m[2], 'base64');
  const ok = m[1] === 'png' ? buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    : m[1] === 'jpeg' ? buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
      : buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP';
  if (!ok) throw new HttpError(400, 'O arquivo enviado não é uma imagem válida.');
  if (buf.length > kind.max) throw new HttpError(400, `Imagem grande demais (máximo de ${Math.round(kind.max / 1024)} KB).`);
  return { type: m[1], buf };
}

function kindOf(req) {
  const kind = KINDS[req.params.kind];
  if (!kind) throw new HttpError(404, 'Imagem não encontrada.');
  return kind;
}

// Pública: o logo aparece também na tela de login.
r.get('/:kind', wrap((req, res) => {
  const kind = kindOf(req);
  const value = stored(kind.key);
  if (!value) throw new HttpError(404, 'Imagem não encontrada.');
  const { type, buf } = parseImage(value, { max: Infinity });
  res.setHeader('Content-Type', TYPES[type]);
  res.setHeader('Cache-Control', req.query.v === version(value) ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.send(buf);
}));

r.put('/:kind', adminOnly, wrap((req, res) => {
  const kind = kindOf(req);
  parseImage(req.body?.image, kind);
  const upsert = 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value';
  run(upsert, kind.key, req.body.image);
  run(upsert, kind.styleKey, 'imagem');
  audit(req.user, 'enviou', 'identidade da loja', null, kind.label);
  res.json({ ok: true, v: version(req.body.image) });
}));

r.delete('/:kind', adminOnly, wrap((req, res) => {
  const kind = kindOf(req);
  run('DELETE FROM settings WHERE key = ?', kind.key);
  if (getSetting(kind.styleKey) === 'imagem') {
    run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', kind.styleKey, kind.fallback);
  }
  audit(req.user, 'removeu', 'identidade da loja', null, kind.label);
  res.json({ ok: true });
}));

export default r;
