import test from 'node:test';
import assert from 'node:assert/strict';
import { limparSobre, textosSobre, sobreBtn1Href, sobreBtn2Href, SOBRE_TEXTO_PADRAO } from '../admin-web/sobre-textos.mjs';
import { sobrePage, sobreResumo } from '../server/sobre.mjs';
import { normalizeHome, defaultHome } from '../server/vitrine-data.mjs';

test('limparSobre guarda só o que é válido e diferente do padrão', () => {
  const c = limparSobre({
    title: 'Sobre a SportsChuteiras', // igual ao padrão → descartado
    subtitle: 'Paixão por futebol',
    text: '  Texto  institucional  da loja  ',
    image_desktop: 'sobre/hero.webp', image_mobile: '../x', // mobile inválido → descartado
    btn1_label: 'Ver catálogo', btn1_href: '/catalogo', // href padrão → descartado
    btn2_href: 'https://externo.example/x', // externo → descartado
    lixo: 1,
  });
  assert.deepEqual(c, {
    subtitle: 'Paixão por futebol',
    text: 'Texto institucional da loja',
    image_desktop: 'sobre/hero.webp',
    btn1_label: 'Ver catálogo',
  });
  assert.deepEqual(limparSobre(null), {});
  assert.deepEqual(limparSobre({ btn1_href: '/campo', btn2_href: '/contato', image_mobile: 'm/a.png' }),
    { btn1_href: '/campo', btn2_href: '/contato', image_mobile: 'm/a.png' });
});

test('textosSobre completa com o padrão; botões resolvem destino', () => {
  const t = textosSobre({ subtitle: 'X' });
  assert.equal(t.title, 'Sobre a SportsChuteiras');
  assert.equal(t.subtitle, 'X');
  assert.equal(t.text, SOBRE_TEXTO_PADRAO);
  assert.equal(sobreBtn1Href({}), '/catalogo');
  assert.equal(sobreBtn1Href({ btn1_href: '/campo' }), '/campo');
  assert.equal(sobreBtn2Href({}), ''); // vazio = servidor resolve (WhatsApp/contato)
  assert.equal(sobreBtn2Href({ btn2_href: '/contato' }), '/contato');
});

test('normalizeHome preserva about_page validado e tem padrão vazio', () => {
  assert.deepEqual(defaultHome().about_page, {});
  const h = normalizeHome({ about_page: { title: 'Nova', image_desktop: 'sobre/a.webp', btn1_href: '/catalogo', lixo: 2 } });
  assert.deepEqual(h.about_page, { title: 'Nova', image_desktop: 'sobre/a.webp' });
});

test('sobrePage monta hero e a seção inferior com os links reais da loja', () => {
  const html = sobrePage({ title: 'Sobre nós', subtitle: 'O futebol', text: 'Texto' });
  assert.match(html, /class="about-hero/);
  assert.match(html, /about-hero-shade/);
  assert.match(html, />Sobre nós</);
  assert.match(html, /\/catalogo/);          // botão 1
  assert.match(html, /\/rastrear-pedido/);    // entrega e rastreio
  assert.match(html, /\/trocas-e-devolucoes/); // trocas
  assert.match(html, /\/contato/);            // atendimento (sem WhatsApp configurado nos testes)
  // Sem imagem na biblioteca, o hero não tenta montar <picture> e não ganha a classe has-photo.
  assert.doesNotMatch(html, /about-hero-photo/);
  assert.doesNotMatch(html, /has-photo/);
});

test('sobrePage com prévia mostra o aviso de rascunho', () => {
  assert.match(sobrePage({}, null, { preview: true }), /preview-flag/);
});

test('sobreResumo liga para a página completa', () => {
  const html = sobreResumo({ subtitle: 'O futebol começa nos seus pés' });
  assert.match(html, /about-strip/);
  assert.match(html, /href="\/sobre"/);
});
