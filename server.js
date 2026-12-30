import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DB_FILE, openDb } from './src/db.js';
import { loadUser, requireAuth } from './src/auth.js';
import { HttpError } from './src/util.js';
import authRoutes from './src/routes/auth.js';
import brandRoutes from './src/routes/brand.js';
import systemRoutes, { autoBackup } from './src/routes/system.js';
import catalogRoutes from './src/routes/catalog.js';
import supplierRoutes from './src/routes/suppliers.js';
import customerRoutes from './src/routes/customers.js';
import purchaseRoutes from './src/routes/purchases.js';
import saleRoutes from './src/routes/sales.js';
import stockRoutes from './src/routes/stock.js';
import financeRoutes from './src/routes/finance.js';
import reportRoutes from './src/routes/reports.js';
import marketRoutes from './src/routes/market.js';
import repairRoutes from './src/routes/repairs.js';
import whatsappRoutes from './src/routes/whatsapp.js';
import siteRoutes from './src/routes/site.js';
import { startSiteSync } from './src/site-sync.js';
import { catalogApi, cellSiteApi, createStoreApp, osApi } from './src/routes/storefront.js';
import { startPriceBot } from './src/price-bot.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'");
    next();
  });

  app.use('/api', express.json({ limit: '2mb' }), loadUser);

  // Proteção contra requisições forjadas de outros sites: toda alteração precisa vir do app
  app.use('/api', (req, _res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('X-Requested-With') !== 'gestao-bebidas') {
      return next(new HttpError(403, 'Requisição recusada.'));
    }
    next();
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/brand', brandRoutes);
  app.use('/api/loja', catalogApi); // catálogo público (sem login)
  app.use('/api/os', osApi); // acompanhamento da OS pelo cliente (sem login, com código secreto)
  app.use('/api/lc', cellSiteApi); // página do cliente do LC Cell (sem login, só valores do conserto)
  app.use('/api', requireAuth);
  app.use('/api', systemRoutes);
  app.use('/api', catalogRoutes);
  app.use('/api/suppliers', supplierRoutes);
  app.use('/api/customers', customerRoutes);
  app.use('/api/purchases', purchaseRoutes);
  app.use('/api/sales', saleRoutes);
  app.use('/api/stock', stockRoutes);
  app.use('/api', financeRoutes);
  app.use('/api/reports', reportRoutes);
  app.use('/api/market', marketRoutes);
  app.use('/api/repairs', repairRoutes);
  app.use('/api/whatsapp', whatsappRoutes);
  app.use('/api/site', siteRoutes);
  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Rota não encontrada.')));

  // Frontend
  app.use('/vendor/chart.umd.js', express.static(path.join(ROOT, 'node_modules/chart.js/dist/chart.umd.js')));
  app.use('/vendor/fonts', express.static(path.join(ROOT, 'node_modules/@fontsource-variable/plus-jakarta-sans/files')));
  app.use(express.static(path.join(ROOT, 'public'), { index: 'index.html' }));
  app.get('*', (_req, res) => res.sendFile(path.join(ROOT, 'public/index.html')));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err instanceof HttpError) {
      const { status, message, ...extra } = err;
      return res.status(status).json({ error: message, ...extra });
    }
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Dados enviados em formato inválido.' });
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Arquivo grande demais.' });
    if (String(err.message).includes('UNIQUE constraint failed')) return res.status(409).json({ error: 'Registro duplicado.' });
    console.error(`[${req.method} ${req.originalUrl}]`, err);
    res.status(500).json({ error: 'Erro interno. A operação não foi concluída.' });
  });
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  openDb();
  try { autoBackup(); } catch (e) { console.error('Falha no backup automático:', e.message); }
  setInterval(() => { try { autoBackup(); } catch (e) { console.error('Falha no backup automático:', e.message); } }, 60 * 60e3).unref();
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  startPriceBot(); // confere os preços das peças do LC Cell uma vez por dia
  startSiteSync(); // página do cliente online: envia os preços e busca os pedidos a cada minuto
  createApp().listen(port, host, () => {
    console.log(`Gestão de Bebidas rodando em http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    console.log(`Banco de dados: ${DB_FILE}`);
  });
  // Catálogo online em porta própria: só o catálogo, nenhuma outra parte do sistema (é esta que pode ir para a internet)
  const storePort = Number(process.env.CATALOG_PORT) || port + 1;
  createStoreApp(ROOT, brandRoutes).listen(storePort, host, () => {
    console.log(`Catálogo online (público) em http://${host === '0.0.0.0' ? 'localhost' : host}:${storePort}`);
  }).on('error', e => console.error(`Catálogo online não iniciou na porta ${storePort}: ${e.message}`));
}
