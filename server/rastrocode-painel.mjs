/**
 * API do painel para a aba "Rastreio (RastroCode)".
 *
 * O painel (admin-web) é estático e fala com o Supabase; a chave da RastroCode existe só neste
 * servidor. Por isso o painel chama estas rotas com o token da própria sessão (Authorization: Bearer
 * <token do Supabase Auth>), e o servidor confere o token, o perfil ativo em sports.admins e só então
 * monta o pedido com os dados protegidos do banco e envia à RastroCode.
 *
 *   GET  /api/painel/rastrocode/estado                 → configuração, migração e saldo (opcional)
 *   GET  /api/painel/rastrocode/pedidos?busca=&envio=  → pedidos pagos + situação do envio
 *   GET  /api/painel/rastrocode/pedidos/:numero          → um pedido (pago ou não) + motivo quando não pode ser enviado
 *   POST /api/painel/rastrocode/pedidos/:numero/enviar   { documento }  → cria o pedido na RastroCode
 *   POST /api/painel/rastrocode/pedidos/:numero/liberar  { conferido }  → devolve à fila um envio recusado/incerto
 *   POST /api/painel/rastrocode/pedidos/:numero/registrar-codigo     → grava no pedido o código de um envio já aceito
 *
 * Ao ser aceito, o tracking_code devolvido é gravado no pedido na hora (mesmo efeito do "Registrar envio").
 *
 * Documento: se o campo vier vazio, usa o CPF já gravado (criptografado) no pedido, lido com CPF_ENCRYPTION_KEY.
 * O CPF/CNPJ digitado é usado só nesta requisição: não é gravado nem registrado em log.
 */
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { dispatchRepository, createDispatcher, mapRastrocodeOrder, trackingFromResponse, motivoBloqueio } from './rastrocode.mjs';
import { decryptCpf, chaveValida } from './cpf-cripto.mjs';

