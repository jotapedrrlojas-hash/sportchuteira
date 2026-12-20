import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const ler = (p) => readFile(new URL(p, import.meta.url), 'utf8');
async function setup(t) {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  for (const n of (await readdir(new URL('../db/migrations/', import.meta.url))).filter((s) => s.endsWith('.sql')).sort()) await db.exec(await ler('../db/migrations/' + n));
  const ids = { dono: randomUUID(), gerente: randomUUID(), marketing: randomUUID(), atendimento: randomUUID(), financeiro: randomUUID() };
  for (const [k, id] of Object.entries(ids)) await db.query('insert into sports.admins (subject_id, role) values ($1, $2)', [id, k === 'dono' ? 'superadmin' : k]);
  const como = async (who, sql, args) => {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [who]);
    await db.exec('set role authenticated');
    try { return (await db.query(sql, args)).rows[0].r; } finally { await db.exec('reset role'); }
  };
  const rpc = (who, acao, dados = {}) => como(who, 'select public.sc_diagnostico_pagamento($1, $2) r', [acao, JSON.stringify(dados)]);
  const pedido = async (status = 'awaiting_payment', criado = new Date()) => {
    const { rows: [o] } = await db.query(`INSERT INTO sports.orders (status, subtotal_cents, shipping_cents, created_at) VALUES ($1, 20000, 0, $2) RETURNING id, order_number::int numero`, [status, criado]);
    await db.query(`INSERT INTO sports.order_private_details (order_id, buyer_name, buyer_email, buyer_phone, postal_code, street, street_number, neighborhood, city, state)
      VALUES ($1, 'Comprador', 'c@x.test', '11988887777', '01010000', 'Rua', '1', 'Centro', 'São Paulo', 'SP')`, [o.id]);
    return o;
  };
  // minutos: há quanto tempo a tentativa foi criada; vence: em quantos minutos (negativo = já passou).
  const tentativa = async (o, { status = 'pending', metodo = 'pix', minutos = 0, vence = 30, pago = null, provider = 'mercadopago', charge = randomUUID() }) => (await db.query(
    `INSERT INTO sports.payments (order_id, provider, provider_charge_id, idempotency_key, amount_cents, status, created_at, expires_at, paid_at, method)
     VALUES ($1, $2, $3, $4, 20000, $5, now() - make_interval(mins => $6), now() + make_interval(mins => $7), $8, $9) RETURNING id`,
    [o.id, provider, charge, randomUUID(), status, minutos, vence, pago, metodo])).rows[0].id;
  const evento = (pid, tipo) => db.query("INSERT INTO sports.payment_events (provider, event_id, payment_id, event_type) VALUES ('mercadopago', $1, $2, $3)", [randomUUID(), pid, tipo]);
  const situacao = async (o) => (await db.query("select * from sports.diagnostico_pagamento('-infinity', 'infinity') where order_id = $1", [o.id])).rows[0];
  return { db, ids, como, rpc, pedido, tentativa, evento, situacao };
}

