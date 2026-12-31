import { createClient } from '@supabase/supabase-js';
import { criarPool, avisoPorta } from './banco-pool.mjs';
import express from 'express';
import { createAdminApp } from './admin-app.mjs';
import { createStorefront } from './storefront.mjs';
import { configureCheckoutQuote } from './checkout.mjs';
import { checkoutSettings, checkoutSchemaReady, createLojaCheckout } from './loja-checkout.mjs';
import { createParadiseWebhook } from './paradise.mjs';
import { createOmegaPayWebhook } from './omegapay.mjs';
import { createVizzionPayWebhook } from './vizzionpay.mjs';
import { stripeSettings, createStripeCardClient, createStripeWebhook } from './stripe-checkout.mjs';
import { mercadoPagoSettings, createMercadoPagoCardClient, createMercadoPagoWebhook } from './mercadopago-card.mjs';
import { pagBankSettings, createPagBankCardClient, createPagBankWebhook } from './pagbank-card.mjs';
import { asaasSettings, createAsaasCardClient, createAsaasWebhook } from './asaas-card.mjs';
import { infinitePaySettings, infinitePaySchemaReady, createInfinitePayCardClient, createInfinitePayWebhook } from './infinitepay-card.mjs';
import { cardInstallments } from './parcelas.mjs';
import { createPixAvulsoPainel, aplicarPixAvulso, PREFIXO_AVULSO } from './pix-avulso-painel.mjs';
import { integrationStatus, reportIntegrations } from './integracoes.mjs';
import { createRastrocodeClient } from './rastrocode.mjs';
import { createRastrocodePainel } from './rastrocode-painel.mjs';
import { metaRoutes } from './meta-ads.mjs';
import { tiktokAdsConfig, createTikTokAdsClient, createTikTokAdsRoutes } from './tiktok-ads.mjs';
import { cpfKey as lerChaveCpf } from './cpf-cripto.mjs';
import { whatsappCloudConfig, createWhatsAppCloudClient, createPaymentWhatsApp } from './whatsapp-cloud.mjs';
import { metaConversionsConfig, createMetaConversions } from './meta-conversoes.mjs';
import { tiktokEventsConfig, createTikTokEvents, combinarConversoes } from './tiktok-eventos.mjs';
import { analytics, publicOrigin } from './store-config.mjs';
import { avaliacoesIaConfig, createAvaliacoesIA, createAnthropicClient } from './avaliacoes-ia.mjs';
import { createAvaliacoesPainel } from './avaliacoes-painel.mjs';
import { createPainelRoutes } from './painel-api.mjs';
import { createMpRelatorios } from './mercadopago-relatorios.mjs';
import { gmailConfig, gmailLoginConfig, createGmail } from './gmail.mjs';
import { createContaCliente } from './conta-cliente.mjs';
import { createRecuperacaoEmail } from './recuperacao-email.mjs';
import { createRecuperacaoWhatsapp, createWhatsappWebhook } from './recuperacao-whatsapp.mjs';
import { mediaBase } from './store-markup.mjs';
import { vapidConfig, createWebPush } from './web-push.mjs';
import { createNotificacoesPainel } from './notificacoes-painel.mjs';
import { createResumoIA } from './resumo-ia.mjs';
import { pushoverConfig, createPushover } from './pushover.mjs';
import { configurarLimiteBanco, limitar } from './limite-banco.mjs';
import { criarChecagemMfa, getUserComMfa } from './mfa-painel.mjs';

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
  const aviso = avisoPorta(url);
  if (aviso) console.error(aviso);
  const db = criarPool({
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: true, ...(env.DATABASE_CA_PEM ? { ca: env.DATABASE_CA_PEM.replaceAll('\\n', '\n') } : {}) },
    connectionTimeoutMillis: 5000,
    query_timeout: 5000,
    statement_timeout: 5000,
  });
  db.on('error', () => console.error('A conexão com o banco foi interrompida.'));
  configurarLimiteBanco(db); // limite de tentativas compartilhado entre instâncias (migração 047)
  const boundedFetch = (url, options = {}) => fetch(url, {
    ...options, signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(8000)]) : AbortSignal.timeout(8000),
  });
  const auth = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: boundedFetch },
  }).auth;
  // 2FA (migração 049): toda verificação de sessão do painel passa por aqui.
  const getUserSeguro = getUserComMfa((token) => auth.getUser(token), criarChecagemMfa(db));
  // Isolate the Supabase client across HTTP requests: sign-in mutates that client's auth state.
  const newAuth = () => createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: boundedFetch },
  }).auth;
  const api = {
    signInWithPassword: (credentials) => newAuth().signInWithPassword(credentials),
    getUser: getUserSeguro,
    admin: { signOut: (token, scope) => auth.admin.signOut(token, scope) },
  };
  const app = express();
  app.disable('x-powered-by');
  // CPF criptografado (CPF_ENCRYPTION_KEY) e confirmação de pagamento pelo WhatsApp (API oficial da Meta).
  const chaveCpf = lerChaveCpf(env);
  if (chaveCpf?.error) console.error('CPF não será gravado:', chaveCpf.error);
  const cpfKey = Buffer.isBuffer(chaveCpf) ? chaveCpf : null;
  const whats = whatsappCloudConfig(env);
  if (whats?.error) console.error('WhatsApp (confirmação) desligado:', whats.error);
  // API de Conversões da Meta: token só na Vercel; usa o mesmo pixel do navegador (variável ou painel).
  const metaCapi = metaConversionsConfig(env);
  if (metaCapi?.error) console.error('Meta (API de Conversões) desligada:', metaCapi.error);
  // Events API do TikTok (Fase 3): mesmo molde, mesmo pixel do navegador; as duas recebem os mesmos eventos.
  const tiktokEv = tiktokEventsConfig(env);
  if (tiktokEv?.error) console.error('TikTok (Events API) desligada:', tiktokEv.error);
  const conversions = combinarConversoes([
    metaCapi && !metaCapi.error ? createMetaConversions({ db, ...metaCapi, origin: APP_ORIGIN, pixelId: () => analytics.metaPixel }) : null,
    tiktokEv && !tiktokEv.error ? createTikTokEvents({ db, ...tiktokEv, origin: APP_ORIGIN, pixelId: () => analytics.tiktokPixel }) : null,
  ]);
  // Cliente da WhatsApp Cloud compartilhado pela confirmação de pagamento e pela recuperação por WhatsApp.
  const whatsClient = whats && !whats.error ? createWhatsAppCloudClient(whats) : null;
  const avisoPago = createPaymentWhatsApp({ db, client: whatsClient });
  const panelOrigins = (env.ADMIN_PANEL_ORIGIN || 'https://www.sportschuteiras.org,https://sportschuteiras.org').split(',').map((v) => v.trim()).filter(Boolean);
  // Notificações push do painel (migração 039): chaves VAPID só na Vercel; sem elas, nada é enviado.
  const vapid = vapidConfig(env);
  if (vapid?.error) console.error(vapid.error);
  const verifyToken = async (token) => {
    const { data, error } = await getUserSeguro(token);
    if (error) { if ([400, 401, 403].includes(error.status)) return null; throw new Error('Serviço de autenticação indisponível.'); }
    return data?.user?.id ?? null;
  };
  // Motivo (sem valores) mostrado no painel quando as notificações não ligam: facilita achar a variável que falta.
  const pushMotivo = vapid?.error ?? (vapid ? null : 'O servidor da loja não encontrou VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY nem VAPID_SUBJECT neste deploy. Confira se foram cadastradas no projeto da Vercel que tem o domínio da loja, em Production, e faça um Redeploy.');
  // IA (ANTHROPIC_API_KEY): escreve os resumos do dia e ajuda nas avaliações.
  const iaCfg = avaliacoesIaConfig(env);
  if (iaCfg?.error) console.error('IA desligada:', iaCfg.error);
  // Pushover: som de venda no iPhone do dono com o painel fechado.
  const pushoverCfg = pushoverConfig(env);
  if (pushoverCfg?.error) console.error('Pushover desligado:', pushoverCfg.error);
  const notificacoes = createNotificacoesPainel({ db, push: vapid && !vapid.error ? createWebPush({ vapid }) : null, pushMotivo,
    verifyToken, allowedOrigins: [APP_ORIGIN, ...panelOrigins], cronSecret: env.CRON_SECRET || '',
    resumoIa: iaCfg && !iaCfg.error ? createResumoIA({ client: createAnthropicClient(iaCfg), model: iaCfg.model }) : null, iaMotivo: iaCfg?.error ?? null,
    pushover: pushoverCfg && !pushoverCfg.error ? createPushover(pushoverCfg) : null, pushoverMotivo: pushoverCfg?.error ?? null });
  app.use(notificacoes.router);
  const notify = (ev) => notificacoes.evento(ev);
  // Checkout da loja (criado mais abaixo): o painel usa para conferir pagamentos no gateway.
  let lojaPagamentos = null;
  // Saldo e extrato do Mercado Pago (relatórios oficiais, só leitura): usa o mesmo MERCADOPAGO_ACCESS_TOKEN do checkout.
  const tokenMp = env.MERCADOPAGO_ACCESS_TOKEN?.trim();
  const mpRelatorios = /^(APP_USR|TEST)-[\w-]{20,200}$/.test(tokenMp ?? '') ? createMpRelatorios({ accessToken: tokenMp }) : null;
  app.use(createPainelRoutes({ db, auth: api, express, panelOrigins, cpfKey, pagamentos: () => lojaPagamentos, mpRelatorios: () => mpRelatorios }));
  const ingressCidrs = proxyTrust(env);
  app.set('trust proxy', ingressCidrs);
  // Recuperação por e-mail (migração 059): Gmail só para enviar, credenciais só na Vercel.
  // O envio para clientes exige EMAIL_RECUPERACAO_ENVIO=ligado; sem ela, só o teste para quem está logado.
  const gmailCfg = gmailConfig(env);
  const origemLoja = new URL(APP_ORIGIN).origin;
  const gmail = gmailCfg.faltam ? null : createGmail({ ...gmailCfg, redirectUri: origemLoja + '/api/gmail/callback' });
  // Remetente dos códigos de login (migração 077): conexão própria; GMAIL_LOGIN_OAUTH_* dá a ele também um cliente OAuth próprio.
  const gmailLoginCfg = gmailLoginConfig(env);
  const gmailLogin = gmailLoginCfg.faltam ? null : createGmail({ ...gmailLoginCfg, uso: 'login', redirectUri: origemLoja + '/api/gmail/callback' });
  app.use(createRecuperacaoEmail({ db, auth: api, origem: origemLoja, allowedOrigins: [origemLoja, ...panelOrigins], faltam: gmailCfg.faltam ?? [],
    painelUrl: panelOrigins[0] ? panelOrigins[0] + '/admin#/recuperacao-email' : null, liberado: env.EMAIL_RECUPERACAO_ENVIO?.trim() === 'ligado',
    gmail, gmailLogin, faltamLogin: gmailLoginCfg.faltam ?? [] }));
  // Conta do cliente (migração 074): código de entrada pela conta do login ou, até ela ser conectada, pelo Gmail do marketing. LOGIN_CLIENTE=desligado esconde o login.
  const conta = createContaCliente({ db, gmail, gmailLogin, origem: origemLoja, cpfKey, ligado: env.LOGIN_CLIENTE?.trim() !== 'desligado' });
  // Recuperação por WhatsApp (migração 070): modelos aprovados da Meta, fila de envios e webhook de status.
  // O envio para clientes exige WHATSAPP_MARKETING_ENVIO=ligado; sem ela, só o teste para o número do admin.
  app.use(createRecuperacaoWhatsapp({ db, auth: api, client: whatsClient, allowedOrigins: [origemLoja, ...panelOrigins],
    mediaBase: env.PRODUCT_MEDIA_BASE_URL ? mediaBase(env.PRODUCT_MEDIA_BASE_URL).toString() : '',
    liberado: env.WHATSAPP_MARKETING_ENVIO?.trim() === 'ligado', cronSecret: env.CRON_SECRET || '',
    faltam: whats?.error ? [whats.error] : (!whats ? ['WHATSAPP_CLOUD_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID'] : (whats.businessAccountId ? [] : ['WHATSAPP_BUSINESS_ACCOUNT_ID'])) }));
  app.use(createWhatsappWebhook({ db, verifyToken: env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() || '', appSecret: env.WHATSAPP_APP_SECRET?.trim() || '' }));
  const checkoutQuote = await configureCheckoutQuote({ db, enabled: env.CHECKOUT_QUOTE_ENABLED });
  if (checkoutQuote) {
    const checkoutApp = express();
    checkoutApp.set('trust proxy', ingressCidrs);
    checkoutApp.use(checkoutQuote);
    app.use(checkoutApp);
  }
  // Checkout Pix: só liga com ao menos um gateway (VizzionPay, OmegaPay e/ou Paradise) configurado e o banco com as migrações 004, 006 e 013.
  let checkout = null;
  const settings = checkoutSettings(env);
  let schemaOk = true, infinitepay = null;
  if (settings.error) {
    console.error('Checkout desligado:', settings.error);
  } else if (!(schemaOk = await checkoutSchemaReady(db).catch(() => true))) { // banco fora do ar na partida: não desliga
    console.error('Checkout desligado: rode db/checkout-supabase.sql no Supabase (migrações 004, 006 e 013).');
  } else {
    let loja;
    // Webhooks: limite generoso por IP (os gateways reenviam quando recebem 429), contado no banco.
    app.use('/webhooks', limitar('webhooks', { windowMs: 60_000, limit: 300, standardHeaders: false, legacyHeaders: false,
      handler: (_req, res) => res.status(429).end() }));
    // Cartão (Stripe): opção extra no mesmo checkout; só liga com STRIPE_SECRET_KEY e STRIPE_PUBLISHABLE_KEY.
    // Com as chaves do Mercado Pago, o cartão passa a ser pelo Mercado Pago (a Stripe fica de lado).
    const mp = mercadoPagoSettings(env);
    const stripe = mp.error ? stripeSettings(env) : { error: 'cartão pelo Mercado Pago' };
    let mpCard = null;
    let card = stripe.error ? null : createStripeCardClient({ stripe: stripe.stripe, publishableKey: stripe.publishableKey, origin: stripe.origin });
    if (!mp.error) {
      card = mpCard = createMercadoPagoCardClient(mp);
      if (!mp.webhookSecret) console.error('Mercado Pago sem MERCADOPAGO_WEBHOOK_SECRET: avisos aceitos sem assinatura (o pagamento é sempre relido na API).');
      // Mesmo webhook para pedidos da loja e Pix avulso do painel (referência "avulso-…").
      if (mp.threeDs) console.log('Cartão: confirmação com o banco (3DS) ligada para compras de risco.');
      app.use(createMercadoPagoWebhook({ client: mpCard, secret: mp.webhookSecret, onVerifiedCharge: (charge, eventId) =>
        String(charge.orderId).startsWith(PREFIXO_AVULSO)
          ? aplicarPixAvulso(db, charge, { log: console.error }).then((r) => {
            if (r?.situacao === 'paid') notify({ tipo: 'pix_avulso', id: String(charge.orderId).slice(PREFIXO_AVULSO.length), cents: charge.amountCents });
            return r;
          })
          : loja.applyVerifiedCharge(charge, eventId) }));
      console.log('Cartão ligado: Mercado Pago', mp.pro ? '(Checkout Pro)' : '(formulário na loja)');
    } else if (env.MERCADOPAGO_PUBLIC_KEY || env.MERCADOPAGO_ACCESS_TOKEN) console.error('Cartão (Mercado Pago) desligado:', mp.error);
    if (mp.error && stripe.error) console.error('Cartão (Stripe) desligado:', stripe.error);
    else if (!stripe.webhookSecret) console.error('Stripe sem STRIPE_WEBHOOK_SECRET: pagamentos só serão confirmados quando o cliente abrir a página do pedido.');
    else app.use(createStripeWebhook({ stripe: stripe.stripe, secret: stripe.webhookSecret, client: card,
      onVerifiedCharge: (charge, eventId) => loja.applyVerifiedCharge(charge, eventId) }));
    // Cartão pelo PagBank (CARTAO_PROVEDOR=pagbank): o Mercado Pago continua no Pix. Configuração incompleta: o cartão fica como estava.
    const pagbank = pagBankSettings(env);
    // Com o token cadastrado, o cliente e o aviso ficam de pé mesmo ao voltar para o Mercado Pago: pedidos já abertos no PagBank confirmam.
    const pbConta = pagBankSettings(env, { exigirProvedor: false });
    const pbClient = pbConta.error ? null : createPagBankCardClient(pbConta);
    if (pbClient) app.use(createPagBankWebhook({ token: pbConta.token, onNotice: (orderId) => loja.applyPagBankNotice(orderId) }));
    if (!pagbank.error) {
      card = pbClient;
      console.log('Cartão ligado: PagBank', `(${pagbank.ambiente})`);
    } else if (!pagbank.desligado) console.error('Cartão (PagBank) desligado:', pagbank.error);
    // Cartão pela InfinitePay (CARTAO_PROVEDOR=infinitepay): mesmas regras do PagBank, e só com a migração 079 (onde ficam o link e os códigos da venda).
    infinitepay = infinitePaySettings(env);
    const ipConta = infinitePaySettings(env, { exigirProvedor: false });
    const ipClient = !ipConta.error && await infinitePaySchemaReady(db).catch(() => true) ? createInfinitePayCardClient(ipConta) : null;
    if (!infinitepay.error && !ipClient) infinitepay = { error: 'falta rodar a migração 079_cartao_infinitepay.sql' };
    if (ipClient) app.use(createInfinitePayWebhook({ onNotice: (ref) => loja.applyInfinitePayNotice(ref) }));
    if (!infinitepay.error) { card = ipClient; console.log('Cartão ligado: InfinitePay'); }
    else if (!infinitepay.desligado) console.error('Cartão (InfinitePay) desligado:', infinitepay.error);
    // Cartão pelo Asaas (CARTAO_PROVEDOR=asaas): mesma regra. Configuração incompleta: o cartão fica no provedor anterior.
    const asaas = asaasSettings(env);
    const asConta = asaasSettings(env, { exigirProvedor: false });
    const asClient = asConta.error ? null : createAsaasCardClient(asConta);
    if (asClient) app.use(createAsaasWebhook({ token: asConta.webhookToken, client: asClient, onNotice: (checkoutId, tipo) => loja.applyAsaasNotice(checkoutId, tipo) }));
    if (!asaas.error) {
      card = asClient;
      console.log('Cartão ligado: Asaas', `(${asaas.ambiente})`);
    } else if (!asaas.desligado) console.error('Cartão (Asaas) desligado:', asaas.error);
    checkout = (opts) => (loja = lojaPagamentos = createLojaCheckout({ db, ...settings, ...opts, card, mercadoPago: mpCard, pagBank: pbClient, infinitePay: ipClient, asaas: asClient, cpfKey, notify, conversions,
      // Venda paga: aviso no painel (push, em segundo plano) e confirmação ao cliente pelo WhatsApp.
      onPaid: (orderId) => { notify({ tipo: 'venda', orderId }); return avisoPago(orderId); },
      installments: mp.error && pagbank.error && infinitepay.error && asaas.error ? null : cardInstallments(env) }));
    const hooks = { vizzionpay: createVizzionPayWebhook, paradise: createParadiseWebhook, omegapay: createOmegaPayWebhook };
    for (const [name, g] of Object.entries(settings.gateways)) {
      app.use(hooks[name]({ client: g.client, token: g.webhookToken,
        onVerifiedCharge: (charge, eventId) => loja.applyVerifiedCharge(charge, eventId),
        log: (event, data) => console.log(event, JSON.stringify(data)) }));
    }
    console.log('Checkout Pix ligado:', [...(!mp.error && settings.pixMercadoPago !== 'desligado' ? ['mercadopago (' + settings.pixMercadoPago + ')'] : []), ...Object.keys(settings.gateways)].join(' + '));
  }
  // Status das integrações para o painel (só ligado/desligado e IDs públicos; nenhuma credencial).
  reportIntegrations(db, integrationStatus({ env, checkout: settings, stripe: settings.error ? {} : stripeSettings(env), mercadopago: settings.error ? {} : mercadoPagoSettings(env), pagbank: settings.error ? null : pagBankSettings(env), infinitepay, asaas: settings.error ? null : asaasSettings(env), schemaOk, cpf: chaveCpf, whatsapp: whats, metaCapi }))
    .catch(() => console.error('Não foi possível registrar o status das integrações.'));
  // Aba "Rastreio (RastroCode)" do painel: a chave fica só aqui; o painel chama com o token da sessão.
  let rastrocodeClient = null;
  try {
    rastrocodeClient = createRastrocodeClient({ apiKey: env.RASTROCODE_API_KEY?.trim(), baseUrl: env.RASTROCODE_API_BASE_URL || 'https://app.rastrocode.site' });
  } catch (error) { console.error('RastroCode desligada:', error.message); }
  app.use(createRastrocodePainel({
    db, client: rastrocodeClient, allowedOrigins: [APP_ORIGIN, ...panelOrigins], cpfKey,
    carrier: env.RASTROCODE_CARRIER?.trim() || 'RastroCode',
    verifyToken: async (token) => {
      const { data, error } = await getUserSeguro(token);
      if (error) { if ([400, 401, 403].includes(error.status)) return null; throw new Error('Serviço de autenticação indisponível.'); }
      return data?.user?.id ?? null;
    },
    log: (event, data) => console.log(event, JSON.stringify(data)),
  }));
  // Pix avulso no painel (Vendas → Gerar Pix): só com as chaves do Mercado Pago; migração 038.
  const mpPainel = mercadoPagoSettings(env);
  app.use(createPixAvulsoPainel({
    db, client: mpPainel.error ? null : createMercadoPagoCardClient(mpPainel), allowedOrigins: [APP_ORIGIN, ...panelOrigins],
    verifyToken: async (token) => {
      const { data, error } = await getUserSeguro(token);
      if (error) { if ([400, 401, 403].includes(error.status)) return null; throw new Error('Serviço de autenticação indisponível.'); }
      return data?.user?.id ?? null;
    },
    log: (...a) => console.error(...a),
  }));
  app.use(metaRoutes({ db, env, express, auth: api, panelOrigins }));
  // TikTok Ads (migração 031): métricas reais por campanha, buscadas com o token guardado só na Vercel.
  const tiktokAds = tiktokAdsConfig(env);
  if (tiktokAds && !tiktokAds.error) {
    app.use(createTikTokAdsRoutes({ db, express, auth: api, panelOrigins, cronSecret: env.CRON_SECRET || '', notificar: (m) => notificacoes.notificar(m),
      clients: tiktokAds.advertiserIds.map((advertiserId) => createTikTokAdsClient({ token: tiktokAds.token, advertiserId })) }));
  } else if (tiktokAds?.error) console.error(tiktokAds.error);
  // Avaliações reais (Fase 5, migração 052): IA do painel (ANTHROPIC_API_KEY) e pedidos de avaliação pelo WhatsApp (cron diário).
  app.use(createAvaliacoesPainel({ db, express, verifyToken, allowedOrigins: [APP_ORIGIN, ...panelOrigins], cronSecret: env.CRON_SECRET || '',
    ia: iaCfg && !iaCfg.error ? createAvaliacoesIA({ client: createAnthropicClient(iaCfg), model: iaCfg.model }) : null, iaMotivo: iaCfg?.error ?? null,
    whatsapp: whats && !whats.error ? createWhatsAppCloudClient(whats) : null, origem: publicOrigin || APP_ORIGIN }));
  app.use(createStorefront({ db, productMediaBaseUrl: env.PRODUCT_MEDIA_BASE_URL, checkout, notify, conversions, conta }));
  app.use(createAdminApp({ origin: APP_ORIGIN, auth: api, db, trustProxy: ingressCidrs }));
  return app;
}
