/**
 * Confirmação de pagamento pelo WhatsApp — API oficial da Meta (WhatsApp Cloud API).
 *
 * Confirmado na documentação da Meta (lida em 08/12/2026):
 *   - POST https://graph.facebook.com/{versão}/{ID do número}/messages, cabeçalho Authorization: Bearer <token>.
 *   - Corpo: { messaging_product: "whatsapp", recipient_type: "individual", to, type: "template",
 *              template: { name, language: { code }, components: [{ type: "body", parameters: [{ type: "text", text }] }] } }.
 *   - Sucesso: { messages: [{ id }] } (aceito pela Meta, não quer dizer entregue). Erro: { error: { code, message, error_data } }.
 *   - Fora da janela de 24 h só é permitido modelo (template) aprovado; texto livre seria recusado.
 *   - "to" aceita "+" e DDI; recomendado +55 + DDD + número.
 *
 * Variáveis (só na Vercel): WHATSAPP_CLOUD_TOKEN, WHATSAPP_PHONE_NUMBER_ID e, opcional, WHATSAPP_GRAPH_VERSION.
 * O painel (migração 036) liga/desliga e informa o nome do modelo aprovado. O modelo deve ter 3 variáveis no corpo:
 * {{1}} primeiro nome, {{2}} número do pedido, {{3}} valor total.
 * Cada pedido recebe no máximo uma mensagem (notification_outbox, chave única por pedido/evento/canal).
 */
const VERSAO_PADRAO = 'v27.0';
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export class WhatsAppError extends Error {
  constructor(code, retryable = false) { super('WhatsApp: ' + code); this.code = code; this.retryable = retryable; }
}

/** null = não configurado; { error } = configuração incompleta. businessAccountId é opcional (só a recuperação por WhatsApp
 * precisa dele, para listar os modelos aprovados); a confirmação de pagamento funciona sem ele. */
export function whatsappCloudConfig(env = process.env) {
  const token = env.WHATSAPP_CLOUD_TOKEN, phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token && !phoneNumberId) return null;
  if (!token || !phoneNumberId) return { error: 'falta ' + (token ? 'WHATSAPP_PHONE_NUMBER_ID' : 'WHATSAPP_CLOUD_TOKEN') };
  if (!/^\d{5,30}$/.test(phoneNumberId)) return { error: 'WHATSAPP_PHONE_NUMBER_ID deve ter só números (ID do número, não o telefone)' };
  const version = env.WHATSAPP_GRAPH_VERSION || VERSAO_PADRAO;
  if (!/^v\d{1,3}\.\d$/.test(version)) return { error: 'WHATSAPP_GRAPH_VERSION inválida (ex.: v27.0)' };
  const waba = env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim();
  const businessAccountId = waba && /^\d{5,30}$/.test(waba) ? waba : null;
  return { token, phoneNumberId, version, businessAccountId };
}

/** Celular brasileiro → +55DDDNÚMERO. null se não parecer um celular válido. */
export function telefoneWhatsapp(tel) {
  let d = String(tel ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  return '+55' + d;
}

export function createWhatsAppCloudClient({ token, phoneNumberId, version = VERSAO_PADRAO, businessAccountId = null, fetchImpl = fetch }) {
  const url = `https://graph.facebook.com/${version}/${phoneNumberId}/messages`;
  return {
    /** Envia um modelo. Para a confirmação de pagamento, passa `params` (variáveis do corpo). Para a recuperação por
     * WhatsApp, passa `components` já montados (cabeçalho, corpo e/ou botão). O `components` tem prioridade. */
    async sendTemplate({ to, name, language = 'pt_BR', params = [], components = null }) {
      const comps = components ?? [{ type: 'body', parameters: params.map((text) => ({ type: 'text', text: String(text) })) }];
      let res;
      try {
        res = await fetchImpl(url, {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'template',
            template: { name, language: { code: language }, components: comps },
          }),
          signal: AbortSignal.timeout(8000),
        });
      } catch { throw new WhatsAppError('sem_resposta', true); }
      const body = await res.json().catch(() => null);
      const id = body?.messages?.[0]?.id;
      if (res.ok && typeof id === 'string') return { messageId: id.slice(0, 200) };
      const code = Number(body?.error?.code);
      throw new WhatsAppError(Number.isInteger(code) && code > 0 ? 'meta_' + code : 'http_' + res.status, res.status >= 500);
    },
    /** Lista os modelos aprovados da conta (WhatsApp Business Account). Requer businessAccountId.
     * Confirmado na documentação da Meta: GET /{WABA}/message_templates?fields=name,status,language,category,components.
     * Devolve só os APPROVED; nunca lança por erro de rede (devolve { error }). */
    async listTemplates({ limit = 200 } = {}) {
      if (!businessAccountId) return { error: 'sem_waba' };
      const u = new URL(`https://graph.facebook.com/${version}/${businessAccountId}/message_templates`);
      u.searchParams.set('fields', 'name,status,language,category,components');
      u.searchParams.set('limit', String(Math.min(Math.max(limit, 1), 250)));
      let res;
      try {
        res = await fetchImpl(u.toString(), { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(8000) });
      } catch { return { error: 'sem_resposta' }; }
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const code = Number(body?.error?.code);
        return { error: Number.isInteger(code) && code > 0 ? 'meta_' + code : 'http_' + res.status };
      }
      const data = Array.isArray(body?.data) ? body.data : [];
      return { templates: data.filter((t) => t?.status === 'APPROVED') };
    },
  };
}

