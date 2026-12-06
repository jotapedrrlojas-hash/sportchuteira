import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import sharp from 'sharp';
import { createImageProxy, imageKey } from '../server/imagens.mjs';
import { imageFor } from '../server/store-markup.mjs';

const base = new URL('https://midia.example.test/produtos/');

async function serve(files) {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(String(url));
    const f = files[new URL(url).pathname];
    return f ? new Response(f.body, { status: 200, headers: { 'content-type': f.type } }) : new Response('nope', { status: 400, headers: { 'content-type': 'application/json' } });
  };
  const server = express().use(createImageProxy({ base, fetchImpl, log: () => {} })).listen(0);
  const get = (path) => fetch(`http://127.0.0.1:${server.address().port}${path}`);
  return { asked, get, close: () => server.close() };
}

test('product photos are resized to fixed widths with long CDN cache', async (t) => {
  const big = await sharp({ create: { width: 1000, height: 664, channels: 3, background: '#c7f000' } }).webp().toBuffer();
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  const s = await serve({ '/produtos/foto.webp': { body: big, type: 'image/webp' }, '/produtos/x.svg': { body: svg, type: 'image/svg+xml' } });
  t.after(s.close);

  const small = await s.get('/img/360/foto.webp');
  assert.equal(small.status, 200);
  assert.equal(small.headers.get('content-type'), 'image/webp');
  assert.match(small.headers.get('cache-control'), /public, max-age=604800, s-maxage=2592000/);
  const meta = await sharp(Buffer.from(await small.arrayBuffer())).metadata();
  assert.deepEqual([meta.width, meta.format], [360, 'webp']);
  assert.ok(Number(small.headers.get('content-length')) < big.length, 'smaller than the original');

  const notEnlarged = await sharp(Buffer.from(await (await s.get('/img/1000/foto.webp')).arrayBuffer())).metadata();
  assert.equal(notEnlarged.width, 1000);

  assert.equal((await s.get('/img/999/foto.webp')).status, 404, 'only fixed widths');
  assert.equal((await s.get('/img/360/..%2Fsegredo.webp')).status, 404);
  assert.equal((await s.get('/img/360/x.svg')).status, 404, 'never serves SVG from the store origin');
  assert.equal((await s.get('/img/360/nao-existe.webp')).status, 404);
  assert.ok(s.asked.every((u) => u.startsWith('https://midia.example.test/produtos/')), 'only fetches from the bucket');
});

test('markup uses the resized route with srcset; preview keeps direct photos', () => {
  const row = { storage_key: 'pasta/foto 1.webp', alt_text: 'Chuteira' };
  assert.match(imageFor(row, base), /<div class="placeholder">/, 'invalid key gets the placeholder');
  const html = imageFor({ storage_key: 'pasta/foto-1.webp', alt_text: 'Chuteira' }, base, { sizes: '96px' });
  assert.match(html, /src="\/img\/720\/pasta\/foto-1\.webp"/);
  assert.match(html, /srcset="\/img\/240\/pasta\/foto-1\.webp 240w, .*\/img\/1000\/pasta\/foto-1\.webp 1000w"/);
  assert.match(html, /sizes="96px"/);
  assert.match(imageFor({ storage_key: 'a.webp', alt_text: '' }, base, { local: true }), /src="https:\/\/midia\.example\.test\/produtos\/a\.webp"/);
  assert.equal(imageKey(['a', '..', 'b']), null);
});