test('payment diagnosis: one order per cohort, latest attempt wins, approval beats older attempts', async (t) => {
  const { db, ids, rpc, pedido, tentativa, evento, situacao } = await setup(t);
  const agora = new Date();

  // Duas tentativas do mesmo pedido: um pedido só, pela mais recente.
  const duas = await pedido();
  await tentativa(duas, { metodo: 'cartao', status: 'refused', minutos: 50, vence: -20 });
  await tentativa(duas, { status: 'pending', minutos: 5 });
  assert.equal((await situacao(duas)).situacao, 'pix_aberto');

  // Cartão recusado que depois aprova, mesmo com uma tentativa recusada registrada por último.
  const aprova = await pedido('confirmed');
  await tentativa(aprova, { metodo: 'cartao', status: 'paid', minutos: 10, pago: agora });
  await tentativa(aprova, { metodo: 'cartao', status: 'refused', minutos: 1 });
  assert.deepEqual([(await situacao(aprova)).situacao, (await situacao(aprova)).aprovado], ['aprovado', true]);

  const recusado = await pedido();
  await tentativa(recusado, { metodo: 'cartao', status: 'refused' });
  assert.equal((await situacao(recusado)).situacao, 'cartao_recusado');

  // Recusa na hora (Mercado Pago): vale enquanto a cobrança espera outro cartão; em análise ou aprovado, deixa de valer.
  const naHora = await pedido();
  const pid = await tentativa(naHora, { metodo: 'cartao', vence: -5, charge: 'mp-pendente:' + randomUUID() });
  await evento(pid, 'card_refused:insufficient_amount');
  assert.equal((await situacao(naHora)).situacao, 'cartao_recusado');
  await db.query("UPDATE sports.payments SET provider_charge_id = 'ORDEMANALISE' WHERE id = $1", [pid]);
  assert.equal((await situacao(naHora)).situacao, 'nao_identificado');
  await db.query("UPDATE sports.payments SET status = 'paid', paid_at = now() WHERE id = $1", [pid]);
  assert.equal((await situacao(naHora)).situacao, 'aprovado');

  // Pix vencido: pelo prazo gravado, pelo status do gateway, ou pelo aviso do gateway antes do prazo local.
  const v1 = await pedido(), v2 = await pedido('cancelled'), v3 = await pedido();
  await tentativa(v1, { vence: -1 });
  await tentativa(v2, { status: 'expired', vence: -60 });
  await evento(await tentativa(v3, {}), 'review:provider-expiry-before-local-expiry');
  for (const o of [v1, v2, v3]) assert.equal((await situacao(o)).situacao, 'pix_vencido');

  // Pedido antigo com Pix ainda no prazo continua em aberto (nada de adivinhar pela idade).
  const antigo = await pedido('awaiting_payment', new Date(agora - 2 * 3_600_000));
  await tentativa(antigo, { minutos: 120, vence: 600 });
  assert.equal((await situacao(antigo)).situacao, 'pix_aberto');

  const sem = await pedido();
  assert.deepEqual([(await situacao(sem)).situacao, (await situacao(sem)).com_checkout], ['sem_tentativa', false]);

  // Sem dado confiável: cartão sem resultado, Pix "recusado" e pagamento em revisão.
  const c1 = await pedido(), c2 = await pedido(), c3 = await pedido();
  await tentativa(c1, { metodo: 'cartao', vence: -30, charge: 'mp-pendente:' + randomUUID() });
  await tentativa(c2, { status: 'refused', provider: 'paradise' });
  await evento(await tentativa(c3, { status: 'expired', vence: -30 }), 'review:payment-not-eligible-for-automatic-fulfillment');
  for (const o of [c1, c2, c3]) { const s = await situacao(o); assert.equal(s.situacao, 'nao_identificado'); assert.ok(s.motivo); }
  assert.match((await situacao(c1)).motivo, /Cartão sem resultado/);
  assert.match((await situacao(c3)).motivo, /revisão/);

  // Estorno e cancelamento separados; estornado continua contando como aprovado.
  const est = await pedido('confirmed'), canc = await pedido();
  await tentativa(est, { status: 'refunded', pago: agora });
  await tentativa(canc, { status: 'cancelled' });
  assert.deepEqual([(await situacao(est)).situacao, (await situacao(est)).aprovado], ['estornado', true]);
  assert.equal((await situacao(canc)).situacao, 'cancelado');

  // Fora da turma: Pix avulso e pedido registrado à mão.
  await db.exec("INSERT INTO sports.pix_avulso (amount_cents, description, payer_name, payer_email, status, paid_at) VALUES (5000, 'Troca', 'Ana', 'a@x.test', 'paid', now())");
  const manual = await pedido('confirmed');
  await tentativa(manual, { provider: 'manual', status: 'paid', pago: agora });

  const r = await rpc(ids.dono, 'resumo', { inicio: new Date(agora - 2 * 86_400_000).toISOString().slice(0, 10) });
  assert.deepEqual([r.criados, r.com_checkout, r.aprovados, r.manuais], [14, 13, 3, 1]);
  assert.deepEqual(r.situacoes, { aprovado: 2, pix_aberto: 2, pix_vencido: 3, cartao_recusado: 1, sem_tentativa: 1, cancelado: 1, estornado: 1, nao_identificado: 3 });
  assert.equal(Object.values(r.situacoes).reduce((a, b) => a + b), r.criados, 'every order is in exactly one bucket');

  for (const [k, n] of Object.entries(r.situacoes)) if (k !== 'aprovado') {
    const l = await rpc(ids.gerente, 'lista', { situacao: k, inicio: r.inicio, fim: r.fim });
    assert.equal(l.lista.length, n, k + ': list matches the count');
  }
});

