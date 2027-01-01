import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createStorefront } from '../server/storefront.mjs';
import { normalizeHome, defaultHome } from '../server/vitrine-data.mjs';
import { HOME_SECTIONS } from '../server/vitrine-data.mjs';
import { diferencasVitrine } from '../admin-web/vitrine-diff.mjs';
import { familia, limparVitrines, montarFileira, solado } from '../admin-web/vitrines-inteligentes.mjs';
import { limparCraques, sugerirProdutos } from '../admin-web/craques.mjs';
import { craquesPagina } from '../server/craques.mjs';
import { productCard } from '../server/store-markup.mjs';

// admin-web/*.js são módulos do navegador (o package.json é commonjs): carregado por data: URL, com a interface trocada por um vazio.
const fonte = (await readFile(new URL('../admin-web/home-estado.js', import.meta.url), 'utf8')).replace(/^import .* from '\.\/ui\.js';$/m, 'const esc = String, icon = () => "", carregando = () => {}, confirmar = async () => true;')
  .replace(/from '\.\/([a-z-]+\.mjs)'/g, (_, f) => `from '${new URL('../admin-web/' + f, import.meta.url)}'`);
const { completar, SECOES } = await import('data:text/javascript;base64,' + Buffer.from(fonte).toString('base64'));

const p = (product_name, category_slug = 'campo', extra = {}) => ({ slug: product_name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), product_name, category_slug, brand_name: product_name.split(' ')[0], ...extra });
const nike = (n, c) => p(n, c, { brand_name: 'Nike' });

test('família: junta só cores; solado e versão nunca se misturam', () => {
  const junta = [[nike('Vapor 16 Academy Azul Royal Branca', 'society'), nike('Nike Mercurial Vapor 16 Academy TF', 'society')],
    [nike('Nike Air Zoom Mercurial Vapor 16 Elite FG Attack Pack'), nike('Nike Air Zoom Mercurial Vapor 16 Elite FG Shadow Pack')]];
  for (const [a, b] of junta) assert.equal(familia(a), familia(b), `${a.product_name} = ${b.product_name}`);
  const base = 'Nike Mercurial Vapor 16 ';
  const todas = ['Elite FG', 'Elite TF', 'Elite MG', 'Elite IC', 'Elite AG-Pro', 'Elite SG-Pro', 'Pro FG', 'Academy FG', 'Club FG'].map((x) => familia(nike(base + x)));
  assert.equal(new Set(todas).size, todas.length, todas.join('\n'));
  assert.equal(solado(nike('Phantom', 'trava-mista')), 'mg');
  assert.equal(familia(nike(base + 'Elite AG-Pro')).split('|')[1], familia(nike(base + 'Elite FG')).split('|')[1], 'AG-Pro é solado, não a versão Pro');
  assert.notEqual(familia({ ...nike(base + 'Elite FG Azul'), model_key: 'unico-x' }), familia(nike(base + 'Elite FG')), 'cor separada à mão continua sozinha');
});

test('fileira: varia famílias, linhas e marcas, respeita fixados e não repete entre fileiras', () => {
  const cores = ['Azul', 'Preta', 'Rosa', 'Verde', 'Branca'].map((c) => nike('Nike Mercurial Superfly 9 Elite FG ' + c));
  const resto = [p('Adidas Predator Elite FG'), p('Puma Future 7 Ultimate FG'), p('Mizuno Morelia Neo FG'), nike('Nike Phantom GX Elite FG')];
  const usadas = new Set();
  const f = montarFileira([...cores, ...resto], { usadas });
  assert.equal(f.filter((x) => x.product_name.includes('Superfly')).length, 1);
  assert.equal(f.length, 5);
  assert.equal(montarFileira([...cores, ...resto], { usadas: new Set(usadas), minimo: 0 }).length, 0, 'nada repete em outra fileira');
  assert.deepEqual(montarFileira(resto, { fixos: [cores[2], cores[0]] }).slice(0, 2).map((x) => x.slug), [cores[2].slug, cores[0].slug], 'fixados entram primeiro, como escolhidos');
});

