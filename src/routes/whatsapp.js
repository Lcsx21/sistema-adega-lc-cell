// Robô do WhatsApp do LC Cell: configuração, simulador (teste sem WhatsApp) e conversas.
// A ligação com o WhatsApp (API oficial da Meta) entra depois; até lá o robô é testado pelo simulador.
import { Router } from 'express';
import { all, getSetting, one, run } from '../db.js';
import { audit, requirePerm } from '../auth.js';
import { HttpError, str, wrap } from '../util.js';
import { handleIncoming, offeredServices, WA_DEFAULTS } from '../wa-bot.js';

const r = Router();
const set = (k, v) => run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', k, v);
const simPhone = user => `teste-${user.id}`;

r.get('/config', requirePerm('repairs.view'), wrap((_req, res) => {
  res.json({
    number: getSetting('cell_wa_number') || '',
    greeting: getSetting('cell_wa_greeting') || '',
    handoff: getSetting('cell_wa_handoff') || '',
    defaults: WA_DEFAULTS,
    offered: offeredServices(),
    services: all('SELECT name FROM repair_services WHERE active = 1 ORDER BY sort, name').map(s => s.name),
    connected: false,
  });
}));

r.put('/config', requirePerm('repairs.config'), wrap((req, res) => {
  const b = req.body || {};
  if ('number' in b) {
    const v = str(b.number, 'Número do robô', { max: 30 }) || '';
    const digits = v.replace(/\D/g, '');
    if (v && (digits.length < 10 || digits.length > 13)) throw new HttpError(400, 'Número do robô: informe o DDD e o número.');
    set('cell_wa_number', v);
  }
  if ('offered' in b) {
    if (!Array.isArray(b.offered)) throw new HttpError(400, 'Consertos oferecidos: lista inválida.');
    const known = new Set(all('SELECT name FROM repair_services').map(s => s.name));
    const list = [...new Set(b.offered.map(String))].filter(n => known.has(n));
    if (!list.length) throw new HttpError(400, 'Escolha pelo menos um conserto.');
    set('cell_public_services', JSON.stringify(list));
  }
  if ('greeting' in b) set('cell_wa_greeting', str(b.greeting, 'Mensagem de boas-vindas', { max: 400 }) || '');
  if ('handoff' in b) set('cell_wa_handoff', str(b.handoff, 'Mensagem ao chamar o técnico', { max: 400 }) || '');
  audit(req.user, 'alterou', 'configuração', null, 'LC Cell: robô do WhatsApp');
  res.json({ ok: true });
}));

// Simulador: o usuário faz de conta que é o cliente
r.post('/simulate', requirePerm('repairs.view'), wrap((req, res) => {
  const text = str(req.body?.text, 'Mensagem', { required: true, max: 1000 });
  res.json(handleIncoming(simPhone(req.user), text, { sim: true }));
}));
r.post('/simulate/reset', requirePerm('repairs.view'), wrap((req, res) => {
  const p = simPhone(req.user);
  run('DELETE FROM wa_messages WHERE phone = ? AND sim = 1', p);
  run('DELETE FROM wa_sessions WHERE phone = ? AND sim = 1', p);
  res.json({ ok: true });
}));

// Conversas reais (chegam quando o robô estiver ligado ao WhatsApp)
r.get('/conversations', requirePerm('repairs.view'), wrap((_req, res) => {
  res.json(all(`SELECT s.phone, s.name, s.human_until, s.updated_at,
      (SELECT body FROM wa_messages m WHERE m.phone = s.phone ORDER BY id DESC LIMIT 1) AS last
    FROM wa_sessions s WHERE s.sim = 0 ORDER BY s.updated_at DESC LIMIT 200`));
}));
r.get('/conversations/:phone', requirePerm('repairs.view'), wrap((req, res) => {
  const s = one('SELECT phone, name, human_until FROM wa_sessions WHERE phone = ? AND sim = 0', req.params.phone);
  if (!s) throw new HttpError(404, 'Conversa não encontrada.');
  res.json({ ...s, messages: all('SELECT dir, body, created_at FROM wa_messages WHERE phone = ? AND sim = 0 ORDER BY id DESC LIMIT 300', s.phone).reverse() });
}));
r.post('/conversations/:phone/bot', requirePerm('repairs.edit'), wrap((req, res) => {
  const s = one('SELECT phone FROM wa_sessions WHERE phone = ? AND sim = 0', req.params.phone);
  if (!s) throw new HttpError(404, 'Conversa não encontrada.');
  run(`UPDATE wa_sessions SET human_until = NULL, state = '{"step":"menu"}' WHERE phone = ?`, s.phone);
  res.json({ ok: true });
}));

export default r;
