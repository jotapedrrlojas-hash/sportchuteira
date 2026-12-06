/**
 * Integração de servidor com a Rastrocode (criação de pedidos para logística/rastreio).
 *
 * Confirmado no painel do lojista: POST {base}/api/v1/orders ("cria um pedido na sua
 * operação"), GET {base}/api/v1/balance ("consulta o saldo atual de créditos"), autenticação
 * "Authorization: Bearer <chave>" e "Content-Type: application/json".
 * NÃO confirmado: o corpo JSON, a resposta, consulta/atualização de pedidos,
 * webhooks, limites e idempotência. A documentação exige login e não foi lida.
 * Por isso o corpo da requisição vem de um `mapOrder` fornecido depois que o
 * contrato for conferido; sem ele, nada é enviado e o pedido continua na fila.
 *
 * A chave existe só no servidor (RASTROCODE_API_KEY) e nunca é registrada em log.
 */

export class RastrocodeContractPendingError extends Error {
  constructor() {
    super('Contrato do JSON de pedidos da Rastrocode ainda não confirmado.');
    this.code = 'CONTRACT_PENDING';
  }
}

/** Padrão seguro: sem contrato confirmado, não monta nenhum corpo. */
export function pendingContractMapper() {
  throw new RastrocodeContractPendingError();
}

const keyShape = /^[\x21-\x7e]{16,512}$/;

/** Reduz a resposta do provedor a um JSON pequeno e sem dados de transporte. */
function compactResponse(value) {
  if (value == null || typeof value !== 'object') return null;
  const text = JSON.stringify(value);
  return text.length <= 4000 ? value : { truncated: true };
}