/** Motivos mais comuns, em português, para a tela do painel. */
export const MOTIVOS = {
  meta_132001: 'Modelo não existe nesse idioma ou ainda não foi aprovado.',
  meta_132000: 'O modelo não tem exatamente 3 variáveis ({{1}}, {{2}} e {{3}}).',
  meta_131026: 'O número do cliente não tem WhatsApp.',
  meta_190: 'Token da Meta inválido ou expirado.',
  meta_131047: 'Fora da janela de 24 h (use um modelo aprovado).',
};

/**
 * Envia a confirmação do pedido pago. Nunca lança: falhas ficam registradas na fila e no log.
 * @returns {Promise<string>} estado final ('sent', 'failed', 'skipped', 'desligado', 'duplicado')
 */
export function createPaymentWhatsApp({ db, client, log = console.error }) {
  let pronto = null, prontoEm = 0;
  async function migracaoOk() {
    if (pronto === null || (!pronto && Date.now() - prontoEm > 60_000)) {
      prontoEm = Date.now();
      const { rows: [r] } = await db.query(`SELECT to_regclass('sports.notification_outbox') IS NOT NULL
        AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'sports' AND table_name = 'store_settings' AND column_name = 'whatsapp_modelo') AS ok`);
      pronto = Boolean(r?.ok);
    }
    return pronto;
  }
  return async function confirmarPagamento(orderId) {
    try {
      if (!client || !(await migracaoOk())) return 'desligado';
      const { rows: [s] } = await db.query('SELECT whatsapp_confirmacao AS ligado, whatsapp_modelo AS modelo, whatsapp_idioma AS idioma FROM sports.store_settings WHERE singleton');
      if (!s?.ligado || !s.modelo) return 'desligado';
      const { rows: [o] } = await db.query(`SELECT o.order_number::text AS numero, o.total_cents, d.buyer_name, d.buyer_phone
        FROM sports.orders o JOIN sports.order_private_details d ON d.order_id = o.id WHERE o.id = $1`, [orderId]);
      if (!o) return 'skipped';
      const { rows: claim } = await db.query(`INSERT INTO sports.notification_outbox (order_id, event, channel) VALUES ($1, 'payment_confirmed', 'whatsapp')
        ON CONFLICT (order_id, event, channel) DO NOTHING RETURNING id`, [orderId]);
      if (!claim.length) return 'duplicado';
      const fim = (state, reason, messageId = null) => db.query(`UPDATE sports.notification_outbox SET state = $2, reason = $3, provider_message_id = $4,
        sent_at = CASE WHEN $2 = 'sent' THEN now() END WHERE order_id = $1 AND event = 'payment_confirmed' AND channel = 'whatsapp'`, [orderId, state, reason, messageId]);
      const to = telefoneWhatsapp(o.buyer_phone);
      if (!to) { await fim('skipped', 'telefone_invalido'); return 'skipped'; }
      const nome = String(o.buyer_name ?? '').trim().split(/\s+/)[0] || 'cliente';
      try {
        const r = await client.sendTemplate({ to, name: s.modelo, language: s.idioma || 'pt_BR', params: [nome, o.numero, brl.format(o.total_cents / 100).replace(/\s/g, ' ')] });
        await fim('sent', null, r.messageId);
        return 'sent';
      } catch (error) {
        const reason = /^[a-z0-9_]{1,40}$/.test(error?.code ?? '') ? error.code : 'erro_envio';
        await fim('failed', reason);
        log('whatsapp.confirmacao', reason);
        return 'failed';
      }
    } catch (error) {
      log('whatsapp.confirmacao', /^[A-Z0-9_]{1,40}$/.test(error?.code ?? '') ? error.code : 'SEM_CODIGO');
      return 'failed';
    }
  };
}
