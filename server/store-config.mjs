/**
 * Configuração pública da loja, lida apenas do ambiente do servidor.
 * Nenhum valor sensível (chaves, tokens) é exposto no HTML: aqui ficam somente
 * dados de marca, contato público e identificadores de medição condicionados
 * ao consentimento. Ver docs/PENDENCIAS.md para o que ainda precisa ser preenchido.
 */

const clean = (value, max = 200) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const digits = (value) => clean(value, 20).replace(/\D/g, '');
const env = (name) => clean(process.env[name], 500);

/** Número no formato wa.me: DDI 55 + DDD + número (10 ou 11 dígitos após o 55). */
function whatsappNumber(raw) {
  const value = digits(raw);
  if (!value) return null;
  if (/^55\d{10,11}$/.test(value)) return value;
  if (/^\d{10,11}$/.test(value)) return '55' + value;
  return null;
}

function httpsUrl(value) {
  try {
    const url = new URL(clean(value, 300));
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function pixelId(value, pattern) {
  const id = clean(value, 64);
  return pattern.test(id) ? id : '';
}

const legalName = env('COMPANY_LEGAL_NAME');
const cnpj = digits(process.env.COMPANY_CNPJ);
const email = env('COMPANY_EMAIL');
const dpo = env('DPO_EMAIL');

export const consentMode = (() => {
  const value = env('COOKIE_CONSENT').toLowerCase();
  return ['on', 'off', 'auto'].includes(value) ? value : 'auto';
})();

export const analytics = {
  metaPixel: pixelId(process.env.META_PIXEL_ID, /^\d{6,20}$/),
  tiktokPixel: pixelId(process.env.TIKTOK_PIXEL_ID, /^[A-Z0-9]{8,32}$/),
  ga4: pixelId(process.env.GA4_MEASUREMENT_ID, /^G-[A-Z0-9]{4,20}$/),
};
export const hasAnalytics = Boolean(analytics.metaPixel || analytics.tiktokPixel || analytics.ga4);
/** Cartão (Stripe) ligado: as duas chaves no formato certo e do mesmo modo (mesma regra de server/stripe-checkout.mjs). */
export const cardPayments = (() => {
  const sk = /^(?:sk|rk)_(test|live)_/.exec(env('STRIPE_SECRET_KEY')), pk = /^pk_(test|live)_/.exec(env('STRIPE_PUBLISHABLE_KEY'));
  return Boolean(sk && pk && sk[1] === pk[1]);
})();
/** Formas de pagamento em texto corrido. */
export const payMethodsText = cardPayments ? 'Pix ou cartão de crédito' : 'Pix';
/** O aviso só existe quando há algo não essencial para consentir. */
export const needsConsent = consentMode === 'on' || (consentMode === 'auto' && hasAnalytics);

/** Origem pública (APP_ORIGIN) para URLs canônicas e sitemap. */
export const publicOrigin = (() => {
  try {
    const url = new URL(env('APP_ORIGIN'));
    return ['https:', 'http:'].includes(url.protocol) ? url.origin : null;
  } catch { return null; }
})();

/** Opções de frete informadas pela operação em 06/12/2026. Prazos contados após a confirmação do pagamento. */
export const shippingOptions = Object.freeze([
  Object.freeze({ id: 'gratis', name: 'Frete grátis', cents: 0, days: 10 }),
  Object.freeze({ id: 'expresso', name: 'Frete expresso', cents: 3000, days: 3 }),
]);

export const site = {
  name: 'SportsChuteiras',
  slogan: 'O futebol começa nos seus pés.',
  description: 'Chuteiras de campo, society, futsal e trava mista para quem leva o jogo a sério.',
  deliveryEstimate: env('DELIVERY_ESTIMATE') || 'até 10 dias (frete grátis) ou até 3 dias (frete expresso)',
  whatsapp: whatsappNumber(process.env.WHATSAPP_NUMBER),
  email: email || null,
  company: {
    legalName: legalName || null,
    cnpj: cnpj.length === 14 ? cnpj : null,
    address: env('COMPANY_ADDRESS') || null,
    email: email || null,
    dpo: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(dpo) ? dpo : null,
  },
  social: {
    instagram: httpsUrl(process.env.SOCIAL_INSTAGRAM_URL),
    tiktok: httpsUrl(process.env.SOCIAL_TIKTOK_URL),
  },
  support: {
    hours: env('SUPPORT_HOURS') || 'Segunda a sexta, das 9h às 18h',
  },
};

export const rastrocode = {
  apiKey: env('RASTROCODE_API_KEY') || null,
  baseUrl: (() => {
    try {
      const url = new URL(env('RASTROCODE_API_BASE_URL') || 'https://app.rastrocode.site');
      return url.protocol === 'https:' ? url.origin : 'https://app.rastrocode.site';
    } catch { return 'https://app.rastrocode.site'; }
  })(),
  /** Identificador público do widget, fornecido pela Rastrocode. Não alterar. */
  widgetSrc: (() => {
    const raw = env('RASTROCODE_WIDGET_SRC') || 'https://app.rastrocode.site/widget/dd9ec637-ef4d-11f1-b8e8-0050565c05b3.js';
    try {
      const url = new URL(raw);
      return url.protocol === 'https:' ? url.href : null;
    } catch { return null; }
  })(),
  trackerPage: '/rastrear-pedido',
};

/** Link de atendimento com mensagem inicial. Sem número configurado, não há botão. */
export function whatsappLink(message) {
  if (!site.whatsapp) return null;
  const text = typeof message === 'string' && message.trim() ? message.trim().slice(0, 400) : 'Olá! Vim pelo site da SportsChuteiras e gostaria de tirar uma dúvida.';
  return `https://wa.me/${site.whatsapp}?text=${encodeURIComponent(text)}`;
}

/** Lista operacional do que ainda depende de configuração real. */
export function pendingConfiguration() {
  const missing = [];
  if (!site.whatsapp) missing.push('WHATSAPP_NUMBER (DDI+DDD+número) para o botão de atendimento');
  if (!site.company.legalName) missing.push('COMPANY_LEGAL_NAME (razão social ou nome empresarial)');
  if (!site.company.cnpj) missing.push('COMPANY_CNPJ');
  if (!site.company.address) missing.push('COMPANY_ADDRESS (endereço comercial ou de contato)');
  if (!site.company.email) missing.push('COMPANY_EMAIL (e-mail oficial de atendimento)');
  if (!site.company.dpo) missing.push('DPO_EMAIL (responsável pelo tratamento de dados / LGPD)');
  if (!rastrocode.apiKey) missing.push('RASTROCODE_API_KEY (nova chave, após revogar a comprometida)');
  if (!hasAnalytics) missing.push('META_PIXEL_ID / TIKTOK_PIXEL_ID / GA4_MEASUREMENT_ID (medição)');
  missing.push('Contrato do JSON de criação de pedidos da Rastrocode (documentação retornou HTTP 403)');
  missing.push('Provedor de e-mail transacional e provedor oficial de WhatsApp Business');
  missing.push('Dados fiscais para emissão de nota');
  return missing;
}
