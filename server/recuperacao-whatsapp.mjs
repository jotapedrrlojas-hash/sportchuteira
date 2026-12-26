/**
 * Marketing → Leads → "Recuperação por WhatsApp" (migração 070).
 *
 *   POST /api/painel/recuperacao-whatsapp { acao, ... }  → painel (token da sessão + perfil ativo em sports.admins)
 *     estado | historico                     contatos com motivos de exclusão, modelos aprovados, config, limite e campanhas
 *     previa { modelo, variaveis, ... }       corpo/cabeçalho/botão resolvidos como vão na mensagem (valida as variáveis)
 *     teste { modelo, variaveis, telefone }   uma mensagem só para o número informado por quem está logado
 *     situacao_teste | aprovar_teste          o conteúdo atual já tem teste aprovado? / "recebi e conferi" (migração 076)
 *     midia_enviar | midia_registrar | midia_ver   vídeo do cabeçalho: envia à Meta, confere um ID oficial, mostra na prévia
 *     diagnostico                             consultas só de leitura na Meta, sem segredos (só o superadmin)
 *     criar { modelo, variaveis, telefones }  congela a campanha e enfileira os elegíveis (fila persistente, não envia)
 *     enviar { campanha }                     processa um lote da fila (até LOTE); o banco confere o limite e o opt-out
 *     agendar { campanha, quando }            marca a campanha para disparar depois (cron)
 *     pausar | retomar | cancelar { campanha} pausa, retoma ou cancela os envios ainda não feitos
 *     descadastrar { telefone }               opt-out manual (pedido por outro canal)
 *     config { preco_centavos, limite_dia }   preço por mensagem (estimativa) e limite diário (só gerência)
 *   GET  /webhooks/whatsapp                   verificação do webhook (hub.challenge)
 *   POST /webhooks/whatsapp                   status (aceito/entregue/lido/falhou) e respostas — assinatura X-Hub-Signature-256
 *
 * O envio para clientes só funciona com WHATSAPP_MARKETING_ENVIO=ligado na Vercel. Sem ela, só o teste.
 * E uma campanha só é criada se o MESMO conteúdo (modelo, variáveis, vídeo e botão) tiver um teste aprovado há até 7 dias.
 * Os segredos (token da Meta, app secret) ficam só no servidor da loja; o painel nunca os lê.
 */
import express from 'express';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { rateLimit } from 'express-rate-limit';
import { limitar } from './limite-banco.mjs';
import { telefoneWhatsapp, WhatsAppError, VIDEO_MAX, VIDEO_MIMES } from './whatsapp-cloud.mjs';

export const PERFIS_WHATSAPP = ['superadmin', 'store_admin', 'gerente', 'marketing'];
const PERFIL_DIAGNOSTICO = 'superadmin';
const PERFIS_CONFIG = ['superadmin', 'store_admin', 'gerente'];
export const LOTE = 10;
const PRAZO_LOTE_MS = 12_000; // a função da Vercel tem 30 s: depois disto não começa outro envio no mesmo pedido
const PAUSA_MS = 1100;        // ritmo abaixo dos limites de pacing da Meta
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CACHE_MODELOS_MS = 60_000;
const CACHE_ERRO_MS = 5_000; // depois de corrigir a configuração, a tela não fica presa no erro antigo
const MEDIA_ID = /^\d{5,30}$/;
const VIDEO_ENVIADO = /^clientes\/[A-Za-z0-9][A-Za-z0-9_.-]{0,120}\.mp4$/; // pasta do Storage em que o painel já pode enviar vídeo
const FALTA_076 = 'Rode a migração 076_whatsapp_video_teste.sql no SQL Editor do Supabase para liberar vídeos e campanhas.';

// Palavras que, sozinhas ou no começo da resposta, são pedido de saída (opt-out).
const SAIR = /^(sair|parar|pare|cancelar|descadastrar|remover|remove|stop|unsubscribe|nao quero|não quero|pare de enviar)\b/i;

const MENSAGENS = {
  sem_resposta: 'A Meta não respondeu a tempo: a mensagem pode ter saído. Confira no gerenciador do WhatsApp.',
  sem_waba: 'Cadastre WHATSAPP_BUSINESS_ACCOUNT_ID na Vercel para listar os modelos aprovados.',
  waba_invalido: 'WHATSAPP_BUSINESS_ACCOUNT_ID na Vercel deve ter só os números do ID da conta WhatsApp Business.',
  meta_100: 'A Meta recusou um parâmetro ou o ID usado (100).',
  meta_131053: 'A Meta não conseguiu usar o vídeo. Envie em MP4 (H.264 com áudio AAC), até 16 MB.',
  meta_132012: 'O conteúdo não está no formato que o modelo pede.',
  meta_132001: 'O modelo não existe nesse idioma ou ainda não foi aprovado.',
  meta_132000: 'As variáveis preenchidas não batem com as do modelo.',
  meta_131026: 'O número do cliente não tem WhatsApp ou não pode receber.',
  meta_190: 'Token da Meta inválido ou expirado.',
  meta_131047: 'Fora da janela de 24 h (modelo de marketing exige aprovação).',
  meta_131049: 'A Meta limitou envios de marketing para este número agora (tente mais tarde).',
  meta_368: 'A conta foi restringida temporariamente pela Meta.',
  limite_dia: 'Limite diário de mensagens atingido.',
  descadastrado: 'O número pediu para sair.',
  erro_envio: 'A Meta recusou este envio.',
  cancelado_painel: 'Cancelado no painel.',
};
export const mensagemErro = (codigo) => MENSAGENS[codigo] ?? (/^meta_/.test(codigo ?? '') ? 'A Meta recusou este envio (' + codigo + ').' : 'A Meta recusou este envio.');

