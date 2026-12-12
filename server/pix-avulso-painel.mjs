/**
 * Pix avulso pelo Mercado Pago, gerado no painel (Vendas → Gerar Pix) com o valor escolhido.
 *
 * O access token do Mercado Pago existe só neste servidor. O painel chama estas rotas com o token da própria sessão
 * (Authorization: Bearer <token do Supabase Auth>); o servidor confere o token e o perfil ativo em sports.admins.
 *
 *   GET  /api/painel/pix-avulso/estado              → Mercado Pago configurado? migração 038 aplicada?
 *   GET  /api/painel/pix-avulso/cobrancas           → últimas 50 cobranças
 *   POST /api/painel/pix-avulso/cobrancas           { valor, descricao, nome?, email, cpf?, validade } → cria o Pix
 *   GET  /api/painel/pix-avulso/cobrancas/:id       → cobrança com QR Code e copia e cola
 *   POST /api/painel/pix-avulso/cobrancas/:id/atualizar → relê a order no Mercado Pago e grava a situação
 *
 * A situação "paga" só é gravada depois de reler a order na API do Mercado Pago (aqui ou pelo webhook "Order",
 * em applyCharge), conferindo conta, valor, moeda e referência.
 */
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import QRCode from 'qrcode';

/** Perfis que podem gerar cobranças Pix avulsas. */
export const PERFIS_PIX_AVULSO = ['superadmin', 'store_admin', 'gerente', 'atendimento'];
export const PREFIXO_AVULSO = 'avulso-';
const VALIDADES = { '30m': 30, '1h': 60, '24h': 1440, '3d': 3 * 1440, '7d': 7 * 1440 };
const MIN_CENTS = 100, MAX_CENTS = 5_000_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SITUACAO = { paid: 'paid', pending: 'pending', expired: 'expired', cancelled: 'cancelled', refunded: 'refunded', refused: 'failed' };

