import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { criarPool, motivoConexao, avisoPorta } from '../server/banco-pool.mjs';

/** Servidor que fala o mínimo do protocolo do Postgres: recusa as primeiras conexões como o pooler lotado e depois aceita. */
async function poolerFalso({ recusas, falharConsulta = false }) {
  const t = { conexoes: 0, consultas: 0 };
  const msg = (c, corpo) => { const b = Buffer.alloc(5); b.write(c, 0); b.writeInt32BE(corpo.length + 4, 1); return Buffer.concat([b, corpo]); };
  const erro = (code, m) => msg('E', Buffer.from(`SFATAL\0VFATAL\0C${code}\0M${m}\0\0`));
  const pronto = msg('Z', Buffer.from('I'));
  const server = net.createServer((s) => {
    s.on('error', () => {});
    let iniciou = false;
    s.on('data', (d) => {
      if (!iniciou) {
        iniciou = true; t.conexoes += 1;
        if (t.conexoes <= recusas) return s.end(erro('XX000', 'max clients reached'));
        return s.write(Buffer.concat([msg('R', Buffer.from([0, 0, 0, 0])), pronto]));
      }
      if (String.fromCharCode(d[0]) !== 'Q') return;
      t.consultas += 1;
      s.write(falharConsulta ? Buffer.concat([msg('E', Buffer.from('SERROR\0VERROR\0CXX000\0Merro interno\0\0')), pronto])
        : Buffer.concat([msg('C', Buffer.from('SELECT 0\0')), pronto]));
    });
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { t, server, port: server.address().port };
}
const abrir = (port, extra = {}) => {
  const logs = [];
  const pool = criarPool({ host: '127.0.0.1', port, user: 'u', database: 'd', connectionTimeoutMillis: 2000, ...extra }, { esperas: [5, 5, 5], log: (...a) => logs.push(a.join(' ')) });
  pool.on('error', () => {});
  return { pool, logs };
};

test('pooler lotado: a conexão é tentada de novo e a página não cai', async (t) => {
  const f = await poolerFalso({ recusas: 3 }); const { pool, logs } = abrir(f.port);
  t.after(async () => { await pool.end(); f.server.close(); });
  await pool.query('select 1');
  assert.deepEqual([f.t.conexoes, f.t.consultas, logs], [4, 1, []]);
  const c = await pool.connect();                       // uso em transação (loja-checkout, tiktok-ads)
  await c.query('begin'); c.release();
});

test('pooler continua lotado: desiste, com o motivo no log e sem expor dados da conexão', async (t) => {
  const f = await poolerFalso({ recusas: 99 }); const { pool, logs } = abrir(f.port);
  t.after(async () => { await pool.end(); f.server.close(); });
  await assert.rejects(pool.query('select 1'), { code: 'XX000' });
  assert.equal(f.t.conexoes, 4);
  assert.deepEqual(logs, ['banco.conexao LIMITE_DE_CONEXOES']);
});

test('consulta já enviada nunca é repetida, mesmo com o mesmo código de erro', async (t) => {
  const f = await poolerFalso({ recusas: 0, falharConsulta: true }); const { pool } = abrir(f.port);
  t.after(async () => { await pool.end(); f.server.close(); });
  await assert.rejects(pool.query('insert'), { code: 'XX000' });
  assert.equal(f.t.consultas, 1);
});

test('requisições ao mesmo tempo respeitam o máximo de conexões da instância', async (t) => {
  const f = await poolerFalso({ recusas: 0 }); const { pool } = abrir(f.port);
  t.after(async () => { await pool.end(); f.server.close(); });
  await Promise.all(Array.from({ length: 30 }, () => pool.query('select 1')));
  assert.ok(f.t.conexoes <= 3); assert.equal(f.t.consultas, 30);
});

test('log e aviso da porta não mostram usuário, senha nem endereço', () => {
  assert.equal(motivoConexao(new Error('MaxClientsInSessionMode: max clients reached')), 'LIMITE_DE_CONEXOES');
  assert.equal(motivoConexao(Object.assign(new Error('usuario segredo'), { code: '28P01' })), '28P01');
  const u = (porta) => new URL(`postgres://user:segredo@aws-0-x.pooler.supabase.com:${porta}/postgres`);
  assert.match(avisoPorta(u(5432)), /6543/); assert.doesNotMatch(avisoPorta(u(5432)), /segredo|user|aws/);
  assert.equal(avisoPorta(u(6543)), null);
});