/** Primeiro nome, só letras. O campo é livre: não deixa entrar link nem texto de terceiros na mensagem. */
export const primeiroNome = (nome) => /^\p{L}[\p{L}'’-]{1,29}$/u.exec(String(nome ?? '').trim().split(/\s+/)[0] ?? '')?.[0] ?? '';
/** Troca {nome}; sem nome, tira também a vírgula ao lado. */
export function personalizar(texto, nome) {
  const n = primeiroNome(nome);
  if (n) return String(texto).replaceAll('{nome}', () => n);
  return String(texto).replace(/(^|\n)\{nome\},?[ \t]*(\S?)/g, (_, ini, c) => ini + c.toLocaleUpperCase('pt-BR')).replace(/,?[ \t]*\{nome\}/g, '');
}
/** Valor de variável de modelo: a Meta recusa quebra de linha, tabulação e 4+ espaços seguidos. */
export const limparVariavel = (v, nome) => personalizar(v, nome).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/ {4,}/g, '   ').trim().slice(0, 1024);

/** A Meta recusa variável vazia: só "{nome}", para quem não tem nome, vira "cliente" (como na confirmação de pagamento). */
const variavel = (v, nome) => limparVariavel(v, nome) || 'cliente';

/** Nº de variáveis ({{1}}..{{n}}) no texto de um componente. */
export const contarVariaveis = (texto) => { let max = 0; for (const m of String(texto ?? '').matchAll(/\{\{(\d{1,2})\}\}/g)) max = Math.max(max, Number(m[1])); return max; };

/** Extrai do modelo aprovado o que o painel precisa: corpo, cabeçalho de texto, rodapé, botões e quantas variáveis há. */
export function lerModelo(t) {
  const comps = Array.isArray(t?.components) ? t.components : [];
  const body = comps.find((c) => c.type === 'BODY');
  const header = comps.find((c) => c.type === 'HEADER');
  const footer = comps.find((c) => c.type === 'FOOTER');
  const buttons = comps.find((c) => c.type === 'BUTTONS')?.buttons ?? [];
  const botaoUrlDinamico = buttons.findIndex((b) => b.type === 'URL' && /\{\{1\}\}/.test(b.url ?? ''));
  return {
    name: t.name, language: t.language, category: t.category,
    corpo: body?.text ?? '', vars: contarVariaveis(body?.text),
    cabecalho: header?.format === 'TEXT' ? (header.text ?? '') : null, cabecalho_vars: header?.format === 'TEXT' ? contarVariaveis(header.text) : 0,
    cabecalho_midia: header && header.format !== 'TEXT' ? header.format : null, // VIDEO é aceito; os demais, não
    rodape: footer?.text ?? null,
    botoes: buttons.map((b) => ({ tipo: b.type, texto: b.text ?? '', url: b.url ?? null })),
    botao_url_dinamico: botaoUrlDinamico, // índice do botão URL com {{1}} na URL, ou -1
  };
}

/** Impressão do conteúdo que o cliente vai receber, incluindo o texto aprovado na Meta: mudou algo, o teste não vale mais. */
export const conteudoHash = ({ modelo, idioma, variaveis, cabecalho, botao }) => createHash('sha256').update(JSON.stringify([
  modelo.name, idioma, modelo.corpo, modelo.cabecalho, modelo.cabecalho_midia, modelo.rodape, modelo.botoes,
  variaveis, typeof cabecalho === 'string' ? cabecalho : cabecalho?.id ?? null, botao?.valor ?? null])).digest('hex');

/** MP4 com vídeo H.264? O iPhone grava em HEVC por padrão, que a Meta não aceita. Devolve o motivo da recusa ou null. */
export function recusaVideo(bytes) {
  if (bytes.length > VIDEO_MAX) return 'O vídeo passa de 16 MB, o limite da Meta. Reduza e envie de novo.';
  if (bytes.length < 12 || bytes.subarray(4, 8).toString('latin1') !== 'ftyp') return 'O arquivo não é um MP4 válido.';
  if (!bytes.includes('avc1') && !bytes.includes('avc3')) return 'O vídeo precisa estar em H.264 (no iPhone: Ajustes › Câmera › Formatos › Mais compatível).';
  return null;
}

const codigoBanco = (error) => (/^[A-Z0-9_]{1,40}$/.test(error?.code ?? '') ? error.code : 'SEM_CODIGO');

/**
 * Router do painel + processamento da fila. `client` é o cliente da WhatsApp Cloud (ou null quando não configurado).
 * liberado: envio para clientes ligado (WHATSAPP_MARKETING_ENVIO=ligado).
 */
