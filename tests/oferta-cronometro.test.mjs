import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import express from 'express';
import { PGlite } from '@electric-sql/pglite';
import { createStorefront } from '../server/storefront.mjs';
import { normalizeHome, normalizeFlashOffer } from '../server/vitrine-data.mjs';
import { diferencasVitrine } from '../admin-web/vitrine-diff.mjs';

const daqui = (h) => new Date(Date.now() + h * 3600_000).toISOString();
const oferta = (x = {}) => ({ active: true, title: 'Oferta de <Natal>', text: 'Só até domingo', label: 'Ver ofertas', href: '/catalogo?promocao=1', ends_at: daqui(30), in_offers: true,
  image_key: 'banners/natal.webp', image_w: 1000, image_h: 333, image_mobile: 'banners/natal-cel.webp', mobile_w: 1000, mobile_h: 600, ...x });

test('flash offer: normalization drops unsafe links, bad keys and empty offers', () => {
  assert.equal(normalizeHome({ sections: [] }).flash_offer, null);
  assert.equal(normalizeFlashOffer({ active: true, title: ' ' }), null);
  const o = normalizeFlashOffer(oferta({ href: 'https://outro.com', image_key: '../x', image_w: 'a', ends_at: 'ontem' }));
  assert.deepEqual([o.href, o.image_key, o.image_w, o.ends_at], ['/catalogo?promocao=1', '', 0, '']);
  assert.equal(normalizeFlashOffer({ title: 'Sem ligar' }).active, false);
  assert.equal(normalizeHome({ sections: [{ id: 'chamada', active: true }, { id: 'ofertas', active: true }] }).sections[0].id, 'oferta-tempo', 'new section starts right below the hero');
});

test('flash offer: the publish summary names the change', () => {
  const d = (a, b) => diferencasVitrine({ flash_offer: a }, { flash_offer: b }).map((x) => `${x.rotulo}: ${x.detalhe}`);
  assert.deepEqual(d(null, oferta()), ['Oferta com cronômetro: nova oferta']);
  const o = oferta();
  assert.deepEqual(d(o, { ...o, active: false }), ['Oferta com cronômetro: deixa de aparecer']);
  assert.deepEqual(d(o, { ...o }), []);
});

test('flash offer: shows on home and offers page while live, and nowhere after it ends', async () => {
  const db = new PGlite();
  await db.exec('create role anon; create role authenticated;');
  const dir = new URL('../db/migrations/', import.meta.url);
  for (const n of (await readdir(dir)).filter((x) => x.endsWith('.sql')).sort()) {
    if (n.startsWith('017')) await db.exec('create schema if not exists auth; create or replace function auth.uid() returns uuid language sql as $$ select null::uuid $$;');
    await db.exec(await readFile(new URL(n, dir), 'utf8'));
  }
  let banners = [];
  const paginas = async (o, ...urls) => {
    await db.query('update sports.home_settings set published = $1::jsonb', [JSON.stringify({ sections: [], flash_offer: o, banners })]);
    const server = express().use(createStorefront({ db, productMediaBaseUrl: 'https://midia.example.test/produtos/' })).listen(0);
    try { return await Promise.all(urls.map(async (u) => (await fetch(`http://127.0.0.1:${server.address().port}${u}`)).text())); } finally { server.close(); }
  };
  try {
    const [home, ofertas, catalogo] = await paginas(oferta(), '/', '/catalogo?promocao=1', '/catalogo');
    for (const html of [home, ofertas]) {
      assert.match(html, /class="wrap flash-offer"[^>]*data-ends="/);
      assert.match(html, /<h2>Oferta de &lt;Natal&gt;<\/h2>/);
      assert.match(html, /data-flash-until>Termina em \d\d\/\d\d\/\d\d/);
      assert.match(html, /<source media="\(max-width: 699px\)" srcset="\/img\/480\/banners\/natal-cel\.webp/);
      assert.match(html, /width="1000" height="333"/);
    }
    assert.doesNotMatch(catalogo, /flash-offer/);
    const [, fora] = await paginas(oferta({ in_offers: false }), '/', '/catalogo?promocao=1');
    assert.doesNotMatch(fora, /flash-offer/);
    assert.doesNotMatch((await paginas(oferta({ ends_at: daqui(-1) }), '/'))[0], /flash-offer/);
    assert.doesNotMatch((await paginas(oferta({ active: false }), '/'))[0], /flash-offer/);
    const [semFim] = await paginas(oferta({ ends_at: '' }), '/');
    assert.match(semFim, /flash-offer/); assert.doesNotMatch(semFim, /data-flash-timer/);

    // Banner principal no celular: arte deitada (image_phone); a arte em pé antiga (image_mobile) não é mais usada.
    const banner = { active: true, title: 'Kit completo', text_visible: false, image_desktop: 'banners/d.webp', image_mobile: 'banners/em-pe.webp', cta1: { label: 'Ver', href: '/catalogo' } };
    banners = [banner];
    const [antiga] = await paginas(null, '/');
    assert.match(antiga, /class="hero hero--wide hero--arte"/); assert.match(antiga, /banners\/d\.webp/); assert.doesNotMatch(antiga, /em-pe\.webp/);
    banners = [banner, { ...banner, image_phone: 'banners/cel.webp' }];
    const [nova] = await paginas(null, '/');
    assert.match(nova, /class="hero hero--arte"/);
    banners = [banner, { ...banner, text_visible: true }];
    assert.match((await paginas(null, '/'))[0], /class="hero"/, 'com banner de texto no carrossel, a altura é a dele');
    assert.match(nova, /is-image-only has-phone"[^>]*><picture class="hero-photo"><source media="\(max-width: 699px\)" srcset="\/img\/720\/banners\/cel\.webp/);
  } finally { await db.close(); }
});
