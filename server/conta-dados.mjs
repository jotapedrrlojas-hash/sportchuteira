/**
 * Banco da área do cliente (migrações 074 e 080). Toda função recebe o e-mail VERIFICADO da sessão e filtra por ele;
 * nenhuma aceita e-mail vindo do navegador. Com a 080, filtra também pela loja (isolamento entre marcas).
 * Sem a 080: só pedidos e o endereço único da 074 (sports.conta_dados).
 */
import { carregarRastreio } from './rastreio-publico.mjs';

const NUMERO = /^[1-9][0-9]{0,17}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PAGOS = "('confirmed', 'preparing', 'shipped', 'in_transit', 'delivered')";
export const PEDIDOS_PAGOS = ['confirmed', 'preparing', 'shipped', 'in_transit', 'delivered'];
export const MAX_ENDERECOS = 10;
export const MAX_FAVORITOS = 24; // o mesmo limite da lista guardada no navegador (ui.js)
export const TIPOS_SOLICITACAO = { troca: 'Troca de numeração', devolucao: 'Devolução', defeito: 'Produto com defeito', ajuda: 'Ajuda' };
const CAMPOS = 'nome, telefone, cep, rua, numero, complemento, bairro, cidade, uf';

/** area(): Promise<boolean>, true quando a migração 080 está no banco. */
export function createContaDados({ db, loja = 'sportschuteiras', area }) {
  if (!/^[a-z0-9-]{2,40}$/.test(loja)) throw Error('loja inválida');
  // Valor fixo da configuração do servidor (validado acima), nunca do navegador.
  const daLoja = async (alias) => ((await area()) ? ` AND ${alias}.loja = '${loja}'` : '');
  const linhas = async (sql, args) => (await db.query(sql, args)).rows;
  const uma = async (sql, args) => (await db.query(sql, args)).rows[0] ?? null;

  // ---------- cadastro ----------
  /** Entrou com o código: cria o cadastro na primeira vez. */
  async function registrarAcesso(email) {
    if (await area()) await db.query('INSERT INTO sports.conta_perfis (loja, email) VALUES ($1, $2) ON CONFLICT (loja, email) DO UPDATE SET ultimo_acesso_em = now()', [loja, email]);
  }
  const perfil = async (email) => ((await area()) ? uma('SELECT nome, telefone, criado_em FROM sports.conta_perfis WHERE loja = $1 AND email = $2', [loja, email]) : null);
  const salvarPerfil = (email, { nome, telefone }) => db.query(
    `INSERT INTO sports.conta_perfis (loja, email, nome, telefone) VALUES ($1, $2, $3, $4)
     ON CONFLICT (loja, email) DO UPDATE SET nome = excluded.nome, telefone = excluded.telefone`, [loja, email, nome, telefone || null]);
  /** Apaga a conta. Pedidos e solicitações já feitas ficam (obrigação legal e atendimento). */
  async function apagarConta(email) {
    if (await area()) for (const t of ['conta_favoritos', 'conta_enderecos', 'conta_perfis']) await db.query(`DELETE FROM sports.${t} WHERE loja = $1 AND email = $2`, [loja, email]);
    await db.query('DELETE FROM sports.conta_dados WHERE email = $1', [email]);
    await db.query('DELETE FROM sports.conta_codigos WHERE email = $1' + (await daLoja('conta_codigos')), [email]);
    await db.query('DELETE FROM sports.conta_sessoes WHERE email = $1' + (await daLoja('conta_sessoes')), [email]);
  }

  // ---------- endereços ----------
  const salvoAntigo = (email) => uma(`SELECT ${CAMPOS} FROM sports.conta_dados WHERE email = $1`, [email]);
  const enderecos = async (email) => ((await area())
    ? linhas(`SELECT id, apelido, ${CAMPOS}, principal FROM sports.conta_enderecos WHERE loja = $1 AND email = $2 ORDER BY principal DESC, atualizado_em DESC`, [loja, email]) : []);
  const endereco = async (email, id) => (UUID.test(id) ? uma(`SELECT id, apelido, ${CAMPOS}, principal FROM sports.conta_enderecos WHERE loja = $1 AND email = $2 AND id = $3`, [loja, email, id]) : null);
  /** Dados do último pedido PAGO: qualquer um pode digitar o e-mail de outra pessoa num pedido e não pagar. */
  const ultimoEndereco = async (email) => uma(
    `SELECT d.buyer_name AS nome, d.buyer_phone AS telefone, d.postal_code AS cep, d.street AS rua, d.street_number AS numero, coalesce(d.complement, '') AS complemento,
       d.neighborhood AS bairro, d.city AS cidade, d.state AS uf
     FROM sports.order_private_details d JOIN sports.orders o ON o.id = d.order_id
     WHERE lower(btrim(d.buyer_email)) = $1 AND o.status::text IN ${PAGOS}${await daLoja('o')} ORDER BY o.created_at DESC LIMIT 1`, [email]);
  /** Para preencher a entrega: o principal da conta ou, sem nenhum salvo, o do último pedido pago. */
  async function dadosDe(email) {
    const salvo = (await enderecos(email))[0] ?? await salvoAntigo(email);
    if (salvo) return { ...salvo, salvo: true };
    const ultimo = await ultimoEndereco(email);
    return ultimo ? { ...ultimo, salvo: false } : null;
  }
  async function tornarPrincipal(email, id) {
    if (!(await endereco(email, id))) return false;
    // Dois passos: o índice único aceita só um principal por conta. Se o segundo falhar, vale o mais recente.
    await db.query('UPDATE sports.conta_enderecos SET principal = false WHERE loja = $1 AND email = $2 AND principal AND id <> $3', [loja, email, id]);
    await db.query('UPDATE sports.conta_enderecos SET principal = true WHERE loja = $1 AND email = $2 AND id = $3 AND NOT EXISTS (SELECT 1 FROM sports.conta_enderecos x WHERE x.loja = $1 AND x.email = $2 AND x.principal)', [loja, email, id]);
    return true;
  }
  /** id vazio = novo. Devolve o id, ou null (não é desta conta, ou já há o máximo). */
  async function salvarEndereco(email, id, e, principal) {
    const v = [loja, email, e.apelido, e.nome, e.telefone, e.cep, e.rua, e.numero, e.complemento, e.bairro, e.cidade, e.uf];
    let salvo = null;
    if (id) {
      if (!UUID.test(id)) return null;
      salvo = await uma(`UPDATE sports.conta_enderecos SET apelido = $3, nome = $4, telefone = $5, cep = $6, rua = $7, numero = $8, complemento = $9, bairro = $10, cidade = $11, uf = $12, atualizado_em = now()
        WHERE loja = $1 AND email = $2 AND id = $13 RETURNING id, principal`, [...v, id]);
    } else {
      salvo = await uma(`INSERT INTO sports.conta_enderecos (loja, email, apelido, ${CAMPOS})
        SELECT $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, $8::text, $9::text, $10::text, $11::text, $12::text
        WHERE (SELECT count(*) FROM sports.conta_enderecos WHERE loja = $1 AND email = $2) < ${MAX_ENDERECOS} RETURNING id, principal`, v);
    }
    if (!salvo) return null;
    const temPrincipal = await uma('SELECT 1 AS ok FROM sports.conta_enderecos WHERE loja = $1 AND email = $2 AND principal', [loja, email]);
    if (principal || !temPrincipal) await tornarPrincipal(email, salvo.id);
    return salvo.id;
  }
  async function apagarEndereco(email, id) {
    if (!UUID.test(id)) return false;
    const r = await uma('DELETE FROM sports.conta_enderecos WHERE loja = $1 AND email = $2 AND id = $3 RETURNING principal', [loja, email, id]);
    if (!r) return false;
    await db.query('DELETE FROM sports.conta_dados WHERE email = $1', [email]); // cópia antiga (074)
    if (r.principal) { const [outro] = await enderecos(email); if (outro) await tornarPrincipal(email, outro.id); }
    return true;
  }
  /** Endereço único da 074 (usado enquanto a 080 não rodou). */
  const salvarAntigo = (email, b) => db.query(`INSERT INTO sports.conta_dados (email, ${CAMPOS}) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    ON CONFLICT (email) DO UPDATE SET nome = excluded.nome, telefone = excluded.telefone, cep = excluded.cep, rua = excluded.rua, numero = excluded.numero,
      complemento = excluded.complemento, bairro = excluded.bairro, cidade = excluded.cidade, uf = excluded.uf, atualizado_em = now()`,
  [email, b.nome, b.telefone, b.cep, b.rua, b.numero, b.complemento, b.bairro, b.cidade, b.uf]);
  const apagarAntigo = (email) => db.query('DELETE FROM sports.conta_dados WHERE email = $1', [email]);
  const cpfCifrado = async (email) => (await uma(
    `SELECT d.cpf_ciphertext AS c FROM sports.order_private_details d JOIN sports.orders o ON o.id = d.order_id
     WHERE lower(btrim(d.buyer_email)) = $1 AND d.cpf_ciphertext IS NOT NULL AND o.status::text IN ${PAGOS}${await daLoja('o')} ORDER BY o.created_at DESC LIMIT 1`, [email]))?.c ?? null;

  // ---------- pedidos ----------
  const selectPedido = async () => `SELECT o.id, o.order_number::text AS numero, o.status::text AS status, o.subtotal_cents, o.discount_cents, o.shipping_cents, o.total_cents, o.created_at,
      d.city AS cidade, d.state AS uf, (SELECT to_jsonb(p) - 'pix_qr_data_uri' FROM sports.payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1) AS pag
    FROM sports.orders o JOIN sports.order_private_details d ON d.order_id = o.id WHERE lower(btrim(d.buyer_email)) = $1${await daLoja('o')}`;
  const FOTO = '(SELECT im.storage_key FROM sports.variants v JOIN sports.product_images im ON im.product_id = v.product_id WHERE v.id = x.variant_id ORDER BY im.position LIMIT 1)';
  const pedidos = async (email, limite = 50) => linhas(
    `SELECT t.*, i.nome, i.tamanho, i.unidades, i.storage_key, s.tracking_code AS codigo FROM (${await selectPedido()} ORDER BY o.created_at DESC LIMIT $2) t
     LEFT JOIN LATERAL (SELECT (array_agg(x.product_snapshot ORDER BY x.unit_price_cents DESC, x.product_snapshot))[1] AS nome, (array_agg(x.size_snapshot ORDER BY x.unit_price_cents DESC, x.product_snapshot))[1] AS tamanho,
         sum(x.quantity)::int AS unidades, (array_agg(${FOTO} ORDER BY x.unit_price_cents DESC, x.product_snapshot))[1] AS storage_key
       FROM sports.order_items x WHERE x.order_id = t.id) i ON true
     LEFT JOIN sports.shipments s ON s.order_id = t.id AND s.shipped_at IS NOT NULL
     ORDER BY t.created_at DESC`, [email, limite]);
  const cabecaPedido = async (email, numero) => (NUMERO.test(numero) ? uma((await selectPedido()) + ' AND o.order_number = $2::bigint', [email, numero]) : null);
  async function pedido(email, numero) {
    const o = await cabecaPedido(email, numero);
    if (!o) return null;
    const itens = await linhas(`SELECT x.sku_snapshot AS sku, x.product_snapshot AS nome, x.size_snapshot AS tamanho, x.quantity AS quantidade, x.unit_price_cents AS preco, ${FOTO} AS storage_key,
        (SELECT p.slug FROM sports.variants v JOIN sports.products p ON p.id = v.product_id WHERE v.id = x.variant_id AND p.published_at <= now()) AS slug
      FROM sports.order_items x WHERE x.order_id = $1 ORDER BY x.unit_price_cents DESC, x.product_snapshot`, [o.id]);
    return { ...o, itens, ...(await carregarRastreio(db, o.id)) };
  }
  /** Itens do pedido com preço e estoque de AGORA. Brindes (preço 0) ficam de fora: a promoção decide de novo no carrinho. */
  async function recompra(email, numero) {
    const o = await pedido(email, numero);
    if (!o) return null;
    const pagos = o.itens.filter((i) => i.preco > 0);
    const hoje = new Map((await linhas('SELECT sku, unit_price_cents, unlimited_stock, available_quantity FROM sports.checkout_catalog WHERE sku = ANY($1::text[])', [pagos.map((i) => i.sku)])).map((r) => [r.sku, r]));
    return { ...o, itens: pagos.map((i) => {
      const a = hoje.get(i.sku);
      const tem = !a ? 0 : a.unlimited_stock ? i.quantidade : Math.min(i.quantidade, Math.max(0, Number(a.available_quantity)));
      return { ...i, agora: a?.unit_price_cents ?? null, disponivel: tem };
    }) };
  }

  // ---------- favoritos ----------
  const favoritos = async (email) => (await linhas(`SELECT p.slug FROM sports.conta_favoritos f JOIN sports.products p ON p.id = f.product_id
    WHERE f.loja = $1 AND f.email = $2 AND p.published_at <= now() ORDER BY f.criado_em DESC, p.slug LIMIT ${MAX_FAVORITOS}`, [loja, email])).map((r) => r.slug);
  const slugs = (lista) => [...new Set((Array.isArray(lista) ? lista : []).filter((s) => typeof s === 'string' && s.length <= 100 && SLUG.test(s)))].slice(0, MAX_FAVORITOS);
  const favoritar = (email, lista) => db.query(
    `INSERT INTO sports.conta_favoritos (loja, email, product_id, criado_em)
     SELECT $1::text, $2::text, p.id, now() - make_interval(secs => u.n::int) FROM unnest($3::text[]) WITH ORDINALITY u(slug, n) JOIN sports.products p ON p.slug = u.slug AND p.published_at <= now()
     WHERE NOT EXISTS (SELECT 1 FROM sports.conta_favoritos x WHERE x.loja = $1 AND x.email = $2 AND x.product_id = p.id) ORDER BY u.n
     LIMIT greatest(0, ${MAX_FAVORITOS} - (SELECT count(*) FROM sports.conta_favoritos WHERE loja = $1 AND email = $2)) ON CONFLICT DO NOTHING`, [loja, email, slugs(lista)]);
  const desfavoritar = (email, lista) => db.query('DELETE FROM sports.conta_favoritos f USING sports.products p WHERE p.id = f.product_id AND f.loja = $1 AND f.email = $2 AND p.slug = ANY($3::text[])', [loja, email, slugs(lista)]);

  // ---------- cupons ----------
  /** Situação real de um cupom para este cliente: { code, kind, value, min_subtotal_cents, ends_at, motivo } ou null. */
  async function cupom(email, code) {
    if (!/^[A-Z0-9]{3,30}$/.test(code)) return null;
    const c = await uma('SELECT code, kind, value, min_subtotal_cents, ends_at FROM sports.coupons WHERE code = $1 AND active', [code]).catch(() => null);
    if (!c) return null;
    const { telefone = '' } = (await dadosDe(email)) ?? {};
    // Subtotal alto só para passar do mínimo: aqui interessa se o cupom vale, o desconto é calculado no carrinho.
    const teste = Math.max(1_000_000, c.min_subtotal_cents);
    const r = await uma('SELECT reason FROM sports.coupon_evaluate($1, $2, sports.chaves_cliente($3, $4))', [code, teste, email, telefone])
      .catch(() => uma('SELECT reason FROM sports.coupon_evaluate($1, $2)', [code, teste]));
    return r?.reason === 'invalido' ? null : { ...c, motivo: r?.reason ?? null };
  }
  const cuponsUsados = async (email) => linhas(`SELECT c.code, r.discount_cents, o.order_number::text AS numero, o.created_at FROM sports.coupon_redemptions r JOIN sports.coupons c ON c.id = r.coupon_id
    JOIN sports.orders o ON o.id = r.order_id JOIN sports.order_private_details d ON d.order_id = o.id
    WHERE lower(btrim(d.buyer_email)) = $1 AND o.status::text IN ${PAGOS}${await daLoja('o')} ORDER BY o.created_at DESC LIMIT 20`, [email]).catch(() => []);

  // ---------- solicitações ----------
  const solicitacoes = (email, orderId = null) => linhas(`SELECT s.chamado_id::text AS protocolo, s.tipo, s.detalhes, s.resposta, s.respondido_em, s.criado_em, h.estado, o.order_number::text AS pedido
    FROM sports.conta_solicitacoes s JOIN sports.chamados h ON h.id = s.chamado_id LEFT JOIN sports.orders o ON o.id = s.order_id
    WHERE s.loja = $1 AND s.email = $2 AND ($3::uuid IS NULL OR s.order_id = $3) ORDER BY s.criado_em DESC LIMIT 50`, [loja, email, orderId]);
  /**
   * Abre o chamado (Atendimento no painel) e guarda o texto do cliente, numa operação só. O pedido precisa ser do e-mail da sessão.
   * Devolve { protocolo } | { repetida: protocolo } (já há uma igual em aberto) | null (pedido não é da conta).
   */
  const ehDono = async (email, id) => Boolean(UUID.test(id) && await uma(`SELECT 1 AS ok FROM sports.orders o JOIN sports.order_private_details d ON d.order_id = o.id
    WHERE o.id = $2 AND lower(btrim(d.buyer_email)) = $1${await daLoja('o')}`, [email, id]));
  async function solicitar(email, { tipo, numero, detalhes }) {
    const o = numero ? await cabecaPedido(email, numero) : null;
    if (numero && !o) return null;
    const aberta = await uma(`SELECT s.chamado_id::text AS p FROM sports.conta_solicitacoes s JOIN sports.chamados h ON h.id = s.chamado_id
      WHERE s.loja = $1 AND s.email = $2 AND s.tipo = $3 AND s.order_id IS NOT DISTINCT FROM $4::uuid AND h.estado <> 'Concluído' LIMIT 1`, [loja, email, tipo, o?.id ?? null]);
    if (aberta) return { repetida: aberta.p };
    // Assunto sem dado pessoal: o texto do cliente fica só na solicitação.
    const r = await uma(`WITH c AS (INSERT INTO sports.chamados (assunto, pedido_id) VALUES ($1, $2) RETURNING id)
      INSERT INTO sports.conta_solicitacoes (loja, email, chamado_id, order_id, tipo, detalhes) SELECT $3, $4, c.id, $2, $5, $6 FROM c RETURNING chamado_id::text AS p`,
    [`${TIPOS_SOLICITACAO[tipo]}${o ? ' · pedido nº ' + o.numero : ''} (conta do cliente)`, o?.id ?? null, loja, email, tipo, detalhes]);
    return { protocolo: r.p };
  }

  // ---------- ofertas por e-mail (separado do cadastro) ----------
  /** { ligado, bloqueado }: bloqueado = saiu pelo link do e-mail ou pelo atendimento; só o atendimento religa. null = sem a migração 059. */
  async function ofertas(email) {
    try {
      const r = await uma(`SELECT EXISTS (SELECT 1 FROM sports.email_aceites WHERE email = $1) AS aceitou, (SELECT origem FROM sports.email_descadastros WHERE email = $1) AS saiu`, [email]);
      return { ligado: r.aceitou && !r.saiu, bloqueado: Boolean(r.saiu && r.saiu !== 'conta') };
    } catch (e) { if (e?.code === '42P01') return null; throw e; }
  }
  async function mudarOfertas(email, ligar, texto) {
    const atual = await ofertas(email);
    if (!atual || atual.bloqueado || atual.ligado === ligar) return;
    if (!ligar) return void await db.query("INSERT INTO sports.email_descadastros (email, origem) VALUES ($1, 'conta') ON CONFLICT (email) DO NOTHING", [email]);
    await db.query("DELETE FROM sports.email_descadastros WHERE email = $1 AND origem = 'conta'", [email]);
    await db.query("INSERT INTO sports.email_aceites (email, origem, pagina, texto) VALUES ($1, 'minha-conta', '/minha-conta/configuracoes', $2)", [email, texto]);
  }

  return { ehDono, registrarAcesso, perfil, salvarPerfil, apagarConta, enderecos, endereco, dadosDe, salvarEndereco, apagarEndereco, tornarPrincipal, salvarAntigo, apagarAntigo, cpfCifrado,
    pedidos, pedido, recompra, favoritos, favoritar, desfavoritar, cupom, cuponsUsados, solicitacoes, solicitar, ofertas, mudarOfertas };
}