export function createRecuperacaoWhatsapp({ db, auth, client = null, faltam = [], liberado = false, cronSecret = '',
  allowedOrigins = [], mediaBase = '', buscarImpl = fetch, pausaMs = PAUSA_MS, log = console.error }) {
  const router = express.Router();
  const base = '/api/painel/recuperacao-whatsapp';
  const origins = new Set(allowedOrigins.filter(Boolean));
  const responde = (res, status, mensagem, extra = {}) => res.status(status).json({ ok: status < 300, mensagem, ...extra });
  const auditar = (quem, acao, alvo) => db.query('INSERT INTO sports.admin_audit (actor_id, action, entity_id) VALUES ($1, $2, $3)',
    [quem, 'recuperacao_whatsapp.' + acao, alvo]).catch((e) => log('recuperacao_whatsapp.auditoria', codigoBanco(e)));

  // Migração 076: conferida até existir (depois disso, não consulta mais).
  let tem076 = false;
  const pronta076 = async () => (tem076 ||= (await db.query(`SELECT to_regclass('sports.whatsapp_midias') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'sports' AND table_name = 'whatsapp_envios' AND column_name = 'aprovado_em') AS ok`)).rows[0].ok);

  // Cache curto dos modelos aprovados (evita bater na Meta a cada tela/prévia).
  let modelosCache = null, modelosEm = 0;
  async function modelos() {
    if (!client) return { modelos: [], erro: 'sem_cliente' };
    if (modelosCache && Date.now() - modelosEm < (modelosCache.erro ? CACHE_ERRO_MS : CACHE_MODELOS_MS)) return modelosCache;
    const r = await client.listTemplates().catch(() => ({ error: 'sem_resposta' }));
    modelosCache = r.error ? { modelos: [], erro: r.error, meta: r.meta ?? null } : { modelos: r.templates.map(lerModelo) };
    modelosEm = Date.now();
    return modelosCache;
  }
  const acharModelo = async (nome, idioma) => (await modelos()).modelos.find((m) => m.name === nome && (!idioma || m.language === idioma)) ?? null;

  const cfg = async () => (await db.query('SELECT preco_centavos, limite_dia FROM sports.whatsapp_marketing_config WHERE singleton')).rows[0] ?? { preco_centavos: 0, limite_dia: 500 };

  /** Valida o que o painel enviou contra o modelo aprovado. Retorna { modelo, idioma, variaveis, cabecalho, botao } ou { erro }. */
  async function lerCampanha(body = {}) {
    const nome = String(body.modelo ?? '');
    const idioma = /^[a-z]{2,3}(_[A-Z]{2})?$/.test(String(body.idioma ?? '')) ? body.idioma : 'pt_BR';
    const m = await acharModelo(nome, idioma);
    if (!m) return { erro: 'Escolha um modelo aprovado.' };
    const variaveis = Array.isArray(body.variaveis) ? body.variaveis.map((v) => String(v ?? '')) : [];
    if (variaveis.length !== m.vars) return { erro: `Preencha as ${m.vars} variável(is) do corpo do modelo.` };
    for (const v of variaveis) { if (!v.trim() || v.length > 1024) return { erro: 'Cada variável precisa ter de 1 a 1024 caracteres.' }; }
    const cabecalho = m.cabecalho_vars ? String(body.cabecalho ?? '') : null;
    if (m.cabecalho_vars && (!cabecalho.trim() || cabecalho.length > 60)) return { erro: 'Preencha a variável do cabeçalho (até 60 caracteres).' };
    let video = null;
    if (m.cabecalho_midia === 'VIDEO') {
      if (!(await pronta076())) return { erro: FALTA_076 };
      const id = String(body.video ?? '');
      const { rows: [v] } = MEDIA_ID.test(id) ? await db.query('SELECT media_id, expira_em < now() AS vencida FROM sports.whatsapp_midias WHERE media_id = $1', [id]) : { rows: [] };
      if (!v) return { erro: 'Escolha o vídeo do cabeçalho.' };
      if (v.vencida) return { erro: 'Este vídeo venceu na Meta (30 dias). Envie de novo.' };
      video = { tipo: 'video', id };
    } else if (m.cabecalho_midia) return { erro: `Este modelo tem cabeçalho de ${m.cabecalho_midia.toLowerCase()}, ainda não suportado aqui. Use um modelo com vídeo, com cabeçalho de texto ou sem cabeçalho.` };
    let botao = null;
    if (m.botao_url_dinamico >= 0) {
      const valor = String(body.botao ?? '').trim();
      if (!valor || valor.length > 2000) return { erro: 'Preencha o trecho da URL do botão.' };
      botao = { tipo: 'url', index: m.botao_url_dinamico, valor };
    }
    return { modelo: m, idioma, variaveis, cabecalho: video ?? cabecalho, botao };
  }

  /** Monta os componentes da Meta para um destinatário (personaliza {nome}). */
  function componentes({ modelo, variaveis, cabecalho, botao }, nome) {
    const comps = [];
    if (cabecalho?.tipo === 'video') comps.push({ type: 'header', parameters: [{ type: 'video', video: { id: cabecalho.id } }] });
    else if (cabecalho) comps.push({ type: 'header', parameters: [{ type: 'text', text: variavel(cabecalho, nome) }] });
    if (variaveis.length) comps.push({ type: 'body', parameters: variaveis.map((v) => ({ type: 'text', text: variavel(v, nome) })) });
    if (botao) comps.push({ type: 'button', sub_type: 'url', index: String(botao.index), parameters: [{ type: 'text', text: limparVariavel(botao.valor, nome) }] });
    return comps;
  }

  /** Envia UM registro já reservado (situacao 'enviando'). Nunca lança: grava 'aceito' (a Meta recebeu) ou 'falhou'. */
  async function enviarUm(id, telefone, nome, campanha) {
    try {
      const r = await client.sendTemplate({ to: '+' + telefone, name: campanha.modelo.name, language: campanha.idioma, components: componentes(campanha, nome) });
      await db.query("UPDATE sports.whatsapp_envios SET situacao = 'aceito', aceito_em = now(), provider_message_id = $2, atualizado_em = now() WHERE id = $1", [id, r.messageId]);
      return 'aceito';
    } catch (e) {
      const reason = /^[a-z0-9_]{1,40}$/.test(e?.code ?? '') ? e.code : 'erro_envio';
      await db.query("UPDATE sports.whatsapp_envios SET situacao = 'falhou', codigo = $2, atualizado_em = now() WHERE id = $1", [id, reason]);
      log('recuperacao_whatsapp.envio', reason);
      if (e?.meta) campanha.erroMeta = e.meta; // só o superadmin vê, na resposta do teste
      return 'falhou';
    }
  }

  /** Processa a fila de uma campanha por um tempo. Devolve o que saiu e se parou (limite/pausa/tempo). */
  async function processar(campanhaId, { prazoMs = PRAZO_LOTE_MS } = {}) {
    const inicio = Date.now();
    const { rows: [c] } = await db.query('SELECT * FROM sports.whatsapp_campanhas WHERE id = $1', [campanhaId]);
    if (!c) return { erro: 'nao_encontrado' };
    if (c.situacao === 'pausada') return { parou: 'pausada', conta: {} };
    if (c.situacao === 'cancelada' || c.situacao === 'concluida') return { parou: c.situacao, conta: {} };
    const m = await acharModelo(c.modelo, c.idioma);
    if (!m) return { erro: 'modelo_sumiu' };
    const campanha = { modelo: m, idioma: c.idioma, variaveis: c.variaveis, cabecalho: c.cabecalho, botao: c.botao };
    // Vídeo apagado ou vencido na Meta: para antes de queimar a fila (ninguém é marcado como falha).
    if (c.cabecalho?.tipo === 'video') {
      const v = client ? await client.verMidia(c.cabecalho.id) : { error: 'sem_cliente' };
      if (v.error) {
        await db.query("UPDATE sports.whatsapp_campanhas SET situacao = 'pausada', atualizado_em = now() WHERE id = $1 AND situacao IN ('rascunho', 'agendada', 'enviando')", [campanhaId]);
        log('recuperacao_whatsapp.video', v.error);
        return { parou: 'video_indisponivel', conta: {} };
      }
    }
    const { limite_dia } = await cfg();
    await db.query("UPDATE sports.whatsapp_campanhas SET situacao = 'enviando', atualizado_em = now() WHERE id = $1 AND situacao IN ('rascunho', 'agendada', 'enviando')", [campanhaId]);
    const conta = { aceito: 0, falhou: 0 };
    let parou = null;
    while (!parou && Date.now() - inicio < prazoMs) {
      const { rows } = await db.query('SELECT * FROM sports.whatsapp_proximos($1, $2, $3)', [campanhaId, LOTE, limite_dia]);
      if (!rows.length) {
        const { rows: [p] } = await db.query("SELECT count(*)::int AS pend FROM sports.whatsapp_envios WHERE campanha_id = $1 AND situacao = 'pendente'", [campanhaId]);
        parou = p.pend > 0 ? 'limite_dia' : 'fim';
        break;
      }
      for (const r of rows) {
        conta[await enviarUm(r.id, r.telefone, r.nome, campanha)] += 1;
        if (pausaMs) await new Promise((ok) => setTimeout(ok, pausaMs));
      }
      // Alguém pausou no meio?
      const { rows: [s] } = await db.query('SELECT situacao FROM sports.whatsapp_campanhas WHERE id = $1', [campanhaId]);
      if (s.situacao === 'pausada') parou = 'pausada';
      if (s.situacao === 'cancelada') parou = 'cancelada';
    }
    if (parou === 'fim') await db.query("UPDATE sports.whatsapp_campanhas SET situacao = 'concluida', atualizado_em = now() WHERE id = $1 AND situacao = 'enviando'", [campanhaId]);
    return { parou: parou ?? 'tempo', conta };
  }

  // ------------------------------------------------------------------ painel
  router.use(base, (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex', Vary: 'Origin' });
    const origin = req.get('origin');
    if (origin) {
      if (!origins.has(origin)) return responde(res, 403, 'Origem não autorizada.');
      res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Max-Age': '600' });
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    if (req.method !== 'POST') return responde(res, 405, 'Método não aceito.');
    next();
  });
  router.use(base, rateLimit({ windowMs: 60_000, limit: 90, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_q, res) => responde(res, 429, 'Muitas requisições. Aguarde um minuto.') }));
  router.use(base, express.json({ limit: '64kb' }));
  router.use(base, async (req, res, next) => {
    try {
      const token = /^Bearer ([\w.-]{8,4000})$/.exec(req.get('authorization') ?? '')?.[1];
      if (!token) return responde(res, 401, 'Entre no painel novamente.');
      const { data, error } = await auth.getUser(token);
      if (error || !UUID.test(data?.user?.id ?? '')) return responde(res, 401, 'Sessão expirada. Entre no painel novamente.');
      const { rows: [a] } = await db.query('SELECT role::text AS role FROM sports.admins WHERE subject_id = $1 AND active', [data.user.id]);
      if (!PERFIS_WHATSAPP.includes(a?.role)) return responde(res, 403, 'Seu perfil não pode usar a recuperação por WhatsApp.');
      req.admin = { id: data.user.id, role: a.role, email: String(data.user.email ?? '').toLowerCase() };
      const { rows: [mg] } = await db.query("SELECT to_regclass('sports.whatsapp_envios') IS NOT NULL AS ok");
      if (!mg.ok) return responde(res, 409, 'Rode a migração 070_recuperacao_whatsapp.sql no SQL Editor do Supabase para liberar esta tela.');
      next();
    } catch (e) { next(e); }
  });

  const listarMidias = async () => (await db.query(`SELECT media_id AS id, nome, tamanho, origem, expira_em, criado_em FROM sports.whatsapp_midias
    WHERE expira_em IS NULL OR expira_em > now() ORDER BY criado_em DESC LIMIT 30`)).rows;
  const guardarMidia = async (id, { nome, mime, tamanho, origem }, quem) => {
    const { rows: [v] } = await db.query(`INSERT INTO sports.whatsapp_midias (media_id, nome, mime, tamanho, origem, expira_em, criado_por)
      VALUES ($1, $2, $3, $4, $5::text, CASE WHEN $5::text = 'upload' THEN now() + interval '30 days' END, $6)
      ON CONFLICT (media_id) DO UPDATE SET nome = excluded.nome RETURNING media_id AS id, nome, tamanho, origem, expira_em, criado_em`, [id, nome, mime, tamanho, origem, quem]);
    return v;
  };
  const nomeVideo = (v) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]+/g, ' ').trim().slice(0, 120) || 'Vídeo';
  const ehDono = (req) => req.admin.role === PERFIL_DIAGNOSTICO;
  /** Teste mais recente deste conteúdo (7 dias) que não falhou. Aprovado vem antes. */
  const testeDe = async (c) => (await db.query(`SELECT id, situacao, aprovado_em FROM sports.whatsapp_envios
    WHERE tipo = 'teste' AND conteudo_hash = $1 AND situacao IN ('aceito', 'entregue', 'lido', 'respondido') AND criado_em > now() - interval '7 days'
    ORDER BY aprovado_em IS NULL, criado_em DESC LIMIT 1`, [conteudoHash(c)])).rows[0] ?? null;

  const acoes = {
    async diagnostico(req, res) {
      if (!ehDono(req)) return responde(res, 403, 'Só o dono da loja vê o diagnóstico da Meta.');
      if (!client) return responde(res, 409, 'O WhatsApp não está configurado neste deploy.' + (faltam.length ? ' Falta: ' + faltam.join(', ') + '.' : ''));
      modelosCache = null;
      const consultas = await client.diagnosticar();
      await auditar(req.admin.id, 'diagnostico', consultas.every((x) => x.ok) ? 'ok' : 'com_erro');
      responde(res, 200, '', { meta: client.configuracao, consultas });
    },
    async midia_enviar(req, res) {
      if (!client) return responde(res, 409, 'O WhatsApp não está configurado neste deploy.');
      if (!(await pronta076())) return responde(res, 409, FALTA_076);
      const arquivo = String(req.body.arquivo ?? '');
      if (!mediaBase || !VIDEO_ENVIADO.test(arquivo)) return responde(res, 400, 'Vídeo inválido.');
      let bytes;
      try {
        const r = await buscarImpl(new URL(arquivo, mediaBase).toString(), { redirect: 'error', signal: AbortSignal.timeout(9000) });
        if (!r.ok) throw Error('http');
        if (Number(r.headers.get('content-length')) > VIDEO_MAX) return responde(res, 400, 'O vídeo passa de 16 MB, o limite da Meta. Reduza e envie de novo.');
        bytes = Buffer.from(await r.arrayBuffer());
      } catch { return responde(res, 502, 'Não consegui ler o vídeo enviado. Tente de novo.'); }
      const recusa = recusaVideo(bytes);
      if (recusa) return responde(res, 400, recusa);
      try {
        const id = await client.enviarVideo(bytes);
        const video = await guardarMidia(id, { nome: nomeVideo(req.body.nome), mime: 'video/mp4', tamanho: bytes.length, origem: 'upload' }, req.admin.id);
        await auditar(req.admin.id, 'video', id);
        responde(res, 201, 'Vídeo enviado para a Meta.', { video });
      } catch (e) {
        if (!(e instanceof WhatsAppError)) throw e;
        log('recuperacao_whatsapp.video', e.code);
        responde(res, 502, e.code === 'sem_resposta' ? 'A Meta não respondeu a tempo. Tente enviar o vídeo de novo.' : mensagemErro(e.code), ehDono(req) && e.meta ? { diagnostico: e.meta } : {});
      }
    },
    async midia_registrar(req, res) {
      if (!client) return responde(res, 409, 'O WhatsApp não está configurado neste deploy.');
      if (!(await pronta076())) return responde(res, 409, FALTA_076);
      const id = String(req.body.id ?? '').trim();
      if (!MEDIA_ID.test(id)) return responde(res, 400, 'O ID de mídia da Meta tem só números.');
      const v = await client.verMidia(id);
      if (v.error) return responde(res, 502, 'A Meta não encontrou esse ID neste número (ou ele venceu).', ehDono(req) && v.meta ? { diagnostico: v.meta } : {});
      if (!VIDEO_MIMES.includes(v.mime) || v.tamanho > VIDEO_MAX) return responde(res, 400, 'Esse ID não é de um vídeo MP4 ou 3GP de até 16 MB.');
      const video = await guardarMidia(id, { nome: nomeVideo(req.body.nome || 'ID ' + id), mime: v.mime, tamanho: v.tamanho, origem: 'id' }, req.admin.id);
      await auditar(req.admin.id, 'video', id);
      responde(res, 201, 'Vídeo conferido na Meta.', { video });
    },
    /** Bytes do vídeo para a prévia, em fluxo. O endereço temporário e o token da Meta não saem do servidor. */
    async midia_ver(req, res) {
      const id = String(req.body.id ?? '');
      if (!client || !(await pronta076()) || !MEDIA_ID.test(id)) return responde(res, 400, 'Vídeo inválido.');
      const { rowCount } = await db.query('SELECT 1 FROM sports.whatsapp_midias WHERE media_id = $1', [id]);
      if (!rowCount) return responde(res, 404, 'Vídeo não encontrado.');
      const v = await client.verMidia(id);
      const r = v.error || !VIDEO_MIMES.includes(v.mime) ? null : await client.baixarMidia(v.url);
      if (!r?.body) return responde(res, 502, 'Não consegui abrir o vídeo na Meta. Ele pode ter vencido.');
      res.status(200).type(v.mime);
      await pipeline(Readable.fromWeb(r.body), res).catch(() => res.destroy());
    },
    async situacao_teste(req, res) {
      const c = await lerCampanha(req.body);
      if (c.erro) return responde(res, 200, c.erro, { completo: false, teste: null });
      if (!(await pronta076())) return responde(res, 200, FALTA_076, { completo: true, teste: null });
      const t = await testeDe(c);
      responde(res, 200, '', { completo: true, teste: t && { id: t.id, situacao: t.situacao, aprovado: Boolean(t.aprovado_em) } });
    },
    async aprovar_teste(req, res) {
      if (!(await pronta076())) return responde(res, 409, FALTA_076);
      const { teste } = req.body;
      if (typeof teste !== 'string' || !UUID.test(teste)) return responde(res, 400, 'Teste inválido.');
      const { rowCount } = await db.query(`UPDATE sports.whatsapp_envios SET aprovado_em = now(), aprovado_por = $2, atualizado_em = now()
        WHERE id = $1 AND tipo = 'teste' AND conteudo_hash IS NOT NULL AND situacao IN ('aceito', 'entregue', 'lido', 'respondido') AND criado_em > now() - interval '7 days'`, [teste, req.admin.id]);
      if (!rowCount) return responde(res, 409, 'Este teste falhou ou é antigo. Envie outro teste.');
      await auditar(req.admin.id, 'aprovar_teste', teste);
      responde(res, 200, 'Teste aprovado. A campanha com este conteúdo está liberada por 7 dias.');
    },
    async estado(req, res) {
      const [{ rows: contatos }, { rows: [u] }, config, mods, { rows: campanhas }, ok076] = await Promise.all([
        db.query('SELECT telefone, lead_id, nome, origem, status, criado_em, tem_compra, abandonou, motivos FROM sports.whatsapp_contatos() ORDER BY cardinality(motivos) = 0 DESC, criado_em DESC'),
        db.query('SELECT sports.whatsapp_enviados_24h() AS n'),
        cfg(),
        modelos(),
        db.query(`SELECT c.id, c.modelo, c.situacao, c.agendar_para, c.criado_em, c.custo_centavos,
            count(e.*) FILTER (WHERE e.situacao <> 'cancelado') AS total,
            count(e.*) FILTER (WHERE e.situacao = 'pendente') AS pendentes,
            count(e.*) FILTER (WHERE e.situacao IN ('aceito', 'entregue', 'lido', 'respondido')) AS enviados,
            count(e.*) FILTER (WHERE e.situacao IN ('entregue', 'lido', 'respondido')) AS entregues,
            count(e.*) FILTER (WHERE e.situacao IN ('lido', 'respondido')) AS lidos,
            count(e.*) FILTER (WHERE e.situacao = 'respondido') AS respostas,
            count(e.*) FILTER (WHERE e.situacao = 'falhou') AS falhas
          FROM sports.whatsapp_campanhas c LEFT JOIN sports.whatsapp_envios e ON e.campanha_id = c.id
          GROUP BY c.id ORDER BY c.criado_em DESC LIMIT 50`),
        pronta076(),
      ]);
      const motivos = {};
      for (const x of contatos) for (const mm of x.motivos) motivos[mm] = (motivos[mm] ?? 0) + 1;
      responde(res, 200, '', {
        liberado, lote: LOTE, meu_email: req.admin.email,
        config: { ...config, usados: u.n, pode: PERFIS_CONFIG.includes(req.admin.role) },
        modelos: mods.modelos, modelos_erro: mods.erro ?? null, webhook: Boolean(client),
        videos: ok076 ? await listarMidias() : [], falta_migracao: ok076 ? null : FALTA_076,
        ...(ehDono(req) && client ? { meta: { ...client.configuracao, erro: mods.meta ?? null } } : {}),
        total: contatos.length, elegiveis: contatos.filter((x) => !x.motivos.length).length, motivos,
        contatos: contatos.slice(0, 3000),
        campanhas: campanhas.map((c) => ({ ...c, total: Number(c.total), pendentes: Number(c.pendentes), enviados: Number(c.enviados), entregues: Number(c.entregues), lidos: Number(c.lidos), respostas: Number(c.respostas), falhas: Number(c.falhas) })),
      });
    },
    async historico(_req, res) {
      const { rows } = await db.query(`SELECT e.id, e.tipo, e.telefone, e.situacao, e.codigo, e.criado_em, e.campanha_id, c.modelo
        FROM sports.whatsapp_envios e LEFT JOIN sports.whatsapp_campanhas c ON c.id = e.campanha_id ORDER BY e.criado_em DESC LIMIT 300`);
      responde(res, 200, '', { envios: rows.map((e) => ({ ...e, explicacao: e.codigo ? mensagemErro(e.codigo) : null })) });
    },
    async previa(req, res) {
      const c = await lerCampanha(req.body);
      if (c.erro) return responde(res, 400, c.erro);
      const nome = req.body.sem_nome === true ? '' : 'Ana';
      responde(res, 200, '', {
        video: c.cabecalho?.tipo === 'video' ? c.cabecalho.id : null,
        cabecalho: typeof c.cabecalho === 'string' && c.cabecalho ? variavel(c.cabecalho, nome) : (c.modelo.cabecalho_vars ? '' : c.modelo.cabecalho),
        corpo: c.modelo.corpo.replace(/\{\{(\d{1,2})\}\}/g, (_, n) => variavel(c.variaveis[Number(n) - 1] ?? '', nome)),
        rodape: c.modelo.rodape, botoes: c.modelo.botoes,
      });
    },
    async teste(req, res) {
      if (!client) return responde(res, 409, 'O WhatsApp não está configurado neste deploy.');
      const c = await lerCampanha(req.body);
      if (c.erro) return responde(res, 400, c.erro);
      const to = telefoneWhatsapp(req.body.telefone);
      if (!to) return responde(res, 400, 'Informe um celular válido com DDD para o teste.');
      const { limite_dia } = await cfg();
      const { rows: [{ r }] } = await db.query('SELECT sports.whatsapp_reservar_teste($1, $2, $3) AS r', [to.slice(1), req.admin.id, limite_dia]);
      if (!r.id) return responde(res, 429, mensagemErro(r.motivo));
      const ok076 = await pronta076();
      if (ok076) await db.query('UPDATE sports.whatsapp_envios SET conteudo_hash = $2 WHERE id = $1', [r.id, conteudoHash(c)]);
      const estado = await enviarUm(r.id, to.slice(1), req.body.nome_teste || 'Ana', c);
      await auditar(req.admin.id, 'teste', estado);
      if (estado === 'aceito') return responde(res, 200, 'Teste enviado para ' + to + '. Confira no aparelho (pode levar alguns segundos).', ok076 ? { teste: r.id } : {});
      const { rows: [e] } = await db.query('SELECT codigo FROM sports.whatsapp_envios WHERE id = $1', [r.id]);
      return responde(res, 502, mensagemErro(e?.codigo), ehDono(req) && c.erroMeta ? { diagnostico: c.erroMeta } : {});
    },
    async criar(req, res) {
      if (!liberado) return responde(res, 403, 'O envio para clientes está desligado. Cadastre WHATSAPP_MARKETING_ENVIO=ligado na Vercel quando quiser liberar.');
      const c = await lerCampanha(req.body);
      if (c.erro) return responde(res, 400, c.erro);
      if (!(await pronta076())) return responde(res, 409, FALTA_076);
      if (!(await testeDe(c))?.aprovado_em) return responde(res, 409, 'Envie um teste deste conteúdo, confira no aparelho e aprove. Só depois a campanha é liberada.');
      const telefones = Array.isArray(req.body.telefones) ? [...new Set(req.body.telefones.map((t) => String(t ?? '')).filter((t) => /^55\d{10,11}$/.test(t)))] : [];
      if (!telefones.length || telefones.length > 5000) return responde(res, 400, 'Selecione de 1 a 5000 contatos.');
      const { preco_centavos } = await cfg();
      const { rows: [nova] } = await db.query(`INSERT INTO sports.whatsapp_campanhas (modelo, idioma, variaveis, cabecalho, botao, custo_centavos, criado_por)
        VALUES ($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6, $7) RETURNING id`,
        [c.modelo.name, c.idioma, JSON.stringify(c.variaveis), c.cabecalho == null ? null : JSON.stringify(c.cabecalho), c.botao == null ? null : JSON.stringify(c.botao), preco_centavos, req.admin.id]);
      const { rows: [{ r }] } = await db.query('SELECT sports.whatsapp_enfileirar($1, $2::text[], $3) AS r', [nova.id, telefones, req.admin.id]);
      await auditar(req.admin.id, 'criar', `${nova.id}:${r.enfileirados}`);
      responde(res, 201, '', { campanha: nova.id, fila: r });
    },
    async enviar(req, res) {
      if (!liberado) return responde(res, 403, 'O envio para clientes está desligado.');
      const { campanha } = req.body;
      if (typeof campanha !== 'string' || !UUID.test(campanha)) return responde(res, 400, 'Campanha inválida.');
      await db.query("UPDATE sports.whatsapp_campanhas SET situacao = 'enviando', atualizado_em = now() WHERE id = $1 AND situacao = 'pausada'", [campanha]);
      const r = await processar(campanha);
      if (r.erro) return responde(res, 404, 'Campanha não encontrada ou modelo removido da Meta.');
      const { rows: [p] } = await db.query("SELECT count(*)::int AS pend FROM sports.whatsapp_envios WHERE campanha_id = $1 AND situacao = 'pendente'", [campanha]);
      await auditar(req.admin.id, 'enviar', `${campanha}:${r.conta.aceito ?? 0}`);
      responde(res, 200, '', { conta: r.conta, parou: r.parou, restantes: p.pend });
    },
    async agendar(req, res) {
      if (!liberado) return responde(res, 403, 'O envio para clientes está desligado.');
      const { campanha } = req.body;
      const quando = new Date(req.body.quando);
      if (typeof campanha !== 'string' || !UUID.test(campanha)) return responde(res, 400, 'Campanha inválida.');
      if (Number.isNaN(quando.getTime()) || quando.getTime() < Date.now() - 60_000 || quando.getTime() > Date.now() + 90 * 864e5) return responde(res, 400, 'Escolha uma data futura (até 90 dias).');
      const { rowCount } = await db.query("UPDATE sports.whatsapp_campanhas SET situacao = 'agendada', agendar_para = $2, atualizado_em = now() WHERE id = $1 AND situacao IN ('rascunho', 'pausada', 'agendada')", [campanha, quando.toISOString()]);
      if (!rowCount) return responde(res, 409, 'Só dá para agendar uma campanha que ainda não terminou.');
      await auditar(req.admin.id, 'agendar', campanha);
      responde(res, 200, 'Campanha agendada.');
    },
    async pausar(req, res) {
      const { campanha } = req.body;
      if (typeof campanha !== 'string' || !UUID.test(campanha)) return responde(res, 400, 'Campanha inválida.');
      const { rowCount } = await db.query("UPDATE sports.whatsapp_campanhas SET situacao = 'pausada', atualizado_em = now() WHERE id = $1 AND situacao IN ('enviando', 'agendada')", [campanha]);
      await auditar(req.admin.id, 'pausar', campanha);
      responde(res, rowCount ? 200 : 409, rowCount ? 'Campanha pausada. Os envios já feitos continuam; os demais esperam.' : 'Esta campanha não está em envio.');
    },
    async retomar(req, res) {
      if (!liberado) return responde(res, 403, 'O envio para clientes está desligado.');
      const { campanha } = req.body;
      if (typeof campanha !== 'string' || !UUID.test(campanha)) return responde(res, 400, 'Campanha inválida.');
      const { rowCount } = await db.query("UPDATE sports.whatsapp_campanhas SET situacao = 'enviando', atualizado_em = now() WHERE id = $1 AND situacao = 'pausada'", [campanha]);
      if (!rowCount) return responde(res, 409, 'Esta campanha não está pausada.');
      const r = await processar(campanha);
      const { rows: [p] } = await db.query("SELECT count(*)::int AS pend FROM sports.whatsapp_envios WHERE campanha_id = $1 AND situacao = 'pendente'", [campanha]);
      await auditar(req.admin.id, 'retomar', campanha);
      responde(res, 200, '', { conta: r.conta ?? {}, parou: r.parou, restantes: p.pend });
    },
    async cancelar(req, res) {
      const { campanha } = req.body;
      if (typeof campanha !== 'string' || !UUID.test(campanha)) return responde(res, 400, 'Campanha inválida.');
      const { rows: [{ whatsapp_cancelar: n }] } = await db.query('SELECT sports.whatsapp_cancelar($1)', [campanha]);
      await auditar(req.admin.id, 'cancelar', `${campanha}:${n}`);
      responde(res, 200, `Campanha cancelada. ${n} envio(s) que ainda não tinham saído foram cancelados.`);
    },
    async descadastrar(req, res) {
      const to = telefoneWhatsapp(req.body.telefone);
      if (!to) return responde(res, 400, 'Confira o celular informado (com DDD).');
      await db.query("INSERT INTO sports.whatsapp_descadastros (telefone, origem) VALUES ($1, 'painel') ON CONFLICT (telefone) DO NOTHING", [to.slice(1)]);
      await auditar(req.admin.id, 'descadastrar', null);
      responde(res, 200, 'Pronto. Esse número não recebe mais campanhas por aqui.');
    },
    async config(req, res) {
      if (!PERFIS_CONFIG.includes(req.admin.role)) return responde(res, 403, 'Só a gerência altera o preço e o limite.');
      const preco = Number(req.body.preco_centavos), limite = Number(req.body.limite_dia);
      if (!Number.isInteger(preco) || preco < 0 || preco > 100000) return responde(res, 400, 'Preço inválido.');
      if (!Number.isInteger(limite) || limite < 1 || limite > 100000) return responde(res, 400, 'Limite inválido.');
      await db.query('UPDATE sports.whatsapp_marketing_config SET preco_centavos = $1, limite_dia = $2, atualizado_em = now(), atualizado_por = $3 WHERE singleton', [preco, limite, req.admin.id]);
      await auditar(req.admin.id, 'config', `${preco}:${limite}`);
      responde(res, 200, 'Preço e limite salvos.');
    },
  };
  router.post(base, async (req, res, next) => {
    const nome = req.body?.acao;
    if (typeof nome !== 'string' || !Object.hasOwn(acoes, nome)) return responde(res, 400, 'Ação inválida.');
    try { await acoes[nome](req, res); } catch (e) { next(e); }
  });
  router.use(base, (error, _req, res, _next) => {
    if (error?.type?.startsWith('entity.')) return responde(res, 400, 'Dados inválidos.');
    log('recuperacao_whatsapp', codigoBanco(error));
    responde(res, 500, 'Não foi possível concluir agora. Tente de novo.');
  });

  // ------------------------------------------------------------------ cron (campanhas agendadas)
  // Chamada autenticada por CRON_SECRET (?secret= ou header x-cron-secret). Dispara um lote das campanhas vencidas.
  router.post('/api/cron/whatsapp-fila', express.json({ limit: '2kb' }), async (req, res) => {
    const segredo = req.get('x-cron-secret') || req.query.secret;
    if (!cronSecret || typeof segredo !== 'string' || segredo.length !== cronSecret.length || !timingSafeEqual(Buffer.from(segredo), Buffer.from(cronSecret))) return res.status(401).end();
    if (!liberado || !client) return res.json({ ok: true, processadas: 0 });
    try {
      const { rows } = await db.query(`SELECT id FROM sports.whatsapp_campanhas WHERE situacao = 'agendada' AND agendar_para <= now() ORDER BY agendar_para LIMIT 3`);
      let feitas = 0;
      for (const c of rows) { await processar(c.id, { prazoMs: 8000 }); feitas += 1; }
      res.json({ ok: true, processadas: feitas });
    } catch (e) { log('recuperacao_whatsapp.cron', codigoBanco(e)); res.status(500).json({ ok: false }); }
  });

  return router;
}

