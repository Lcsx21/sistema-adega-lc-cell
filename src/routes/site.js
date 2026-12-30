// Pedidos da página do cliente do LC Cell e a ligação com o site online (Supabase).
import { Router } from 'express';
import { all, one, run } from '../db.js';
import { audit, requirePerm } from '../auth.js';
import { HttpError, nowLocal, str, wrap } from '../util.js';
import { siteStatus, syncSite } from '../site-sync.js';

const r = Router();
const STATUS = ['novo', 'atendido', 'descartado'];

r.get('/requests', requirePerm('repairs.view'), wrap((req, res) => {
  const st = STATUS.includes(req.query.status) ? req.query.status : null;
  res.json({
    items: all(`SELECT * FROM site_requests ${st ? 'WHERE status = ?' : ''} ORDER BY id DESC LIMIT 300`, ...(st ? [st] : [])),
    counts: Object.fromEntries(all('SELECT status, COUNT(*) AS n FROM site_requests GROUP BY status').map(x => [x.status, x.n])),
    site: siteStatus(),
  });
}));

r.put('/requests/:id', requirePerm('repairs.edit'), wrap((req, res) => {
  const s = req.body?.status;
  if (!STATUS.includes(s)) throw new HttpError(400, 'Situação inválida.');
  const row = one('SELECT id, name FROM site_requests WHERE id = ?', Number(req.params.id));
  if (!row) throw new HttpError(404, 'Pedido não encontrado.');
  run('UPDATE site_requests SET status = ?, updated_at = ? WHERE id = ?', s, nowLocal(), row.id);
  audit(req.user, 'alterou', 'pedido do site', row.id, `${row.name}: ${s}`);
  res.json({ ok: true });
}));

r.put('/config', requirePerm('repairs.config'), wrap((req, res) => {
  const v = str(req.body?.public_url, 'Endereço da página', { max: 200 }) || '';
  if (v && !/^https:\/\/[^\s]+$/.test(v)) throw new HttpError(400, 'O endereço da página precisa começar com https://');
  run("INSERT INTO settings (key, value) VALUES ('site_public_url', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", v);
  audit(req.user, 'alterou', 'configuração', null, 'LC Cell: endereço da página online');
  res.json({ ok: true });
}));

r.post('/sync', requirePerm('repairs.view'), wrap(async (_req, res) => {
  res.json(await syncSite({ force: true }));
}));

export default r;
