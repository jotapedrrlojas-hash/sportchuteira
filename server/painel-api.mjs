/**
 * Rotas do painel que precisam de segredo do servidor (a chave do CPF nunca vai para o banco nem para o navegador).
 *  - POST /api/painel/cpf { acao: 'ver', numero }        → CPF do comprador (registrado na Auditoria)
 *  - POST /api/painel/cpf { acao: 'salvar', numero, cpf } → grava/corrige o CPF (ex.: pedido manual do WhatsApp)
 * Autenticação: token de sessão do Supabase (o mesmo do painel) + perfil ativo em sports.admins.
 */
import { validCpf } from './loja-checkout.mjs';
import { encryptCpf, decryptCpf, formatarCpf, chaveValida } from './cpf-cripto.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PERFIS_CPF = ['superadmin', 'store_admin', 'gerente', 'atendimento'];

export function createPainelRoutes({ db, auth, express, panelOrigins = [], cpfKey = null }) {
  const router = express.Router();
  const cors = (req, res) => {
    const origin = req.get('origin');
    if (origin && panelOrigins.includes(origin)) {
      res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600', Vary: 'Origin' });
    }
    res.set('Cache-Control', 'no-store');
  };
  async function admin(req, res, perfis) {
    const m = /^Bearer ([\w.-]{8,4000})$/.exec(req.get('authorization') ?? '');
    if (!m) { res.status(401).json({ ok: false, mensagem: 'Entre no painel novamente.' }); return null; }
    try {
      const { data, error } = await auth.getUser(m[1]);
      if (error || !UUID.test(data?.user?.id ?? '')) { res.status(401).json({ ok: false, mensagem: 'Sessão expirada. Entre no painel novamente.' }); return null; }
      const { rows: [adm] } = await db.query('SELECT role::text AS role FROM sports.admins WHERE subject_id = $1 AND active', [data.user.id]);
      if (!perfis.includes(adm?.role)) { res.status(403).json({ ok: false, mensagem: 'Seu perfil não pode ver ou alterar o CPF.' }); return null; }
      return data.user.id;
    } catch {
      res.status(503).json({ ok: false, mensagem: 'Não foi possível conferir o acesso agora.' });
      return null;
    }
  }

  router.options('/api/painel/cpf', (req, res) => { cors(req, res); res.status(204).end(); });
  router.post('/api/painel/cpf', express.json({ limit: '2kb' }), async (req, res) => {
    cors(req, res);
    const quem = await admin(req, res, PERFIS_CPF);
    if (!quem) return;
    if (!chaveValida(cpfKey)) return res.status(503).json({ ok: false, mensagem: 'CPF desligado: cadastre CPF_ENCRYPTION_KEY (32+ caracteres) nas variáveis da Vercel e publique a loja de novo.' });
    const { acao, numero } = req.body ?? {};
    if (!/^\d{1,12}$/.test(String(numero ?? ''))) return res.status(400).json({ ok: false, mensagem: 'Pedido inválido.' });
    const { rows: [p] } = await db.query(`SELECT d.order_id, d.cpf_ciphertext FROM sports.orders o JOIN sports.order_private_details d ON d.order_id = o.id
      WHERE o.order_number = $1`, [String(numero)]);
    if (!p) return res.status(404).json({ ok: false, mensagem: 'Pedido sem dados do comprador.' });
    if (acao === 'ver') {
      if (!p.cpf_ciphertext) return res.json({ ok: true, cpf: null, mensagem: 'CPF não registrado neste pedido.' });
      let cpf;
      try { cpf = decryptCpf(p.cpf_ciphertext, cpfKey); } catch { return res.status(500).json({ ok: false, mensagem: 'Não foi possível ler o CPF (a chave CPF_ENCRYPTION_KEY foi trocada?).' }); }
      await db.query("INSERT INTO sports.admin_audit (actor_id, action, entity_id) VALUES ($1, 'ver_cpf', $2)", [quem, String(numero)]);
      return res.json({ ok: true, cpf: formatarCpf(cpf) });
    }
    if (acao === 'salvar') {
      const cpf = String(req.body?.cpf ?? '').replace(/\D/g, '');
      if (!validCpf(cpf)) return res.status(400).json({ ok: false, mensagem: 'CPF inválido.' });
      await db.query('UPDATE sports.order_private_details SET cpf_ciphertext = $2 WHERE order_id = $1', [p.order_id, encryptCpf(cpf, cpfKey)]);
      await db.query("INSERT INTO sports.admin_audit (actor_id, action, entity_id) VALUES ($1, 'salvar_cpf', $2)", [quem, String(numero)]);
      return res.json({ ok: true, mensagem: 'CPF salvo (criptografado).' });
    }
    return res.status(400).json({ ok: false, mensagem: 'Ação inválida.' });
  });
  return router;
}
