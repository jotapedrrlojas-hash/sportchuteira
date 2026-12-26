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
  constructor(code, retryable = false, meta = null) { super('WhatsApp: ' + code); this.code = code; this.retryable = retryable; this.meta = meta; }
}

/** Texto da Meta sem segredos: tira o token usado, qualquer token no formato da Meta e parâmetros sensíveis de URL. */
export function limparMensagemMeta(texto, segredos = []) {
  let t = String(texto ?? '');
  for (const s of segredos) if (typeof s === 'string' && s.length >= 6) t = t.replaceAll(s, '[oculto]');
  return t.replace(/\b(access_token|input_token|appsecret_proof|client_secret|token)(\s*[=:]\s*)"?[^\s&"',]+/gi, '$1$2[oculto]')
    .replace(/Bearer\s+[^\s"',]+/gi, 'Bearer [oculto]').replace(/\bEAA[\w-]{8,}/g, '[oculto]').replace(/\b[0-9a-f]{32,}\b/gi, '[oculto]')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 300);
}
/** Erro da Meta reduzido ao que pode ir para a tela do superadmin: status HTTP, código, subcódigo e mensagem limpa. */
export function lerErroMeta(status, body, segredos = []) {
  const e = body?.error ?? {};
  const inteiro = (v) => { const n = Number(v); return v != null && Number.isInteger(n) && n >= 0 ? n : null; };
  const detalhe = typeof e.error_data?.details === 'string' ? e.error_data.details : '';
  return { http: status, codigo: inteiro(e.code), subcodigo: inteiro(e.error_subcode),
    mensagem: limparMensagemMeta([e.message, detalhe].filter((x) => typeof x === 'string' && x).join(' · '), segredos) || null };
}
const codigoDoErro = (meta) => (meta.codigo > 0 ? 'meta_' + meta.codigo : 'http_' + meta.http);

/** Vídeo aceito pela Meta (documentação de mídia, lida em 26/12/2026): MP4 ou 3GP, até 16 MB, H.264 + AAC. */
export const VIDEO_MAX = 16 * 1024 * 1024;
export const VIDEO_MIMES = ['video/mp4', 'video/3gpp'];
// O arquivo é baixado só destes domínios da Meta: o token nunca segue para outro endereço.
const HOST_MIDIA = /^([a-z0-9-]+\.)*(fbsbx\.com|fbcdn\.net|facebook\.com|whatsapp\.net)$/i;

/** null = não configurado; { error } = configuração incompleta. businessAccountId é opcional (só a recuperação por WhatsApp
 * precisa dele, para listar os modelos aprovados); a confirmação de pagamento funciona sem ele. */
export function whatsappCloudConfig(env = process.env) {
  const token = env.WHATSAPP_CLOUD_TOKEN?.trim(), phoneNumberId = env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  if (!token && !phoneNumberId) return null;
  if (!token || !phoneNumberId) return { error: 'falta ' + (token ? 'WHATSAPP_PHONE_NUMBER_ID' : 'WHATSAPP_CLOUD_TOKEN') };
  if (!/^\d{5,30}$/.test(phoneNumberId)) return { error: 'WHATSAPP_PHONE_NUMBER_ID deve ter só números (ID do número, não o telefone)' };
  const version = env.WHATSAPP_GRAPH_VERSION?.trim() || VERSAO_PADRAO;
  if (!/^v\d{1,3}\.\d$/.test(version)) return { error: 'WHATSAPP_GRAPH_VERSION inválida (ex.: v27.0)' };
  const waba = env.WHATSAPP_BUSINESS_ACCOUNT_ID?.trim();
  const businessAccountId = waba && /^\d{5,30}$/.test(waba) ? waba : null;
  return { token, phoneNumberId, version, businessAccountId, ...(waba && !businessAccountId ? { wabaInvalido: true } : {}) };
}

/** Celular brasileiro → +55DDDNÚMERO. null se não parecer um celular válido. */
export function telefoneWhatsapp(tel) {
  let d = String(tel ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  return '+55' + d;
}

export function createWhatsAppCloudClient({ token, phoneNumberId, version = VERSAO_PADRAO, businessAccountId = null, wabaInvalido = false, fetchImpl = fetch }) {
  const raiz = `https://graph.facebook.com/${version}/`;
  const url = raiz + phoneNumberId + '/messages';
  const autorizacao = { Authorization: 'Bearer ' + token };
  /** GET na Graph API. Nunca lança: { body } ou { error, meta }. */
  async function ler(caminho, params = {}) {
    const u = new URL(raiz + caminho);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
    let res;
    try { res = await fetchImpl(u.toString(), { headers: autorizacao, signal: AbortSignal.timeout(8000) }); }
    catch { return { error: 'sem_resposta', meta: null }; }
    const body = await res.json().catch(() => null);
    if (res.ok && !body?.error) return { body };
    const meta = lerErroMeta(res.status, body, [token]);
    return { error: codigoDoErro(meta), meta };
  }
  return {
    /** Configuração em uso (sem o token), para o superadmin comparar com o que funciona fora da loja. */
    configuracao: { versao: version, waba: businessAccountId, waba_invalido: wabaInvalido, numero_id: phoneNumberId },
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
      const meta = lerErroMeta(res.status, body, [token]);
      throw new WhatsAppError(codigoDoErro(meta), res.status >= 500, meta);
    },
    /** Lista os modelos aprovados da conta (WhatsApp Business Account). Requer businessAccountId.
     * Confirmado na documentação da Meta: GET /{WABA}/message_templates?fields=name,status,language,category,components.
     * Devolve só os APPROVED; nunca lança por erro de rede (devolve { error, meta }). */
    async listTemplates({ limit = 200 } = {}) {
      if (!businessAccountId) return { error: wabaInvalido ? 'waba_invalido' : 'sem_waba', meta: null };
      const r = await ler(businessAccountId + '/message_templates', { fields: 'name,status,language,category,components', limit: String(Math.min(Math.max(limit, 1), 250)) });
      if (r.error) return r;
      const data = Array.isArray(r.body?.data) ? r.body.data : [];
      return { templates: data.filter((t) => t?.status === 'APPROVED') };
    },
    /** Só leitura: separa "ID errado" de "token sem acesso". Uma linha por consulta, sem segredos. */
    async diagnosticar() {
      const linha = async (consulta, caminho, params) => {
        const r = await ler(caminho, params);
        return r.error ? { consulta, ok: false, erro: r.error, ...(r.meta ?? {}) } : { consulta, ok: true, http: 200 };
      };
      return Promise.all([
        linha('numero', phoneNumberId, { fields: 'id' }),
        ...(businessAccountId ? [
          linha('waba', businessAccountId, { fields: 'id' }),
          linha('modelos', businessAccountId + '/message_templates', { fields: 'name,status,language,category,components', limit: '200' }),
        ] : []),
      ]);
    },
    /** Envia o vídeo para a Meta e devolve o ID oficial da mídia (vale 30 dias). Lança WhatsAppError. */
    async enviarVideo(bytes, { mime = 'video/mp4', nome = 'video.mp4' } = {}) {
      const corpo = new FormData();
      corpo.set('messaging_product', 'whatsapp');
      corpo.set('type', mime);
      corpo.set('file', new Blob([bytes], { type: mime }), nome);
      let res;
      try { res = await fetchImpl(raiz + phoneNumberId + '/media', { method: 'POST', headers: autorizacao, body: corpo, signal: AbortSignal.timeout(16000) }); }
      catch { throw new WhatsAppError('sem_resposta', true); }
      const body = await res.json().catch(() => null);
      if (res.ok && /^\d{5,30}$/.test(String(body?.id ?? ''))) return String(body.id);
      const meta = lerErroMeta(res.status, body, [token]);
      throw new WhatsAppError(codigoDoErro(meta), res.status >= 500, meta);
    },
    /** Confere um ID oficial de mídia neste número: { mime, tamanho, url } ou { error, meta }. A url vale 5 minutos e não sai do servidor. */
    async verMidia(id) {
      const r = await ler(id, { phone_number_id: phoneNumberId });
      if (r.error) return r;
      return { mime: String(r.body?.mime_type ?? '').split(';')[0].trim(), tamanho: Number(r.body?.file_size) || null, url: String(r.body?.url ?? '') };
    },
    /** Resposta com os bytes da mídia, ou null. */
    async baixarMidia(endereco) {
      let u;
      try { u = new URL(endereco); } catch { return null; }
      if (u.protocol !== 'https:' || !HOST_MIDIA.test(u.hostname)) return null;
      try {
        const res = await fetchImpl(u.toString(), { headers: autorizacao, signal: AbortSignal.timeout(20000) });
        return res.ok ? res : null;
      } catch { return null; }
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
