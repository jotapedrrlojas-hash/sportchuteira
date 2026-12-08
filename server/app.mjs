import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import express from 'express';
import { createAdminApp } from './admin-app.mjs';
import { createStorefront } from './storefront.mjs';
import { configureCheckoutQuote } from './checkout.mjs';
import { checkoutSettings, checkoutSchemaReady, createLojaCheckout } from './loja-checkout.mjs';
import { createParadiseWebhook } from './paradise.mjs';
import { createOmegaPayWebhook } from './omegapay.mjs';
import { stripeSettings, createStripeCardClient, createStripeWebhook } from './stripe-checkout.mjs';
import { integrationStatus, reportIntegrations } from './integracoes.mjs';
import { createRastrocodeClient } from './rastrocode.mjs';
import { createRastrocodePainel } from './rastrocode-painel.mjs';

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

/** Origens HTTPS (ou localhost) do painel autorizadas a chamar /api/painel/* (ADMIN_PANEL_ORIGIN, separadas por vírgula). */
export function panelOrigins(env) {
  return [env.APP_ORIGIN, ...(env.ADMIN_PANEL_ORIGIN ?? '').split(',')].map((v) => v?.trim()).filter((v) => {
    try { const u = new URL(v); return u.origin === v && (u.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(u.hostname)); } catch { return false; }
  });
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
  app.set('trust proxy', ingressCidrs);
  const checkoutQuote = await configureCheckoutQuote({ db, enabled: env.CHECKOUT_QUOTE_ENABLED });
  if (checkoutQuote) {
    const checkoutApp = express();
    checkoutApp.set('trust proxy', ingressCidrs);
    checkoutApp.use(checkoutQuote);
    app.use(checkoutApp);
  }
  // Checkout Pix: só liga com ao menos um gateway (Paradise e/ou OmegaPay) configurado e o banco com as migrações 004, 006 e 013.
  let checkout = null;
  const settings = checkoutSettings(env);
  let schemaOk = true;
  if (settings.error) {
    console.error('Checkout desligado:', settings.error);
  } else if (!(schemaOk = await checkoutSchemaReady(db).catch(() => true))) { // banco fora do ar na partida: não desliga
    console.error('Checkout desligado: rode db/checkout-supabase.sql no Supabase (migrações 004, 006 e 013).');
  } else {
    let loja;
    // Cartão (Stripe): opção extra no mesmo checkout; só liga com STRIPE_SECRET_KEY e STRIPE_PUBLISHABLE_KEY.
    const stripe = stripeSettings(env);
    const card = stripe.error ? null : createStripeCardClient({ stripe: stripe.stripe, publishableKey: stripe.publishableKey, origin: stripe.origin });
    if (stripe.error) console.error('Cartão (Stripe) desligado:', stripe.error);
    else if (!stripe.webhookSecret) console.error('Stripe sem STRIPE_WEBHOOK_SECRET: pagamentos só serão confirmados quando o cliente abrir a página do pedido.');
    else app.use(createStripeWebhook({ stripe: stripe.stripe, secret: stripe.webhookSecret, client: card,
      onVerifiedCharge: (charge, eventId) => loja.applyVerifiedCharge(charge, eventId) }));
    checkout = ({ render, thumb }) => (loja = createLojaCheckout({ db, ...settings, render, thumb, card }));
    const hooks = { paradise: createParadiseWebhook, omegapay: createOmegaPayWebhook };
    for (const [name, g] of Object.entries(settings.gateways)) {
      app.use(hooks[name]({ client: g.client, token: g.webhookToken,
        onVerifiedCharge: (charge, eventId) => loja.applyVerifiedCharge(charge, eventId),
        log: (event, data) => console.log(event, JSON.stringify(data)) }));
    }
    console.log('Checkout Pix ligado:', Object.keys(settings.gateways).join(' + '));
  }
  // Status das integrações para o painel (só ligado/desligado e IDs públicos; nenhuma credencial).
  reportIntegrations(db, integrationStatus({ env, checkout: settings, stripe: settings.error ? {} : stripeSettings(env), schemaOk }))
    .catch(() => console.error('Não foi possível registrar o status das integrações.'));
  // Aba "Rastreio (RastroCode)" do painel: a chave fica só aqui; o painel chama com o token da sessão.
  let rastrocodeClient = null;
  try {
    rastrocodeClient = createRastrocodeClient({ apiKey: env.RASTROCODE_API_KEY?.trim(), baseUrl: env.RASTROCODE_API_BASE_URL || 'https://app.rastrocode.site' });
  } catch (error) { console.error('RastroCode desligada:', error.message); }
  app.use(createRastrocodePainel({
    db, client: rastrocodeClient, allowedOrigins: panelOrigins(env),
    verifyToken: async (token) => {
      const { data, error } = await auth.getUser(token);
      if (error) { if ([400, 401, 403].includes(error.status)) return null; throw new Error('Serviço de autenticação indisponível.'); }
      return data?.user?.id ?? null;
    },
    log: (event, data) => console.log(event, JSON.stringify(data)),
  }));
  app.use(createStorefront({ db, productMediaBaseUrl: env.PRODUCT_MEDIA_BASE_URL, checkout }));
  app.use(createAdminApp({ origin: APP_ORIGIN, auth: api, db, trustProxy: ingressCidrs }));
  return app;
}