export function createRastrocodeClient({ apiKey, baseUrl = 'https://app.rastrocode.site', fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  if (!apiKey || !keyShape.test(apiKey)) return null;
  const origin = new URL(baseUrl);
  if (origin.protocol !== 'https:' || origin.username || origin.password) throw Error('RASTROCODE_API_BASE_URL deve ser HTTPS, sem credenciais.');
  const endpoint = new URL('/api/v1/orders', origin.origin).href;
  const balanceEndpoint = new URL('/api/v1/balance', origin.origin).href;

  return {
    endpoint,
    /**
     * Somente leitura: serve para validar a chave sem criar pedidos.
     * O formato da resposta não é documentado; ela é devolvida reduzida, sem interpretação.
     */
    async balance() {
      let res;
      try {
        res = await fetchImpl(balanceEndpoint, {
          method: 'GET',
          headers: { Authorization: 'Bearer ' + apiKey, Accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        return { ok: false, status: null, code: error?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR' };
      }
      let response = null;
      try { response = compactResponse(await res.json()); } catch { response = null; }
      return res.ok ? { ok: true, status: res.status, response } : { ok: false, status: res.status, code: 'HTTP_' + res.status };
    },
    /**
     * Retorna { outcome, status, response }:
     *  - accepted: HTTP 2xx
     *  - retry: 429 ou 503 (o provedor sinaliza que não processou)
     *  - rejected: demais 4xx (dados recusados; reenviar igual não resolve)
     *  - needs_review: timeout, rede ou outros 5xx — o pedido pode ter sido criado
     */
    async createOrder(body) {
      let res;
      try {
        res = await fetchImpl(endpoint, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        return { outcome: 'needs_review', status: null, code: error?.name === 'TimeoutError' ? 'TIMEOUT' : 'NETWORK_ERROR' };
      }
      let response = null;
      try { response = compactResponse(await res.json()); } catch { response = null; }
      if (res.ok) return { outcome: 'accepted', status: res.status, response };
      if (res.status === 429 || res.status === 503) return { outcome: 'retry', status: res.status, code: 'HTTP_' + res.status };
      if (res.status >= 400 && res.status < 500) return { outcome: 'rejected', status: res.status, code: 'HTTP_' + res.status, response };
      return { outcome: 'needs_review', status: res.status, code: 'HTTP_' + res.status };
    },
  };
}

/** Repositório PostgreSQL (migration 012). Todas as transições são atômicas. */
export function dispatchRepository(db) {
  return {
    /** Enfileira apenas pedidos pagos e confirmados; repetir a chamada não duplica. */
    async enqueue(orderId) {
      const { rows } = await db.query(`
        INSERT INTO sports.shipping_dispatches (order_id)
        SELECT o.id FROM sports.orders o
        WHERE o.id = $1 AND o.status IN ('confirmed','preparing')
          AND EXISTS (SELECT 1 FROM sports.payments p WHERE p.order_id = o.id AND p.status = 'paid')
        ON CONFLICT (order_id) DO NOTHING
        RETURNING order_id`, [orderId]);
      return rows.length === 1;
    },
    /** Reserva o envio: só um processo consegue passar de pending/retry para sending. */
    async claim(orderId, now) {
      const { rows } = await db.query(`
        UPDATE sports.shipping_dispatches SET state = 'sending', attempts = attempts + 1, updated_at = $2
        WHERE order_id = $1 AND state IN ('pending','retry') AND next_attempt_at <= $2
        RETURNING attempts`, [orderId, now]);
      return rows[0] ?? null;
    },
    async release(orderId, { state, code = null, response = null, nextAttemptAt = null, now }) {
      await db.query(`
        UPDATE sports.shipping_dispatches
        SET state = $2, last_error_code = $3, provider_response = COALESCE($4::jsonb, provider_response),
            next_attempt_at = COALESCE($5, next_attempt_at), updated_at = $6,
            accepted_at = CASE WHEN $2 = 'accepted' THEN $6 ELSE accepted_at END
        WHERE order_id = $1 AND state = 'sending'`,
      [orderId, state, code, response == null ? null : JSON.stringify(response), nextAttemptAt, now]);
    },
    async status(orderId) {
      const { rows } = await db.query('SELECT state, attempts, last_error_code FROM sports.shipping_dispatches WHERE order_id = $1', [orderId]);
      return rows[0] ?? null;
    },
    /** Carrega os dados do pedido necessários para o mapeamento (sem CPF). */
    async orderForDispatch(orderId) {
      const { rows } = await db.query(`
        SELECT o.id, o.order_number::text AS order_number, o.subtotal_cents, o.shipping_cents, o.discount_cents, o.total_cents,
               d.buyer_name, d.buyer_email, d.buyer_phone, d.postal_code, d.street, d.street_number, d.complement,
               d.neighborhood, d.city, d.state,
               COALESCE((SELECT json_agg(json_build_object('sku', i.sku_snapshot, 'name', i.product_snapshot, 'size', i.size_snapshot,
                 'color', i.color_snapshot, 'quantity', i.quantity, 'unit_price_cents', i.unit_price_cents) ORDER BY i.sku_snapshot)
                 FROM sports.order_items i WHERE i.order_id = o.id), '[]'::json) AS items
        FROM sports.orders o JOIN sports.order_private_details d ON d.order_id = o.id
        WHERE o.id = $1`, [orderId]);
      return rows[0] ?? null;
    },
  };
}

const backoffMinutes = [1, 5, 15, 60, 180];

/**
 * Envia um pedido já enfileirado. Nunca altera o status do pedido para "enviado":
 * isso depende de confirmação real (rastreio/postagem) registrada pela operação.
 */
export function createDispatcher({ repo, client, mapOrder = pendingContractMapper, now = () => new Date(), log = () => {} }) {
  return async function dispatch(orderId) {
    if (!client) return { state: 'not_configured' };
    const order = await repo.orderForDispatch(orderId);
    if (!order) return { state: 'not_found' };
    let body;
    try {
      body = mapOrder(order);
    } catch (error) {
      if (error instanceof RastrocodeContractPendingError) return { state: 'contract_pending' };
      throw error;
    }
    const at = now();
    const claim = await repo.claim(orderId, at);
    if (!claim) return { state: (await repo.status(orderId))?.state ?? 'not_queued', skipped: true };

    const result = await client.createOrder(body);
    const done = now();
    if (result.outcome === 'retry' && claim.attempts < backoffMinutes.length) {
      const next = new Date(done.getTime() + backoffMinutes[claim.attempts - 1] * 60000);
      await repo.release(orderId, { state: 'retry', code: result.code, nextAttemptAt: next, now: done });
    } else {
      const state = result.outcome === 'retry' ? 'needs_review' : result.outcome;
      await repo.release(orderId, { state, code: result.code ?? null, response: result.response ?? null, now: done });
    }
    // Log sem dados pessoais nem credenciais: apenas identificador interno e resultado.
    log('rastrocode.dispatch', { order: String(orderId).slice(0, 8), outcome: result.outcome, status: result.status });
    return { state: result.outcome === 'retry' && claim.attempts < backoffMinutes.length ? 'retry' : (result.outcome === 'retry' ? 'needs_review' : result.outcome) };
  };
}