test('configuração antiga continua igual: seção nova desligada, partes novas com padrão', () => {
  const antiga = { sections: [{ id: 'novidades', active: true }, { id: 'categorias', active: true }], featured: ['x'] };
  for (const s of [normalizeHome(antiga).sections, completar(antiga).sections, defaultHome().sections]) assert.equal(s.find((x) => x.id === 'craques').active, false);
  assert.deepEqual(HOME_SECTIONS.map(([id]) => id), SECOES.map(([id]) => id), 'painel e loja têm as mesmas seções');
  assert.deepEqual(diferencasVitrine(completar(antiga), completar({ ...antiga, craques: {}, vitrines: {} })), []);
  assert.deepEqual(limparVitrines({ inteligente: false, cards: 'classico', fixos: { premium: ['a', '../x', 'a'], outra: ['b'] } }), { inteligente: false, cards: 'classico', fixos: { premium: ['a'] } });
  assert.deepEqual(diferencasVitrine(completar(antiga), completar({ ...antiga, vitrines: { cards: 'classico' } })).map((d) => d.parte), ['vitrines']);
});

test('craques: limpa dados do painel e sugere pelo nome', () => {
  const id = randomUUID();
  const c = limparCraques({ title: '<b>', players: [
    { name: 'Vini Jr.', href: 'https://fora.example', image_desktop: '../segredo', products: [{ id, slug: 'a' }, { id: 'x', slug: 'b' }, { slug: 'a' }, { slug: 'RUIM!' }] }, { name: 'Vini Jr' }, { name: '' }] });
  assert.deepEqual(c.players, [{ slug: 'vini-jr', name: 'Vini Jr.', active: true, cta: '', href: '', image_desktop: '', image_mobile: '', products: [{ id, slug: 'a' }, { slug: 'b' }] }]);
  assert.equal(limparCraques({ menu: true }).menu, undefined); assert.equal(limparCraques({ menu: false }).menu, false);
  assert.deepEqual(limparCraques().players.map((x) => x.name), ['Neymar', 'Messi', 'Cristiano Ronaldo', 'Mbappé', 'Vini Jr.', 'Lamine Yamal']);
  const base = [{ slug: 'superfly-cr7', nome: 'Superfly CR7', publicado: true }, { slug: 'x', nome: 'Superfly CR7 2', publicado: false }, { slug: 'f50', nome: 'F50', publicado: true }];
  assert.deepEqual(sugerirProdutos({ slug: 'cristiano-ronaldo', name: 'Cristiano Ronaldo', products: [] }, base).map((x) => x.slug), ['superfly-cr7']);
});

test('página /craques: nenhuma quantidade comum deixa um card sozinho na última linha', () => {
  const jogadores = (n) => Array.from({ length: n }, (_, i) => ({ slug: 'j' + i, name: 'J' + i, active: true, href: '/catalogo', products: [] }));
  const cols = (n) => Number(craquesPagina({ players: jogadores(n) }, new Map(), null).match(/craques-grade--(\d)/)[1]);
  assert.deepEqual([4, 5, 6, 7, 8, 10, 12].map(cols), [4, 5, 6, 4, 4, 5, 6]);
  for (let n = 4; n <= 24; n += 1) assert.notEqual(n % cols(n), 1, `${n} jogadores`);
});

test('card: botão decorativo sem novo link; favoritos, comparação e preço continuam', () => {
  const html = productCard({ slug: 'a', product_name: 'A', brand_name: 'Nike', category_name: 'Campo', price: 20000, sizes: ['38'], available: true }, null);
  assert.match(html, /<span class="card-cta" aria-hidden="true">Comprar/);
  assert.match(html, /data-fav="a"/); assert.match(html, /data-compare="a"/); assert.match(html, /R\$\s*200,00/);
  assert.equal((html.match(/href="/g) ?? []).length, (html.match(/href="\/produto\/a/g) ?? []).length);
});

