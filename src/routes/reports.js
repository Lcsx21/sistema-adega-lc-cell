import { Router } from 'express';
import { audit, can, requirePerm } from '../auth.js';
import { REPORTS, toPdf, toXlsx } from '../reports.js';
import { HttpError, range, todayLocal, wrap } from '../util.js';

const r = Router();

r.get('/', requirePerm('reports.view'), (req, res) => {
  res.json(Object.entries(REPORTS).filter(([, d]) => can(req.user, d.perm))
    .map(([id, d]) => ({ id, label: d.label, ignoresPeriod: !!d.ignoresPeriod })));
});

function load(req) {
  const def = REPORTS[req.params.type];
  if (!def) throw new HttpError(404, 'Relatório não encontrado.');
  if (!can(req.user, def.perm)) throw new HttpError(403, 'Você não tem permissão para este relatório.');
  const period = def.ignoresPeriod ? { from: todayLocal(), to: todayLocal() } : range(req.query);
  return { def, period, rep: def.build(period) };
}

r.get('/:type', requirePerm('reports.view'), wrap((req, res) => {
  const { rep, period } = load(req);
  res.json({ ...rep, period });
}));

r.get('/:type/export', requirePerm('reports.view'), wrap(async (req, res) => {
  const { def, rep, period } = load(req);
  const format = req.query.format === 'pdf' ? 'pdf' : 'xlsx';
  const base = `${req.params.type}-${def.ignoresPeriod ? period.to : `${period.from === '2000-01-01' ? 'inicio' : period.from}_a_${period.to}`}`;
  audit(req.user, 'exportou', 'relatório', null, `${def.label} (${format.toUpperCase()})`);
  if (format === 'pdf') {
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.pdf"`);
    toPdf(rep, def, period, req.user.name, res);
  } else {
    const buf = await toXlsx(rep, def, period, req.user.name);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.xlsx"`);
    res.send(Buffer.from(buf));
  }
}));

export default r;
