import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const script = readFileSync(new URL('../server/assets/mercadopago-card.js', import.meta.url), 'utf8');

// Página mínima: só os campos do formulário do Mercado Pago que a loja confere.
function pagina(tipo) {
  const ouvintes = {}, avisos = [], registros = [];
  let conferir;
  const campo = (name) => ({ name, value: '', parentElement: { textContent: '' }, closest: () => null, dispatchEvent(e) { avisos.push([name, this.value]); ouvintes[e.type]?.({ target: this }); } });
  const nome = campo('HOLDER_NAME'), doc = campo('DOCUMENT');
  const box = { dataset: { mpKey: 'k', amount: '17.00', endpoint: '/pedido/x/cartao/pagar' },
    addEventListener: (t, f) => { ouvintes[t] = f; },
    querySelectorAll: (s) => (s === 'select' ? [{ value: tipo }] : [nome, doc]) };
  vm.runInNewContext(script, { console, fetch: async (url, o) => { registros.push([url, o.body]); }, Event: class { constructor(type) { this.type = type; } }, setTimeout, window: {},
    setInterval: (f) => { conferir = f; }, document: { getElementById: () => box, querySelector: () => null },
    MercadoPago: function () { this.bricks = () => ({ create: async () => {} }); } });
  return { nome, doc, avisos, registros, conferir: () => conferir(), clicar: () => ouvintes.click({ target: {} }), digitar: (c, v) => { c.value = v; ouvintes.input({ target: c }); } };
}

test('formulário do cartão: preenchimento automático avisa o formulário e recoloca a pontuação do documento', () => {
  const p = pagina('CPF');
  p.conferir();
  assert.deepEqual(p.avisos, [], 'campos vazios ficam como estão');
  p.nome.value = 'MARIA S PEREIRA';
  p.doc.value = '12345678909';
  p.clicar(); // antes de validar, sem esperar a conferência periódica
  assert.deepEqual(p.avisos, [['HOLDER_NAME', 'MARIA S PEREIRA'], ['DOCUMENT', '123.456.789-09']]);
  p.conferir();
  assert.equal(p.avisos.length, 2, 'não repete');
  p.doc.value = '12345678909'; // o formulário volta ao valor sem pontos ao sair do campo
  p.conferir();
  assert.equal(p.doc.value, '123.456.789-09');
});

test('formulário do cartão: quem digita não é interrompido e CNPJ usa a própria pontuação', () => {
  const p = pagina('CNPJ');
  p.digitar(p.doc, '12.345.678/909');
  p.conferir();
  assert.deepEqual(p.avisos, []);
  p.doc.value = '12345678000195';
  p.conferir();
  assert.equal(p.doc.value, '12.345.678/0001-95');
});

test('formulário do cartão: campo cheio com "Dado obrigatório" é avisado de novo, passando por vazio', () => {
  const p = pagina('CPF');
  p.digitar(p.nome, 'MARIA S PEREIRA'); // a loja viu o preenchimento, o formulário não
  p.conferir();
  assert.deepEqual(p.avisos, []);
  p.nome.parentElement.textContent = 'Nome do titular como aparece no cartão Dado obrigatório';
  p.conferir();
  assert.deepEqual(p.avisos, [['HOLDER_NAME', ''], ['HOLDER_NAME', 'MARIA S PEREIRA']]);
  p.conferir();
  assert.deepEqual(p.registros, [['/pedido/x/cartao/erro', '{"causa":"campo_cheio_dado_como_vazio"}']], 'registra uma vez, sem o que foi digitado');
  p.nome.parentElement.textContent = '';
  p.avisos.length = 0;
  p.conferir();
  assert.deepEqual(p.avisos, [], 'sem erro na tela, não mexe no campo');
});
