import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { metaRoutes } from './meta-ads.mjs';

const previewRef = 'fcgjtxaxvtvriwzgilkb';
const productionRef = 'nneaotdeglzugxyecztz';
const admin = new URL('../admin-web/', import.meta.url);

export function isMetaPreview(env) {
  return env.VERCEL_ENV === 'preview' && env.VERCEL_GIT_COMMIT_REF === 'feat/meta-ads-insights';
}

// Não usar os valores padrão do projeto na prévia. O host e o usuário do
// pooler precisam apontar para a mesma instância de Auth que o painel.
export function previewConfig(env) {
  const endpoint = `https://${previewRef}.supabase.co`;
  const key = env.PR94_SUPABASE_PUBLISHABLE_KEY;
  let db;
  try { db = new URL(env.PR94_DATABASE_URL); } catch {}
  if (!/^sb_publishable_[\w-]+$/.test(key ?? '') ||
      !db || !['postgres:', 'postgresql:'].includes(db.protocol) ||
      !/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(db.hostname) ||
      db.username !== 'postgres.' + previewRef || !db.password || db.pathname !== '/postgres' ||
      !['5432', '6543'].includes(db.port) || db.search || db.hash) {
    throw new Error('Prévia Meta sem banco isolado. Confira PR94_SUPABASE_PUBLISHABLE_KEY e PR94_DATABASE_URL.');
  }
  return { SUPABASE_URL: endpoint, SUPABASE_PUBLISHABLE_KEY: key, DATABASE_URL: db.href,
    APP_ORIGIN: 'https://' + env.VERCEL_URL, DATABASE_CA_PEM: env.PR94_DATABASE_CA_PEM };
}

export async function mountMetaPreview({ app, db, express, auth, env, endpoint, key }) {
  const html = (await readFile(new URL('index.html', admin), 'utf8'))
    .replaceAll('https://' + productionRef + '.supabase.co', endpoint)
    .replaceAll('https://www.sportschuteiras.com/api/painel/notificacoes/icone/180', '/admin/icone-apple-180.png')
    .replaceAll('https://www.sportschuteiras.com', '')
    .replace('<body>', '<body><aside role="status">Homologação Meta · banco isolado</aside>');
  app.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'DENY' });
    next();
  });
  app.get('/', (_req, res) => res.redirect('/admin'));
  app.get(['/admin', '/admin/index.html'], (_req, res) => res.type('html').send(html));
  app.get('/admin/conexao.js', (_req, res) => res.type('js').send(
    `export const endpoint=${JSON.stringify(endpoint)},key=${JSON.stringify(key)},loja=location.origin;`));
  app.get('/admin/manifest.webmanifest', (_req, res) => res.json({ name: 'Homologação Meta', start_url: '/admin' }));
  app.get(/^\/admin\/([\w-]+\.(?:m?js|css|ico|png|mp3))$/, (req, res) => {
    if (req.params[0] === 'conexao.js') return res.sendStatus(404);
    res.sendFile(req.params[0], { root: fileURLToPath(admin), cacheControl: false });
  });
  app.use(metaRoutes({ db, env, express, auth, panelOrigins: [] }));
  return app;
}