/** "149,90", "1.234,56", "149.9" ou 14990 (centavos, número inteiro) → centavos. null se inválido. */
export function parseValor(v) {
  if (Number.isSafeInteger(v)) return v;
  const s = String(v ?? '').trim().replace(/^R\$\s*/i, '');
  if (!/^\d{1,3}(\.\d{3})*(,\d{1,2})?$|^\d+([.,]\d{1,2})?$/.test(s)) return null;
  const norm = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  const cents = Math.round(Number(norm) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

const cpfValido = (d) => {
  if (!/^\d{11}$/.test(d) || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
};

/** Valida o formulário do painel. Devolve { dados } ou { erros: [...] }. */
export function validarCobranca(body) {
  const b = body && typeof body === 'object' ? body : {};
  const erros = [];
  const cents = parseValor(b.valor);
  if (cents == null) erros.push('Informe o valor em reais, por exemplo 149,90.');
  else if (cents < MIN_CENTS || cents > MAX_CENTS) erros.push('O valor precisa estar entre R$ 1,00 e R$ 50.000,00.');
  const descricao = String(b.descricao ?? '').trim().replace(/\s+/g, ' ');
  if (descricao.length < 3 || descricao.length > 150) erros.push('Descreva a cobrança (3 a 150 caracteres).');
  const nome = String(b.nome ?? '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const email = String(b.email ?? '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 160) erros.push('Informe um e-mail válido do cliente (o Mercado Pago exige).');
  const cpf = String(b.cpf ?? '').replace(/\D/g, '');
  if (cpf && !(cpfValido(cpf) || cpf.length === 14)) erros.push('CPF/CNPJ inválido. Deixe em branco se não tiver.');
  const minutos = VALIDADES[b.validade ?? '24h'];
  if (!minutos) erros.push('Escolha a validade do Pix.');
  return erros.length ? { erros } : { dados: { cents, descricao, nome, email, cpf, minutos } };
}

const linha = (r) => ({
  id: r.id, valor: r.amount_cents, descricao: r.description, nome: r.payer_name, email: r.payer_email, situacao: r.status,
  mercadopago: r.provider_order_id, expira: r.expires_at, pago: r.paid_at, criado: r.created_at,
});

/** Grava a situação lida na API do Mercado Pago (webhook ou botão). Confere referência, valor e moeda. */
export async function aplicarPixAvulso(db, charge, { log = () => {} } = {}) {
  const id = String(charge?.orderId ?? '').slice(PREFIXO_AVULSO.length);
  if (!String(charge?.orderId ?? '').startsWith(PREFIXO_AVULSO) || !uuid.test(id)) return { ok: false, motivo: 'referencia' };
  const { rows: [r] } = await db.query('SELECT id, amount_cents, provider_order_id, status FROM sports.pix_avulso WHERE id = $1', [id]);
  if (!r) return { ok: false, motivo: 'nao_encontrada' };
  if (charge.method !== 'pix' || charge.currency !== 'BRL' || charge.amountCents !== r.amount_cents || (r.provider_order_id && r.provider_order_id !== charge.chargeId)) {
    log('pix_avulso.divergente', id);
    return { ok: false, motivo: 'divergente' };
  }
  const nova = SITUACAO[charge.status];
  // Pago nunca volta a pendente; só reembolso muda um pagamento confirmado.
  if (!nova || (r.status === 'paid' && nova !== 'refunded')) return { ok: true, situacao: r.status };
  await db.query(`UPDATE sports.pix_avulso SET status = $2, provider_order_id = coalesce(provider_order_id, $3),
    paid_at = CASE WHEN $2 = 'paid' THEN coalesce(paid_at, $4::timestamptz) ELSE paid_at END, updated_at = now() WHERE id = $1`,
  [id, nova, charge.chargeId, charge.paidAt ?? new Date().toISOString()]);
  return { ok: true, situacao: nova };
}

export function createPixAvulsoPainel({ db, client, verifyToken, allowedOrigins = [], log = () => {} }) {
  const router = express.Router();
  const origins = new Set(allowedOrigins.filter(Boolean));
  const base = '/api/painel/pix-avulso';
  const erro = (res, status, mensagem, extra = {}) => res.status(status).json({ erro: mensagem, ...extra });
  const pronto = Boolean(client?.createPix);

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
  router.use(base, async (req, res, next) => {
    try {
      const token = /^Bearer ([\w.-]{1,3500})$/.exec(req.get('authorization') ?? '')?.[1];
      const subject = token ? await verifyToken(token) : null;
      if (!subject || !uuid.test(subject)) return erro(res, 401, 'Sessão expirada. Entre novamente no painel.');
      const { rows: [admin] } = await db.query('SELECT role::text AS role FROM sports.admins WHERE subject_id = $1 AND active', [subject]);
      if (!admin || !PERFIS_PIX_AVULSO.includes(admin.role)) return erro(res, 403, 'Seu perfil não pode gerar cobranças Pix.');
      req.admin = { id: subject, role: admin.role };
      next();
    } catch (e) { next(e); }
  });

  const migracaoOk = async () => (await db.query("SELECT to_regclass('sports.pix_avulso') IS NOT NULL AS ok")).rows[0]?.ok === true;
  const bloqueio = async (res) => {
    if (!pronto) return erro(res, 409, 'O Mercado Pago não está configurado no servidor (MERCADOPAGO_PUBLIC_KEY e MERCADOPAGO_ACCESS_TOKEN).', { codigo: 'SEM_CHAVE' });
    if (!(await migracaoOk())) return erro(res, 409, 'Rode db/migrations/038_pix_avulso.sql no SQL Editor do Supabase.', { codigo: 'MIGRACAO' });
    return null;
  };
  const auditar = (req, acao, id) => db.query('INSERT INTO sports.admin_audit (actor_id, action, entity_id) VALUES ($1, $2, $3)', [req.admin.id, acao, String(id)]).catch(() => {});
  const comQr = async (r) => ({ ...linha(r), copiaECola: r.pix_code,
    qr: r.pix_code ? await QRCode.toDataURL(r.pix_code, { margin: 1, width: 280, errorCorrectionLevel: 'M' }) : null });

  router.get(base + '/estado', async (req, res, next) => {
    try { res.json({ configurado: pronto, migracao: await migracaoOk() }); } catch (e) { next(e); }
  });

  router.get(base + '/cobrancas', async (req, res, next) => {
    try {
      if (await bloqueio(res)) return;
      const { rows } = await db.query('SELECT * FROM sports.pix_avulso ORDER BY created_at DESC LIMIT 50');
      res.json(rows.map(linha));
    } catch (e) { next(e); }
  });

  router.post(base + '/cobrancas', async (req, res, next) => {
    try {
      if (await bloqueio(res)) return;
      const { dados: d, erros } = validarCobranca(req.body);
      if (erros) return erro(res, 400, erros.join(' '), { erros });
      const { rows: [r] } = await db.query(`INSERT INTO sports.pix_avulso (amount_cents, description, payer_name, payer_email, created_by)
        VALUES ($1, $2, $3, $4, $5) RETURNING *`, [d.cents, d.descricao, d.nome || null, d.email, req.admin.id]);
      let pix;
      try {
        pix = await client.createPix({ amountCents: d.cents, reference: PREFIXO_AVULSO + r.id, description: d.descricao,
          customer: { name: d.nome, email: d.email, document: d.cpf }, expiresInMinutes: d.minutos });
      } catch (e) {
        await db.query("UPDATE sports.pix_avulso SET status = 'failed', updated_at = now() WHERE id = $1", [r.id]);
        log('pix_avulso.erro', e?.code ?? 'SEM_CODIGO', e?.detail ?? '');
        return erro(res, 502, e?.code === 'MP_HTTP_400'
          ? 'O Mercado Pago recusou os dados (' + (e.detail || 'confira e-mail e CPF') + '). Confira se a conta tem chave Pix cadastrada.'
          : 'Não foi possível gerar o Pix no Mercado Pago agora. Tente de novo em instantes.');
      }
      if (pix.amountCents !== d.cents) {
        await db.query("UPDATE sports.pix_avulso SET status = 'failed', updated_at = now() WHERE id = $1", [r.id]);
        return erro(res, 502, 'O Mercado Pago devolveu um valor diferente. A cobrança foi descartada.');
      }
      const { rows: [salvo] } = await db.query(`UPDATE sports.pix_avulso SET status = 'pending', provider_order_id = $2, pix_code = $3, expires_at = $4, updated_at = now()
        WHERE id = $1 RETURNING *`, [r.id, pix.chargeId, pix.pixCode, pix.expiresAt]);
      auditar(req, 'pix_avulso.gerar', r.id);
      res.status(201).json(await comQr(salvo));
    } catch (e) { next(e); }
  });

  router.get(base + '/cobrancas/:id', async (req, res, next) => {
    try {
      if (await bloqueio(res)) return;
      if (!uuid.test(req.params.id)) return erro(res, 404, 'Cobrança não encontrada.');
      const { rows: [r] } = await db.query('SELECT * FROM sports.pix_avulso WHERE id = $1', [req.params.id]);
      if (!r) return erro(res, 404, 'Cobrança não encontrada.');
      res.json(await comQr(r));
    } catch (e) { next(e); }
  });

  router.post(base + '/cobrancas/:id/atualizar', async (req, res, next) => {
    try {
      if (await bloqueio(res)) return;
      if (!uuid.test(req.params.id)) return erro(res, 404, 'Cobrança não encontrada.');
      const { rows: [r] } = await db.query('SELECT * FROM sports.pix_avulso WHERE id = $1', [req.params.id]);
      if (!r) return erro(res, 404, 'Cobrança não encontrada.');
      if (r.provider_order_id) {
        const charge = await client.findPayment(r.provider_order_id).catch((e) => { log('pix_avulso.consulta', e?.code ?? 'SEM_CODIGO'); return null; });
        if (charge) await aplicarPixAvulso(db, charge, { log });
      }
      const { rows: [atual] } = await db.query('SELECT * FROM sports.pix_avulso WHERE id = $1', [r.id]);
      res.json(await comQr(atual));
    } catch (e) { next(e); }
  });

  router.use(base, (error, _req, res, _next) => {
    log('pix_avulso.falha', error?.code ?? 'SEM_CODIGO');
    erro(res, 500, 'Não foi possível concluir. Tente de novo em instantes.');
  });
  return router;
}
