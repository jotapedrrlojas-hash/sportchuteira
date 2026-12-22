import test from 'node:test';
import assert from 'node:assert/strict';
import { limparCheckout, checkoutThemeCss, checkoutBodyClass, temVisual, txt, opcionalOn, compacto, bannerOn, CAMPOS_TEXTO } from '../admin-web/checkout-textos.mjs';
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

test('layout e banner: padrão atual; banner só com imagem; alt limitado', () => {
  // layout 'atual' é o padrão → não é guardado; 'compacto' sim.
  assert.equal('layout' in limparCheckout({ layout: 'atual' }), false);
  assert.equal(limparCheckout({ layout: 'compacto' }).layout, 'compacto');
  assert.equal('layout' in limparCheckout({ layout: 'invento' }), false);
  assert.equal(compacto({ layout: 'compacto' }), true);
  assert.equal(compacto({}), false);
  assert.equal(checkoutBodyClass({ layout: 'compacto' }), 'checkout-etapas');
  // Banner: sem imagem válida não guarda banner_on nem alt; com imagem guarda os três.
  assert.deepEqual(limparCheckout({ banner_on: true, banner_alt: 'Promo' }), {});
  const b = limparCheckout({ banner_on: true, banner_img: 'banners/promo.webp', banner_alt: '  Promo de verão  ' });
  assert.deepEqual(b, { banner_img: 'banners/promo.webp', banner_on: true, banner_alt: 'Promo de verão' });
  assert.equal(bannerOn(b), true);
  assert.equal(bannerOn({ banner_img: 'x/y.webp' }), false); // sem banner_on
  assert.equal(limparCheckout({ banner_img: '../x', banner_on: true }).banner_img, undefined); // chave inválida
  assert.equal(temVisual({ banner_img: 'banners/promo.webp' }), true);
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
