/**
 * Meta / WhatsApp Cloud API FALSA para os testes e o ambiente local: nenhuma chamada sai do computador.
 * Responde como graph.facebook.com em dois caminhos:
 *   - GET  /{versão}/{WABA}/message_templates   → lista de modelos aprovados (configurável em estado.modelos)
 *   - POST /{versão}/{número}/media e GET /{versão}/{mídia} → ID oficial de vídeo e o arquivo (só em memória)
 *   - POST /{versão}/{número}/messages          → aceita o envio e devolve um wamid; guarda a mensagem
 *
 * estado.proximo = 400 | 401 | 403 | 429 | 500 | 'queda' | { code }  → o próximo envio falha assim.
 * No ambiente local, destinatário cujo número termina em "0000" recebe 400 (sem WhatsApp) e "9999" fica sem resposta.
 */
const MODELOS_PADRAO = [
  {
    name: 'recuperacao_catalogo', status: 'APPROVED', language: 'pt_BR', category: 'MARKETING',
    components: [
      { type: 'HEADER', format: 'TEXT', text: 'SportsChuteiras ⚽' },
      { type: 'BODY', text: 'Oi, {{1}}! Separamos chuteiras de campo, society, futsal e trava mista para você. {{2}}' },
      { type: 'FOOTER', text: 'O futebol começa nos seus pés.' },
      { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Ver o catálogo', url: 'https://www.sportschuteiras.com/{{1}}' }, { type: 'QUICK_REPLY', text: 'Parar' }] },
    ],
  },
  {
    name: 'volta_cliente_simples', status: 'APPROVED', language: 'pt_BR', category: 'MARKETING',
    components: [{ type: 'BODY', text: 'Oi, {{1}}! Que tal escolher sua próxima chuteira hoje?' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Abrir loja', url: 'https://www.sportschuteiras.com/catalogo' }] }],
  },
  {
    name: 'recuperacao_video', status: 'APPROVED', language: 'pt_BR', category: 'MARKETING',
    components: [{ type: 'HEADER', format: 'VIDEO', example: { header_handle: ['https://scontent.whatsapp.net/exemplo'] } },
      { type: 'BODY', text: 'Oi, {{1}}! Veja os lançamentos no vídeo.' }, { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Abrir loja', url: 'https://www.sportschuteiras.com/catalogo' }] }],
  },
  { name: 'recuperacao_imagem', status: 'APPROVED', language: 'pt_BR', category: 'MARKETING', components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Oi!' }] },
  { name: 'modelo_reprovado', status: 'PENDING', language: 'pt_BR', category: 'MARKETING', components: [{ type: 'BODY', text: 'Não deve aparecer.' }] },
];

export function createWhatsappFalso({ modelos = MODELOS_PADRAO } = {}) {
  const estado = { mensagens: [], chamadas: [], proximo: null, modelos, midias: new Map(), erroLeitura: null };
  const json = (status, corpo) => ({ ok: status < 300, status, json: async () => corpo });
  async function fetchImpl(url, opcoes = {}) {
    const u = new URL(url);
    estado.chamadas.push(u.host + u.pathname);
    if (u.host === 'lookaside.fbsbx.com') {
      const m = estado.midias.get(u.searchParams.get('mid'));
      return m ? new Response(m.bytes, { status: 200, headers: { 'Content-Type': m.mime } }) : json(404, {});
    }
    if (u.host !== 'graph.facebook.com') throw new Error('WhatsApp falso: chamada inesperada para ' + u.host);
    // estado.erroLeitura = { caminho: /regex/, status, error }: a consulta que bater responde este erro.
    if (!opcoes.method && estado.erroLeitura?.caminho.test(u.pathname)) return json(estado.erroLeitura.status, { error: estado.erroLeitura.error });
    if (u.pathname.endsWith('/media')) {
      const f = opcoes.body.get('file');
      if (opcoes.body.get('messaging_product') !== 'whatsapp' || !f) return json(400, { error: { code: 100, message: 'Invalid parameter' } });
      const id = String(900000000000001 + estado.midias.size);
      estado.midias.set(id, { bytes: Buffer.from(await f.arrayBuffer()), mime: f.type });
      return json(200, { id });
    }
    if (!opcoes.method && /^\/v[\d.]+\/\d+$/.test(u.pathname)) {
      const id = u.pathname.split('/').pop(), m = estado.midias.get(id);
      if (m) return json(200, { id, messaging_product: 'whatsapp', mime_type: m.mime, file_size: m.bytes.length, url: 'https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=' + id });
      if (u.searchParams.has('phone_number_id')) return json(400, { error: { code: 100, error_subcode: 33, message: 'Unsupported get request.' } });
      return json(200, { id });
    }
    if (u.pathname.endsWith('/message_templates')) {
      if (opcoes.headers?.Authorization?.startsWith('Bearer ') !== true) return json(401, { error: { code: 190, message: 'token' } });
      return json(200, { data: estado.modelos });
    }
    if (u.pathname.endsWith('/messages')) {
      if (opcoes.headers?.Authorization?.startsWith('Bearer ') !== true) return json(401, { error: { code: 190, message: 'token' } });
      const corpo = JSON.parse(opcoes.body);
      const to = String(corpo.to || '');
      const falha = estado.proximo ?? (to.endsWith('0000') ? 400 : to.endsWith('9999') ? 'queda' : null);
      estado.proximo = null;
      if (falha === 'queda') throw new TypeError('fetch failed');
      if (typeof falha === 'object' && falha) return json(400, { error: { code: falha.code, message: 'erro' } });
      if (falha) return json(falha, { error: { code: falha === 400 ? 131026 : falha === 429 ? 131049 : falha, message: 'erro' } });
      const id = 'wamid.TEST' + String(estado.mensagens.length + 1).padStart(8, '0');
      estado.mensagens.push({ id, to, template: corpo.template });
      return json(200, { messaging_product: 'whatsapp', contacts: [{ wa_id: to.replace(/\D/g, '') }], messages: [{ id }] });
    }
    throw new Error('WhatsApp falso: caminho inesperado ' + u.pathname);
  }
  return { estado, fetchImpl };
}
