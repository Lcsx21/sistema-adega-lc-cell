// Redefine a senha de um usuário direto no banco (para quem esqueceu a senha).
// Uso: node scripts/redefinir-senha.mjs   (pergunta o usuário e a senha nova; a senha não aparece na tela)
// Funciona com o sistema ligado ou desligado. As sessões abertas desse usuário são encerradas.
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../src/auth.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dbFile = path.join(process.env.DATA_DIR || path.join(root, 'data'), 'gestao.db');
const db = new DatabaseSync(dbFile);
db.exec('PRAGMA busy_timeout = 5000');

// Uma só leitura para todas as perguntas; na senha, cada letra aparece como *
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: !!process.stdin.isTTY });
let mute = null;
const write = rl._writeToOutput.bind(rl);
rl._writeToOutput = s => {
  if (!mute) return write(s);
  if (s.includes(mute)) return write(s.replace(mute + rl.line, mute + '*'.repeat(rl.line.length))); // redesenho da linha (ex.: apagar)
  if (/^\x1b/.test(s)) return write(s); // movimentos do cursor
  if (!/[\r\n]/.test(s)) rl.output.write(s.replace(/[^\x00-\x1f\x7f]/g, '*'));
};
const lines = [];
let waiting = null;
rl.on('line', l => { if (waiting) { const w = waiting; waiting = null; w(l); } else lines.push(l); });
rl.on('close', () => { if (waiting) { console.log('\nCancelado. Nada foi alterado.'); process.exit(1); } });
const ask = (q, hidden = false) => new Promise(resolve => {
  mute = hidden ? q : null;
  rl.setPrompt(q); rl.prompt();
  const done = a => { mute = null; if (hidden && process.stdin.isTTY) process.stdout.write('\n'); resolve(a); };
  if (lines.length) { if (!process.stdin.isTTY) process.stdout.write('\n'); done(lines.shift()); } else waiting = done;
});

const p2 = n => String(n).padStart(2, '0');
const now = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };

const users = db.prepare('SELECT id, name, username, role, active FROM users ORDER BY id').all();
if (!users.length) { console.log('Nenhum usuário cadastrado. Abra o sistema no navegador para criar o primeiro.'); process.exit(0); }
console.log('\nRedefinir senha\n');
for (const u of users) console.log(`  ${u.username.padEnd(16)} ${u.name} (${u.role}${u.active ? '' : ', desativado'})`);
const def = users.length === 1 ? users[0].username : '';
const typed = (await ask(`\nUsuário${def ? ` [${def}]` : ''}: `)).trim() || def;
const user = users.find(u => u.username.toLowerCase() === typed.toLowerCase());
if (!user) { console.log('Usuário não encontrado. Nada foi alterado.'); process.exit(1); }

let pass;
for (;;) {
  pass = await ask('Senha nova (mínimo 6 caracteres): ', true);
  if (pass.length < 6) { console.log('A senha deve ter pelo menos 6 caracteres.'); continue; }
  const again = await ask('Repita a senha nova: ', true);
  if (again !== pass) { console.log('As senhas não conferem. Tente de novo.'); continue; }
  break;
}

db.exec('BEGIN IMMEDIATE');
try {
  db.prepare('UPDATE users SET password_hash = ?, active = 1 WHERE id = ?').run(hashPassword(pass), user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  db.prepare(`INSERT INTO audit_log (user_id, user_name, action, entity, entity_id, details, created_at)
    VALUES (NULL, 'Sistema', 'redefiniu a senha', 'usuário', ?, ?, ?)`).run(user.id, `${user.username} · pelo script redefinir-senha`, now());
  db.exec('COMMIT');
} catch (e) { db.exec('ROLLBACK'); throw e; }
rl.close();
console.log(`\nPronto! A senha de ${user.name} (${user.username}) foi trocada. Entre no sistema com a senha nova.`);
