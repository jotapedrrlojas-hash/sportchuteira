import test from 'node:test';
import assert from 'node:assert/strict';
import { limparCheckout, checkoutThemeCss, checkoutBodyClass, temVisual, txt, opcionalOn, CAMPOS_TEXTO } from '../admin-web/checkout-textos.mjs';
import { normalizeHome } from '../server/vitrine-data.mjs';

test('limparCheckout mantém só o que é válido e diferente do padrão', () => {
  const c = limparCheckout({
    final_titulo: 'Fechar pedido', bloco_dados: 'Seus dados', // igual ao padrão → descartado
    cor_principal: '#AABBCC', estilo_botao: 'contorno', cabecalho_compacto: true,
    resumo_posicao: 'fim', total_fixo_mobile: true, cupom: false, lembrete: true, logo: 'marca/logo.webp', lixo: 1,
  });
  assert.deepEqual(c, { final_titulo: 'Fechar pedido', cor_principal: '#aabbcc', estilo_botao: 'contorno',
    cabecalho_compacto: true, resumo_posicao: 'fim', total_fixo_mobile: true, cupom: false, logo: 'marca/logo.webp' });
  assert.deepEqual(limparCheckout(null), {});
  assert.deepEqual(limparCheckout({ cor_principal: 'vermelho', estilo_botao: 'solido', resumo_posicao: 'lado', logo: '../x' }), {});
});

test('txt e opcionalOn: padrão quando vazio, opcionais ligados por padrão', () => {
  assert.equal(txt({}, 'final_titulo'), 'Finalizar compra');
  assert.equal(txt({ final_titulo: 'Oi' }, 'final_titulo'), 'Oi');
  assert.equal(opcionalOn({}, 'cupom'), true);
  assert.equal(opcionalOn({ cupom: false }, 'cupom'), false);
});

test('tema servido só com aparência; escopo no checkout; sem HTML/estilo inline', () => {
  assert.equal(checkoutThemeCss({}), '');
  assert.equal(temVisual({ final_titulo: 'x' }), false);
  const css = checkoutThemeCss({ cor_principal: '#ff0000', estilo_botao: 'arredondado', cabecalho_compacto: true });
  assert.match(css, /\.checkout-page\{--blue:#ff0000/);
  assert.ok(!/<|>/.test(css));
  assert.equal(checkoutBodyClass({ estilo_botao: 'contorno', total_fixo_mobile: true }), 'checkout-total-fixo checkout-btn-contorno');
  assert.equal(checkoutBodyClass({}), '');
});

test('normalizeHome valida e limita o checkout (a loja nunca confia no rascunho cru)', () => {
  const h = normalizeHome({ checkout: { final_titulo: 'X'.repeat(80), cor_principal: '#abcdef', estilo_botao: 'hacker', cupom: false, injeta: '<script>' } });
  assert.equal(h.checkout.final_titulo.length, CAMPOS_TEXTO.final_titulo[1]); // cortado no limite
  assert.equal(h.checkout.cor_principal, '#abcdef');
  assert.equal('estilo_botao' in h.checkout, false); // valor inválido descartado
  assert.equal(h.checkout.cupom, false);
  assert.equal('injeta' in h.checkout, false);
  // Entrada vazia usa o padrão da loja (sem checkout, como offer_page); os leitores tratam como {}.
  assert.equal(normalizeHome({}).checkout, undefined);
  assert.deepEqual(normalizeHome({ banners: [] }).checkout, {});
});
