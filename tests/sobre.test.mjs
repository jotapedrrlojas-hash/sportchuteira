import test from 'node:test';
import assert from 'node:assert/strict';
import { limparSobre, textosSobre, resumirSobre, resumoHome, RESUMO_MAX, sobreBtn1Href, sobreBtn2Href, SOBRE_TEXTO_PADRAO } from '../admin-web/sobre-textos.mjs';
import { sobrePage, sobreResumo } from '../server/sobre.mjs';
import { normalizeHome, defaultHome, HOME_SECTIONS } from '../server/vitrine-data.mjs';
import { readFile } from 'node:fs/promises';
import { diferencasVitrine } from '../admin-web/vitrine-diff.mjs';
import { siteFooter } from '../server/store-markup.mjs';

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

const SOBRE = { title: 'O jogo começa aqui.', subtitle: 'Futebol é a nossa paixão.', text: 'Texto da Sobre.', image_desktop: 'banners/a.webp', image_mobile: 'banners/b.webp' };
const BASE = new URL('https://fotos.exemplo.test/produtos/');

test('seção da home acompanha a Sobre: foto lazy, título, texto e botão para /sobre', () => {
  const html = sobreResumo(SOBRE, BASE);
  assert.match(html, /O jogo <span>começa aqui\.<\/span>/);
  assert.match(html, /Futebol é a nossa paixão\./);
  assert.match(html, /Texto da Sobre\./);
  assert.match(html, /href="\/sobre">Conheça nossa história/);
  assert.match(html, /<img[^>]+\/img\/1000\/banners\/a\.webp[^>]+loading="lazy"/);
  assert.match(html, /<source media="\(max-width: 699px\)"[^>]+banners\/b\.webp/);
  assert.doesNotMatch(html, /fetchpriority/);
  // O hero da própria /sobre continua com prioridade.
  assert.match(sobrePage(SOBRE, BASE), /fetchpriority="high"/);
});

test('sem foto a seção continua válida; textos do painel são escapados', () => {
  const html = sobreResumo({ title: '<b>x</b>' }, BASE);
  assert.doesNotMatch(html, /<img|has-photo|<b>/);
});

test('resumo próprio da home troca só o que foi escrito', () => {
  assert.deepEqual(resumoHome(SOBRE, { text: 'Resumo da home.' }), { kicker: 'Quem somos', title: SOBRE.title, lede: '', text: 'Resumo da home.' });
  assert.deepEqual(resumoHome(SOBRE, { title: 'Outro' }), { kicker: 'Quem somos', title: 'Outro', lede: SOBRE.subtitle, text: SOBRE.text });
});

test('resumirSobre corta textos longos no fim de uma frase', () => {
  assert.equal(resumirSobre('Curto.'), 'Curto.');
  assert.equal(resumirSobre('A'.repeat(200) + '. ' + 'B'.repeat(150)), 'A'.repeat(200) + '.');
  const semPonto = resumirSobre('palavra '.repeat(60));
  assert.ok(semPonto.length <= RESUMO_MAX && semPonto.endsWith('palavra…'));
});

test('seção "sobre" entra no fim da ordem já publicada e respeita posição e visibilidade do painel', async () => {
  assert.equal(HOME_SECTIONS.at(-1)[0], 'sobre');
  const painel = (await readFile(new URL('../admin-web/home-estado.js', import.meta.url), 'utf8')).match(/^export const SECOES = (.*)$/m)[1];
  assert.deepEqual([...painel.matchAll(/\['([a-z-]+)', '/g)].map((m) => m[1]), HOME_SECTIONS.map(([id]) => id), 'painel e loja com as mesmas seções');
  const antiga = HOME_SECTIONS.map(([id]) => id).filter((id) => id !== 'sobre').reverse().map((id) => ({ id, active: true }));
  assert.deepEqual(normalizeHome({ sections: antiga }).sections.at(-1), { id: 'sobre', active: true });
  const s = normalizeHome({ sections: [{ id: 'sobre', active: false, text: 'Meu resumo' }, ...antiga] }).sections;
  assert.deepEqual(s[0], { id: 'sobre', active: false, text: 'Meu resumo' });
});

test('painel avisa quando o rascunho muda a Sobre', () => {
  assert.deepEqual(diferencasVitrine({ about_page: {} }, { about_page: SOBRE }).map((x) => x.parte), ['about_page']);
  assert.deepEqual(diferencasVitrine({}, { about_page: {} }), []);
});

test('rodapé tem a coluna Institucional e mantém os links de antes', () => {
  const html = siteFooter({});
  const col = html.match(/<nav aria-label="Institucional">.*?<\/nav>/s)?.[0] ?? '';
  for (const href of ['/sobre', '/contato', '/faq']) assert.ok(col.includes(`href="${href}"`), href);
  for (const href of ['/rastrear-pedido', '/trocas-e-devolucoes', '/reembolso', '/entrega', '/privacidade', '/termos', '/cookies', '/guia#tamanhos', '/clientes']) assert.ok(html.includes(`href="${href}"`), href);
});