test('loja de ponta a ponta: seção, posição, página do craque, prévia, publicação separada e chave de desligar', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec("create role anon; create role authenticated; create schema auth; create function auth.uid() returns uuid language sql as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;");
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const n of (await readdir(dir)).filter((s) => s.endsWith('.sql')).sort()) await db.exec(await readFile(new URL(n, dir), 'utf8'));
  await db.exec(`INSERT INTO sports.categories (slug, name) VALUES ('campo', 'Campo'), ('society', 'Society') ON CONFLICT DO NOTHING;
    INSERT INTO sports.brands (slug, name) VALUES ('nike', 'Nike') ON CONFLICT DO NOTHING;`);
  const nomes = [['Nike Superfly 9 Elite FG Azul', 'campo'], ['Nike Superfly 9 Elite FG Rosa', 'campo'], ['Nike Superfly 9 Elite FG Verde', 'campo'], ['Nike Superfly 9 Elite TF', 'society'], ['Nike Phantom GX Elite FG', 'campo'], ['Nike Tiempo Legend FG', 'campo']];
  for (const [n, c] of nomes) await db.query(`WITH x AS (INSERT INTO sports.products (category_id, brand_id, name, slug, published_at)
      SELECT k.id, b.id, $1, $2, now() - interval '1 day' FROM sports.categories k, sports.brands b WHERE k.slug = $3 AND b.slug = 'nike' RETURNING id, slug)
    INSERT INTO sports.variants (product_id, sku, size_label, color_label, price_cents, active, unlimited_stock) SELECT id, slug || '-40', '40', 'Única', 20000, true, true FROM x`, [n, p(n).slug, c]);
  const admin = randomUUID();
  await db.query("INSERT INTO sports.admins (subject_id, role) VALUES ($1, 'marketing')", [admin]);
  const rpc = async (sql, args = []) => {
    await db.query("select set_config('request.jwt.claim.sub', $1, false)", [admin]); await db.exec('set role authenticated');
    try { return (await db.query(sql, args)).rows[0].r; } finally { await db.exec('reset role'); }
  };
  const home = (acao, dados = {}) => rpc('select public.sc_home($1, $2::jsonb) as r', [acao, JSON.stringify(dados)]);
  // Loja nova a cada leitura: as configurações ficam 30 s em memória.
  const abrir = async (caminho) => {
    const s = express().use(createStorefront({ db, productMediaBaseUrl: 'https://midia.example.test/produtos/' })).listen(0);
    await once(s, 'listening');
    try { const r = await fetch(`http://127.0.0.1:${s.address().port}${caminho}`); return { status: r.status, url: new URL(r.url).pathname + new URL(r.url).search, html: await r.text() }; } finally { s.closeAllConnections(); s.close(); }
  };
  const fileira = (html, id) => [...(html.split(`aria-labelledby="${id}"`)[1] ?? '').split('</section>')[0].matchAll(/<h3>([^<]+)/g)].map((m) => m[1]);

  const antes = await abrir('/');
  assert.match(antes.html, /<body class="page-home cards-premium"/);
  assert.doesNotMatch(antes.html, /class="craques"/);
  const destaques = [...fileira(antes.html, 'sel-title'), ...fileira(antes.html, 'new-title')];
  assert.ok(destaques.length >= 4);
  assert.ok(fileira(antes.html, 'sel-title').filter((n) => /Superfly 9 Elite FG/.test(n)).length === 1, 'três cores viram um card');
  assert.ok(fileira(antes.html, 'sel-title').includes('Nike Superfly 9 Elite TF'), 'TF não entra no grupo FG');

  const base = await rpc('select public.sc_base_produtos() as r');
  const prod = (slug) => base.find((x) => x.slug === slug);
  assert.ok(prod('nike-phantom-gx-elite-fg').id, 'a base traz o ID (migração 083)');
  let { revisao } = await home('obter');
  const secoes = [{ id: 'craques', active: true }, ...defaultHome().sections.filter((s) => s.id !== 'craques')];
  const craques = { players: [
    { slug: 'neymar', name: 'Neymar', products: [{ id: prod('nike-tiempo-legend-fg').id, slug: 'endereco-antigo' }, { slug: 'nike-superfly-9-elite-tf' }] },
    { slug: 'messi', name: 'Messi', active: false, products: [{ slug: 'nike-phantom-gx-elite-fg' }] }, { slug: 'mbappe', name: 'Mbappé', products: [] }] };
  let r = await home('salvar_rascunho', { revisao, config: { ...defaultHome(), sections: defaultHome().sections, craques, topbar: { active: false, items: [] } } });
  const previa = await abrir(`/previa-home/${r.previa}?craques=1`);
  assert.match(previa.html, new RegExp(`href="/previa-craque/${r.previa}/neymar"`), 'prévia mostra a seção mesmo desligada');
  assert.doesNotMatch((await abrir(`/previa-home/${r.previa}`)).html, /class="craques"/);
  const pc = await abrir(`/previa-craque/${r.previa}/messi`);
  assert.equal(pc.status, 200); assert.match(pc.html, /noindex,nofollow/);
  assert.equal((await abrir('/craques/neymar')).status, 404, 'nada na loja antes de publicar');
  assert.equal((await abrir('/craques')).status, 404, 'sem jogador publicado não há página nem item no menu');
  assert.doesNotMatch((await abrir('/catalogo')).html, /href="\/craques"/);

  r = await home('salvar_rascunho', { revisao: r.revisao, config: { ...defaultHome(), sections: secoes, craques, topbar: { active: false, items: [] } } });
  r = await home('publicar_parte', { revisao: r.revisao, partes: ['craques', 'sections'] });
  await assert.rejects(home('publicar_parte', { revisao: r.revisao, partes: ['banners'] }), /Parte inválida/);
  const e = await home('obter');
  assert.equal(e.publicado.topbar, undefined, 'o resto do rascunho continua esperando');
  const loja = await abrir('/');
  assert.ok(loja.html.indexOf('class="craques"') < loja.html.indexOf('class="benefits"') && loja.html.indexOf('class="craques"') > loja.html.indexOf('data-hero'), 'logo abaixo do banner');
  assert.match(loja.html, /href="\/craques\/neymar"/);
  assert.doesNotMatch(loja.html, /craques\/(messi|mbappe)/, 'card oculto ou sem produto não aparece');
  const pagina = await abrir('/craques/neymar');
  assert.deepEqual([...pagina.html.matchAll(/<h3>([^<]+)/g)].map((m) => m[1]).slice(0, 2), ['Nike Tiempo Legend FG', 'Nike Superfly 9 Elite TF'], 'ordem do painel; o ID vale mais que o endereço antigo');
  assert.match(pagina.html, /action="\/craques\/neymar"/);
  const filtrada = await abrir('/craques/neymar?categoria=society');
  assert.match(filtrada.html, /<b>1<\/b> chuteira/);
  for (const u of ['/craques/messi', '/craques/mbappe', '/craques/nao-existe']) assert.equal((await abrir(u)).status, 404, u);
  assert.match((await abrir('/catalogo')).html, /<body class="page-catalog cards-premium"/);

  // Página com todos (destino de banner) e item em Coleções: seguem no ar com a seção da home desligada.
  r = await home('salvar_rascunho', { revisao: r.revisao, config: { ...defaultHome(), craques } });
  r = await home('publicar', { revisao: r.revisao });
  assert.doesNotMatch((await abrir('/')).html, /class="craques"/);
  const todos = await abrir('/craques');
  assert.equal(todos.status, 200);
  assert.match(todos.html, /<h1 class="display">COMPRE POR <span>CRAQUE\.<\/span><\/h1>/);
  assert.deepEqual([...todos.html.matchAll(/class="craque" href="([^"]+)"/g)].map((m) => m[1]), ['/craques/neymar'], 'só jogador ativo com produto');
  assert.match(todos.html, /href="\/craques"[^>]*>[\s\S]{0,200}?Compre por craque/, 'item no menu Coleções');
  assert.match((await abrir('/craques/neymar')).html, /<a href="\/craques">Compre por craque<\/a>/);
  assert.equal((await abrir('/colecao/craques?utm_source=ig')).url, '/craques?utm_source=ig', 'endereço de coleção leva à mesma página, com UTM');
  r = await home('salvar_rascunho', { revisao: r.revisao, config: { ...defaultHome(), craques: { ...craques, menu: false } } });
  r = await home('publicar', { revisao: r.revisao });
  assert.doesNotMatch((await abrir('/catalogo')).html, /href="\/craques"/, 'fora do menu quando desligado no painel');
  assert.equal((await abrir('/craques')).status, 200, 'o link do banner continua valendo');

  // Chave de desligar: cards clássicos e fileiras como antes.
  r = await home('salvar_rascunho', { revisao: r.revisao, config: { ...defaultHome(), vitrines: { inteligente: false, cards: 'classico' } } });
  await home('publicar', { revisao: r.revisao });
  const classica = await abrir('/');
  assert.doesNotMatch(classica.html, /cards-premium|class="craques"/);
  assert.equal(fileira(classica.html, 'new-title').filter((n) => /Superfly 9 Elite FG/.test(n)).length, 3);

  // Produto fixado entra primeiro; reverter a 083 não quebra nada.
  const { revisao: rv } = await home('obter');
  r = await home('salvar_rascunho', { revisao: rv, config: { ...defaultHome(), sections: [{ id: 'novidades', active: true }], vitrines: { fixos: { novidades: ['nike-tiempo-legend-fg'] } } } });
  await home('publicar', { revisao: r.revisao });
  assert.equal(fileira((await abrir('/')).html, 'new-title')[0], 'Nike Tiempo Legend FG');
  await db.exec(await readFile(new URL('../db/reverter/083_compre_por_craque_down.sql', import.meta.url), 'utf8'));
  assert.equal((await rpc('select public.sc_base_produtos() as r'))[0].id, undefined);
  assert.equal((await abrir('/')).status, 200);
});