test('payment diagnosis: the cohort is the creation day in Brasília; money received follows the payment day', async (t) => {
  const { db, ids, como, rpc, pedido, tentativa } = await setup(t);
  const { rows: [h] } = await db.query("select (now() at time zone 'America/Sao_Paulo')::date::text hoje, ((now() at time zone 'America/Sao_Paulo')::date - 1)::text ontem");
  // 23h59 de ontem em Brasília já é o dia seguinte em UTC.
  const o = await pedido('confirmed', new Date(h.ontem + 'T23:59:00-03:00'));
  const pid = await tentativa(o, { status: 'pending' });
  const dia = (d) => rpc(ids.dono, 'resumo', { inicio: d, fim: d });
  assert.deepEqual([(await dia(h.ontem)).criados, (await dia(h.ontem)).aprovados], [1, 0]);
  await db.query("UPDATE sports.payments SET status = 'paid', paid_at = $2::timestamptz WHERE id = $1", [pid, h.hoje + 'T00:00:00-03:00']);
  const ontem = await dia(h.ontem), hoje = await dia(h.hoje);
  assert.deepEqual([ontem.criados, ontem.com_checkout, ontem.aprovados], [1, 1, 1]);
  assert.deepEqual([hoje.criados, hoje.com_checkout, hoje.aprovados], [0, 0, 0]);
  const f = await como(ids.dono, 'select public.sc_funil(1) r');
  assert.deepEqual([f.pedidos_pagos, Number(f.receita_centavos)], [1, 20000], 'received today, though created yesterday');
});

test('payment diagnosis: empty period, permissions and reversal', async (t) => {
  const { db, ids, rpc } = await setup(t);
  const vazio = await rpc(ids.marketing, 'resumo', { inicio: '2020-01-01', fim: '2020-01-31' });
  assert.deepEqual([vazio.criados, vazio.com_checkout, vazio.aprovados, vazio.manuais], [0, 0, 0, 0]);
  assert.ok(Object.values(vazio.situacoes).every((n) => n === 0));
  assert.deepEqual((await rpc(ids.dono, 'lista', { situacao: 'pix_aberto' })).lista, []);

  await assert.rejects(rpc(ids.marketing, 'lista', { situacao: 'pix_aberto' }), { code: '42501' });
  await assert.rejects(rpc(ids.atendimento, 'resumo'), { code: '42501' });
  await assert.rejects(rpc(ids.financeiro, 'resumo'), { code: '42501' });
  await assert.rejects(rpc(ids.dono, 'lista', { situacao: 'aprovado' }), /Situação inválida/);
  await assert.rejects(rpc(ids.dono, 'resumo', { inicio: '2026-02-01', fim: '2026-01-01' }), /Período inválido/);
  await assert.rejects(rpc(ids.dono, 'apagar'), /Ação desconhecida/);

  await db.exec(await ler('../db/reverter/066_diagnostico_pagamento_down.sql'));
  const { rows } = await db.query("select to_regprocedure('public.sc_diagnostico_pagamento(text,jsonb)') a, to_regprocedure('sports.diagnostico_pagamento(timestamptz,timestamptz)') b");
  assert.deepEqual(rows[0], { a: null, b: null });
  await db.exec(await ler('../db/migrations/066_diagnostico_pagamento.sql'));
});
