// Backup manual do banco (pode rodar com o sistema ligado): node scripts/backup.mjs
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(\w:)/, '$1')), '..');
const dataDir = path.resolve(process.env.DATA_DIR || path.join(root, 'data'));
const dbFile = path.join(dataDir, 'gestao.db');
if (!fs.existsSync(dbFile)) { console.error(`Banco não encontrado em ${dbFile}`); process.exit(1); }
const dir = path.join(dataDir, 'backups');
fs.mkdirSync(dir, { recursive: true });
const file = path.join(dir, `manual-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
const ro = new DatabaseSync(dbFile, { readOnly: true });
ro.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
ro.close();
console.log(`Backup salvo em ${file}`);
