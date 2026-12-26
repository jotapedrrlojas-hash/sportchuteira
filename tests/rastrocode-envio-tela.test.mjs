import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PERFIS_RASTROCODE } from '../server/rastrocode-painel.mjs';

// admin-web/*.js são módulos do navegador (o package.json é commonjs): carregados por data: URL, com os imports embutidos.
const ler = (f) => readFile(new URL('../admin-web/' + f, import.meta.url), 'utf8');
async function carregar(f) {
  let s = await ler(f);
  for (const [, dep] of [...s.matchAll(/from '\.\/([\w.-]+)'/g)]) s = s.replaceAll(`'./${dep}'`, `'${await carregar(dep)}'`);
  return 'data:text/javascript;base64,' + Buffer.from(s).toString('base64');
}
const tela = await import(await carregar('rastrocode-envio.js'));

const pedido = { numero: '10', status: 'confirmed', envio: 'nao_enviado', tem_cpf: true, bloqueio: null };
const ligado = { configurado: true, migracao: true };

test('a paid order shows the send form; every other situation explains why instead of hiding it', () => {
  assert.match(tela.acoesEnvioHtml(pedido, ligado), /data-enviar[\s\S]*Enviar pedido/);
  const semChave = tela.acoesEnvioHtml(pedido, { ...ligado, configurado: false });
  assert.doesNotMatch(semChave, /data-enviar/);
  assert.match(semChave, /RASTROCODE_API_KEY/);
  const bloqueado = tela.acoesEnvioHtml({ ...pedido, status: 'awaiting_payment', bloqueio: { codigo: 'SEM_PAGAMENTO', texto: 'O pagamento <ainda> não foi confirmado.' } }, ligado);
  assert.doesNotMatch(bloqueado, /data-enviar/);
  assert.match(bloqueado, /Não dá para enviar agora[\s\S]*&lt;ainda&gt; não foi confirmado/);
  assert.match(tela.acoesEnvioHtml({ ...pedido, envio: 'retry', proxima_em: new Date(Date.now() + 3e5).toISOString() }, ligado), /liberada a partir de/);
  assert.match(tela.acoesEnvioHtml({ ...pedido, envio: 'retry', proxima_em: new Date(Date.now() - 3e5).toISOString() }, ligado), /data-enviar/);
  assert.match(tela.acoesEnvioHtml({ ...pedido, envio: 'rejected', erro: 'HTTP_401' }, ligado), /não aceitou a chave[\s\S]*data-liberar/);
  assert.match(tela.acoesEnvioHtml({ ...pedido, envio: 'needs_review', erro: 'INTERROMPIDO' }, ligado), /interrompido[\s\S]*SC-10[\s\S]*data-liberar disabled/);
  for (const envio of Object.keys(tela.ENVIOS)) assert.ok(tela.acoesEnvioHtml({ ...pedido, envio }, ligado).length > 50, envio + ' nunca fica em branco');
});

test('the order drawer always has the RastroCode card, first when paid, and profiles match the server', async () => {
  assert.deepEqual(tela.PERFIS_ENVIO, PERFIS_RASTROCODE);
  const alvo = { innerHTML: '' };
  await tela.cartaoRastrocode(alvo, { role: 'atendimento', servidor: () => assert.fail('não consulta sem permissão') }, pedido);
  assert.match(alvo.innerHTML, /Seu perfil não envia/);
  await tela.cartaoRastrocode(alvo, { role: 'gerente', servidor: async () => ({ configurado: true, migracao: false, pedido: null }) }, pedido);
  assert.match(alvo.innerHTML, /migração 012/);
  const pedidos = await ler('pedidos.js');
  assert.match(pedidos, /d\.corpo\.innerHTML = \(enviarPrimeiro \? lugarRastrocode/);
  assert.match(await ler('painel.css'), /\.drawer \{[^}]*height: 100vh; height: 100dvh/, 'fim do painel visível com a barra do navegador do celular');
});
