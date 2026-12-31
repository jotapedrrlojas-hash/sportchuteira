// Parcelamento no cartão (Mercado Pago): valores REAIS das parcelas, consultados na API pública do Mercado Pago
// (GET /v1/payment_methods/installments, só com a chave pública). Os juros são os da conta no Mercado Pago;
// nunca anunciamos "sem juros" sem a taxa da parcela ser 0. Sem resposta, a loja mostra só o texto genérico.
// Com o cartão pelo PagBank (CARTAO_PROVEDOR=pagbank), os valores vêm da API de taxas dele, com o token no servidor.
import { pagBankSettings, createPagBankCardClient, PAGBANK_MAX_PARCELAS } from './pagbank-card.mjs';
import { asaasSettings, ASAAS_MAX_PARCELAS } from './asaas-card.mjs';
import { infinitePaySettings } from './infinitepay-card.mjs';

const API = 'https://api.mercadopago.com/v1/payment_methods/installments';

/** Máximo de parcelas oferecido na loja (CARTAO_MAX_PARCELAS, 1–18; padrão 12). */
export function maxInstallments(env = process.env) {
  const n = Number.parseInt(env.CARTAO_MAX_PARCELAS ?? '', 10);
  const max = Number.isInteger(n) && n >= 1 && n <= 18 ? n : 12;
  if (!asaasSettings(env).error) return Math.min(max, ASAAS_MAX_PARCELAS);
  return pagBankSettings(env).error && infinitePaySettings(env).error ? max : Math.min(max, PAGBANK_MAX_PARCELAS);
}

/**
 * Consulta e guarda em memória (6 h por valor) as parcelas de um valor.
 * Resultado: { max, maxInterestFree, last: { n, installmentCents, totalCents, interestFree } } ou null.
 */
export function createInstallments({ publicKey, plans = null, max = 12, fetchImpl = fetch, now = () => Date.now(), ttlMs = 6 * 3600_000, log = console.error } = {}) {
  if (!publicKey && !plans) return { enabled: false, max, quote: async () => null };
  const cache = new Map();
  const race = (p, ms) => (Number.isFinite(ms) ? Promise.race([p, new Promise((r) => setTimeout(r, ms, null).unref?.())]) : p);
  const doMercadoPago = async (cents) => {
    const url = `${API}?public_key=${encodeURIComponent(publicKey)}&amount=${(cents / 100).toFixed(2)}&payment_method_id=master`;
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(2500), headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return (await res.json())?.[0]?.payer_costs ?? [];
  };
  async function load(cents) {
    const costs = (await (plans ? plans(cents) : doMercadoPago(cents)))
      .filter((c) => Number.isInteger(c.installments) && c.installments >= 1 && c.installments <= max && Number.isFinite(c.installment_amount));
    if (!costs.length) return null;
    const pick = (c) => ({ n: c.installments, installmentCents: Math.round(c.installment_amount * 100),
      totalCents: Math.round((c.total_amount ?? c.installment_amount * c.installments) * 100), interestFree: c.installment_rate === 0 });
    const last = pick(costs.reduce((a, b) => (b.installments > a.installments ? b : a)));
    const free = costs.filter((c) => c.installment_rate === 0).map((c) => c.installments);
    return { max: last.n, maxInterestFree: free.length ? Math.max(...free) : 1, last };
  }
  return {
    enabled: true, max,
    /** waitMs: quanto a página espera; a consulta segue em segundo plano e fica no cache para o próximo acesso. */
    async quote(cents, { waitMs = Infinity } = {}) {
      if (!Number.isSafeInteger(cents) || cents <= 0) return null;
      const hit = cache.get(cents);
      if (hit && (hit.pending || now() - hit.at < hit.ttl)) return hit.pending ? race(hit.pending, waitMs) : hit.value;
      if (cache.size > 2000) cache.clear();
      const pending = load(cents).then((value) => { cache.set(cents, { at: now(), ttl: ttlMs, value }); return value; },
        (error) => { cache.set(cents, { at: now(), ttl: 60_000, value: null }); log('parcelas.erro', error?.name ?? 'SEM_CODIGO'); return null; }); // tenta de novo em 1 min
      cache.set(cents, { pending });
      return race(pending, waitMs);
    },
  };
}

/** Parcelas de quem processa o cartão na loja. A InfinitePay e o Asaas não têm consulta de taxas: fica só o texto genérico, sem valor de parcela. */
export function cardInstallments(env = process.env) {
  const pb = pagBankSettings(env), max = maxInstallments(env);
  if (!asaasSettings(env).error) return createInstallments({ max }); // "sem juros" só depois da homologação (docs/ASAAS.md)
  if (!infinitePaySettings(env).error) return createInstallments({ max });
  if (pb.error) return createInstallments({ publicKey: env.MERCADOPAGO_PUBLIC_KEY?.trim(), max });
  const client = createPagBankCardClient(pb);
  return createInstallments({ plans: (cents) => client.installmentPlans(cents, max), max });
}

/** Texto da parcela: "12x de R$ 45,72" (+ "sem juros" só quando a taxa é zero). */
export function installmentText(q, brl) {
  if (!q?.last || q.last.n < 2) return '';
  return `${q.last.n}x de ${brl(q.last.installmentCents)}${q.last.interestFree ? ' sem juros' : ''}`;
}