/**
 * Webhook oficial da Meta (WhatsApp Cloud API). GET verifica a inscrição (hub.challenge). POST recebe status das mensagens
 * (sent/delivered/read/failed) e as respostas dos clientes, com assinatura HMAC-SHA256 (X-Hub-Signature-256) do app secret.
 * Sem o app secret não há como verificar a origem: o POST é aceito (200, para a Meta não reenviar) mas NÃO é processado.
 */
export function createWhatsappWebhook({ db, verifyToken = '', appSecret = '', log = console.error }) {
  const router = express.Router();
  const MAPA = { sent: 'aceito', delivered: 'entregue', read: 'lido', failed: 'falhou' };

  router.get('/webhooks/whatsapp', (req, res) => {
    if (req.query['hub.mode'] === 'subscribe' && verifyToken && req.query['hub.verify_token'] === verifyToken) return res.status(200).type('text/plain').send(String(req.query['hub.challenge'] ?? ''));
    res.status(403).end();
  });

  router.post('/webhooks/whatsapp', express.json({ limit: '512kb', verify: (req, _res, buf) => { req.rawBody = buf; } }), async (req, res) => {
    if (!appSecret) { log('whatsapp.webhook', 'SEM_APP_SECRET'); return res.status(200).end(); }
    const assinatura = String(req.get('x-hub-signature-256') ?? '');
    const esperado = 'sha256=' + createHmac('sha256', appSecret).update(req.rawBody ?? Buffer.alloc(0)).digest('hex');
    if (assinatura.length !== esperado.length || !timingSafeEqual(Buffer.from(assinatura), Buffer.from(esperado))) { log('whatsapp.webhook', 'ASSINATURA_INVALIDA'); return res.status(401).end(); }
    res.status(200).end(); // responde já; processa em seguida (a Meta reenvia se demorar)
    try {
      for (const entry of req.body?.entry ?? []) for (const ch of entry?.changes ?? []) {
        const v = ch?.value ?? {};
        for (const s of v.statuses ?? []) {
          const situacao = MAPA[s?.status];
          if (situacao && typeof s.id === 'string') await db.query('SELECT sports.whatsapp_status($1, $2, $3)', [s.id.slice(0, 200), situacao, situacao === 'falhou' ? ('meta_' + (s.errors?.[0]?.code ?? '0')).slice(0, 60) : null]).catch((e) => log('whatsapp.webhook.status', codigoBanco(e)));
        }
        for (const msg of v.messages ?? []) {
          const telefone = /^55\d{10,11}$/.test(String(msg?.from ?? '')) ? msg.from : null;
          if (!telefone) continue;
          const texto = String(msg?.text?.body ?? msg?.button?.text ?? '').trim();
          await db.query('SELECT sports.whatsapp_resposta($1, $2)', [telefone, SAIR.test(texto)]).catch((e) => log('whatsapp.webhook.resposta', codigoBanco(e)));
        }
      }
    } catch (e) { log('whatsapp.webhook', codigoBanco(e)); }
  });

  return router;
}
