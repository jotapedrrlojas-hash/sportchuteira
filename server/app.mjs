import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import express from 'express';
import { createAdminApp } from './admin-app.mjs';
import { createStorefront } from './storefront.mjs';
import { configureCheckoutQuote } from './checkout.mjs';

/**
 * Proxy confiável para req.ip (limites de tentativas).
 * - TRUST_PROXY_CIDRS explícito sempre vence.
 * - Na Vercel (VERCEL=1) há exatamente um proxy à frente da função, e a Vercel
 *   sobrescreve X-Forwarded-For com o IP do visitante; por isso confiamos em 1 salto.
 */
export function proxyTrust(env) {
  const cidrs = env.TRUST_PROXY_CIDRS?.split(',').map((v) => v.trim()).filter(Boolean);
  if (cidrs?.length) return cidrs;
  return env.VERCEL === '1' ? 1 : false;
}

/** Monta a aplicação da loja + painel sem abrir porta (usada por start.mjs e pela Vercel). */
export async function createServerApp(env = process.env) {
  const { APP_ORIGIN, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, DATABASE_URL } = env;
  if (!APP_ORIGIN || !SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY || !DATABASE_URL) {
    throw new Error('Configure APP_ORIGIN, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY e DATABASE_URL.');
  }
  if (new URL(SUPABASE_URL).protocol !== 'https:' || !SUPABASE_PUBLISHABLE_KEY.startsWith('sb_publishable_')) {
    throw new Error('Use a URL HTTPS do projeto e a chave publicável do Supabase.');
  }
  const url = new URL(DATABASE_URL);
  for (const key of ['sslmode', 'sslcert', 'sslkey', 'sslrootcert', 'ssl', 'uselibpqcompat']) url.searchParams.delete(key);
  const db = new pg.Pool({
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: true, ...(env.DATABASE_CA_PEM ? { ca: env.DATABASE_CA_PEM.replaceAll('\\n', '\n') } : {}) },
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
    statement_timeout: 5000,
    max: 5,
  });
  db.on('error', () => console.error('A conexão com o banco foi interrompida.'));
  const boundedFetch = (url, options = {}) => fetch(url, {
    ...options, signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
  });
  const auth = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: boundedFetch },
  }).auth;
  // Isolate the Supabase client across HTTP requests: sign-in mutates that client's auth state.
  const newAuth = () => createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: boundedFetch },
  }).auth;
  const api = {
    signInWithPassword: (credentials) => newAuth().signInWithPassword(credentials),
    getUser: (token) => auth.getUser(token),
    admin: { signOut: (token, scope) => auth.admin.signOut(token, scope) },
  };
  const app = express();
  app.disable('x-powered-by');
  const ingressCidrs = proxyTrust(env);
  const checkoutQuote = await configureCheckoutQuote({ db, enabled: env.CHECKOUT_QUOTE_ENABLED });
  if (checkoutQuote) {
    const checkoutApp = express();
    checkoutApp.set('trust proxy', ingressCidrs);
    checkoutApp.use(checkoutQuote);
    app.use(checkoutApp);
  }
  app.use(createStorefront({ db, productMediaBaseUrl: env.PRODUCT_MEDIA_BASE_URL }));
  app.use(createAdminApp({ origin: APP_ORIGIN, auth: api, db, trustProxy: ingressCidrs }));
  return app;
}