/** Perfis que podem enviar pedidos à RastroCode (consome créditos da conta). */
export const PERFIS_RASTROCODE = ['superadmin', 'store_admin', 'gerente'];
const ENVIOS = ['nao_enviado', 'pending', 'sending', 'accepted', 'retry', 'needs_review', 'rejected'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createRastrocodePainel({ db, client, verifyToken, allowedOrigins = [], cpfKey = null, carrier = 'RastroCode', now = () => new Date(), log = () => {} }) {
  const router = express.Router();
  const repo = dispatchRepository(db);
  const dispatch = (documento) => createDispatcher({ repo, client, now, log, mapOrder: (o) => mapRastrocodeOrder(o, { document: documento }) });
  const origins = new Set(allowedOrigins.filter(Boolean));
  const base = '/api/painel/rastrocode';
  const erro = (res, status, mensagem, extra = {}) => res.status(status).json({ erro: mensagem, ...extra });

  router.use(base, (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex', Vary: 'Origin' });
    const origin = req.get('origin');
    if (origin) {
      if (!origins.has(origin)) return erro(res, 403, 'Origem não autorizada. Configure ADMIN_PANEL_ORIGIN no servidor da loja.');
      res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Max-Age': '600' });
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });
  router.use(base, rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_, res) => erro(res, 429, 'Muitas requisições. Aguarde um minuto.') }));
  router.use(base, express.json({ limit: '4kb' }));

  // Sessão: token do Supabase Auth conferido no servidor + perfil ativo no banco.
  router.use(base, async (req, res, next) => {
    try {
      const token = /^Bearer ([\w.-]{1,3500})$/.exec(req.get('authorization') ?? '')?.[1];
      const subject = token ? await verifyToken(token) : null;
      if (!subject || !uuid.test(subject)) return erro(res, 401, 'Sessão expirada. Entre novamente no painel.');
      const { rows: [admin] } = await db.query('SELECT role::text AS role FROM sports.admins WHERE subject_id = $1 AND active', [subject]);
      if (!admin || !PERFIS_RASTROCODE.includes(admin.role)) return erro(res, 403, 'Seu perfil não pode enviar pedidos à RastroCode.');
      req.admin = { id: subject, role: admin.role };
      next();
    } catch (e) { next(e); }
  });

  const migracaoOk = async () => (await db.query("SELECT to_regclass('sports.shipping_dispatches') IS NOT NULL AS ok")).rows[0]?.ok === true;
  const semMigracao = (res) => erro(res, 409, 'Rode a migração 012_shipping_dispatch.sql no SQL Editor do Supabase para liberar o envio.', { codigo: 'MIGRACAO' });
  const semChave = (res) => erro(res, 409, 'RASTROCODE_API_KEY não está configurada no servidor da loja.', { codigo: 'SEM_CHAVE' });
  const auditar = (req, acao, numero) => db.query('INSERT INTO sports.admin_audit (actor_id, action, entity_id) VALUES ($1, $2, $3)', [req.admin.id, acao, String(numero)]).catch(() => {});

  router.get(base + '/estado', async (req, res, next) => {
    try {
      const estado = { configurado: Boolean(client), migracao: await migracaoOk(), endpoint: client?.endpoint ?? null, saldo: null };
      if (client && req.query.saldo === '1') estado.saldo = await client.balance();
      res.json(estado);
    } catch (e) { next(e); }
  });

  router.get(base + '/pedidos', async (req, res, next) => {
    try {
      if (!(await migracaoOk())) return semMigracao(res);
      await repo.recuperarPresos(now());
      const busca = typeof req.query.busca === 'string' ? req.query.busca.trim().replace(/^#/, '').slice(0, 80) : '';
      const envio = ENVIOS.includes(req.query.envio) ? req.query.envio : '';
      res.json(await repo.list({ busca, situacao: envio }));
    } catch (e) { next(e); }
  });

  router.get(base + '/pedidos/:numero', async (req, res, next) => {
    try {
      const estado = { configurado: Boolean(client), migracao: await migracaoOk() };
      if (!estado.migracao) return res.json({ ...estado, pedido: null });
      await repo.recuperarPresos(now());
      const numero = String(req.params.numero);
      const p = /^\d{1,12}$/.test(numero) ? await repo.one(numero) : null;
      if (!p) return erro(res, 404, 'Pedido não encontrado.');
      res.json({ ...estado, pedido: { ...p, bloqueio: motivoBloqueio(p, now()) } });
    } catch (e) { next(e); }
  });

  const pedido = async (req, res) => {
    const numero = String(req.params.numero ?? '');
    if (!/^\d{1,12}$/.test(numero)) { erro(res, 400, 'Número de pedido inválido.'); return null; }
    if (!(await migracaoOk())) { semMigracao(res); return null; }
    const id = await repo.orderIdByNumber(numero);
    if (!id) { erro(res, 404, 'Pedido não encontrado.'); return null; }
    return { id, numero };
  };

  router.post(base + '/pedidos/:numero/enviar', async (req, res, next) => {
    try {
      if (!client) return semChave(res);
      const p = await pedido(req, res);
      if (!p) return;
      let documento = typeof req.body?.documento === 'string' ? req.body.documento : '';
      if (!documento.replace(/\D/g, '') && chaveValida(cpfKey)) {
        const { rows: [d] } = await db.query('SELECT cpf_ciphertext FROM sports.order_private_details WHERE order_id = $1', [p.id]);
        if (d?.cpf_ciphertext) { try { documento = decryptCpf(d.cpf_ciphertext, cpfKey); } catch { /* chave trocada: pede o documento */ } }
      }
      await repo.recuperarPresos(now());
      const atual = await repo.one(p.numero);
      const bloqueio = motivoBloqueio(atual, now());
      if (bloqueio) return erro(res, 409, bloqueio.texto, { codigo: bloqueio.codigo, envio: atual.envio === 'nao_enviado' ? undefined : atual.envio });
      if (atual.envio === 'nao_enviado' && !(await repo.enqueue(p.id))) return erro(res, 409, 'Só pedidos pagos (a preparar, em preparação ou enviados) podem ir para a RastroCode.');
      const r = await dispatch(documento)(p.id);
      if (r.state === 'invalid') return erro(res, 422, 'Corrija os dados antes de enviar.', { problemas: r.problemas });
      if (r.skipped) return erro(res, 409, r.state === 'retry' ? 'A RastroCode pediu para aguardar. Tente de novo em alguns minutos.' : 'Envio indisponível nesta situação.', { envio: r.state });
      await auditar(req, 'rastrocode_' + r.state, p.numero);
      let rastreio = null;
      if (r.state === 'accepted') rastreio = await registrar(req, p, r.response);
      res.json({ envio: r.state, status: r.status ?? null, codigo: r.code ?? null, resposta: r.response ?? null, rastreio });
    } catch (e) { next(e); }
  });

  /** Grava o código da resposta no pedido. Devolve o código gravado, ou null. */
  async function registrar(req, p, response) {
    const code = trackingFromResponse(response);
    if (!code || !(await repo.registerTracking(p.id, { code, carrier, actorId: req.admin.id }))) return null;
    await auditar(req, 'rastrocode_codigo', p.numero);
    return code;
  }

  router.post(base + '/pedidos/:numero/registrar-codigo', async (req, res, next) => {
    try {
      const p = await pedido(req, res);
      if (!p) return;
      const atual = await repo.status(p.id);
      if (atual?.state !== 'accepted') return erro(res, 409, 'Só pedidos aceitos pela RastroCode têm código para registrar.');
      if (!trackingFromResponse(atual.provider_response)) return erro(res, 409, atual.provider_response?.data?.awaiting_credit === true
        ? 'A RastroCode ainda aguarda crédito na conta: o código não foi liberado.' : 'A resposta da RastroCode não trouxe código de rastreio.');
      const rastreio = await registrar(req, p, atual.provider_response);
      if (!rastreio) return erro(res, 409, 'O pedido já tem outro código registrado ou não está mais em situação de envio.');
      res.json({ rastreio });
    } catch (e) { next(e); }
  });

  router.post(base + '/pedidos/:numero/liberar', async (req, res, next) => {
    try {
      const p = await pedido(req, res);
      if (!p) return;
      const atual = await repo.status(p.id);
      if (atual?.state === 'needs_review' && req.body?.conferido !== true) {
        return erro(res, 400, 'Confirme que conferiu no painel da RastroCode que o pedido não foi criado.');
      }
      if (!(await repo.requeue(p.id, ['rejected', 'needs_review'], now()))) return erro(res, 409, 'Só envios recusados ou com resultado incerto podem ser liberados.');
      await auditar(req, 'rastrocode_liberar', p.numero);
      res.json({ envio: 'pending' });
    } catch (e) { next(e); }
  });

  router.use(base, (err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.type === 'entity.too.large' || err.status === 413) return erro(res, 413, 'Requisição grande demais.');
    if (err.type === 'entity.parse.failed') return erro(res, 400, 'Requisição inválida.');
    console.error('rastrocode.painel', err?.code ?? err?.name ?? 'erro');
    erro(res, 503, 'Serviço indisponível. Tente novamente.');
  });
  return router;
}
