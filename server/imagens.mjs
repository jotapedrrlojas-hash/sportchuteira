/**
 * Fotos dos produtos em tamanhos menores, com cache de CDN.
 *
 * As fotos ficam no Supabase Storage em ~1000 px e com "Cache-Control: private, no-cache"
 * (o navegador revalida a cada visita). O redimensionamento do Supabase não está disponível
 * no plano atual, então a loja reduz aqui: GET /img/<largura>/<arquivo> busca a original no
 * bucket público, gera WebP na largura pedida e responde com cache longo (a CDN da Vercel guarda).
 * Não altera nada no Storage. Só aceita larguras fixas e nomes de arquivo do próprio bucket.
 */
import express from 'express';

export const IMAGE_WIDTHS = Object.freeze([240, 360, 480, 720, 1000]);
const PART = /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/;
const MAX_BYTES = 8 * 1024 * 1024;
const CACHE_OK = 'public, max-age=604800, s-maxage=2592000, stale-while-revalidate=86400';

/** Caminho seguro dentro do bucket, ou null. */
export function imageKey(parts) {
  const list = Array.isArray(parts) ? parts : String(parts ?? '').split('/');
  if (!list.length || list.length > 8 || list.join('/').length > 512 || !list.every((p) => PART.test(p) && !p.includes('..'))) return null;
  return list.join('/');
}

export const imagePath = (key, width) => `/img/${width}/${key.split('/').map(encodeURIComponent).join('/')}`;

async function sharpResize(input, width) {
  const { default: sharp } = await import('sharp');
  return sharp(input, { limitInputPixels: 40_000_000 }).rotate()
    .resize({ width, withoutEnlargement: true }).webp({ quality: 74, effort: 4 }).toBuffer();
}

export function createImageProxy({ base, fetchImpl = fetch, resize = sharpResize, log = console.error }) {
  const router = express.Router();
  if (!base) return router;
  router.get('/img/:w/*key', async (req, res) => {
    const width = Number(req.params.w);
    const key = imageKey(req.params.key);
    if (!IMAGE_WIDTHS.includes(width) || !key) return res.status(404).set('Cache-Control', 'public, max-age=300').end();
    let upstream;
    try {
      upstream = await fetchImpl(new URL(key.split('/').map(encodeURIComponent).join('/'), base), { redirect: 'error', signal: AbortSignal.timeout(8000) });
    } catch (error) {
      log('imagem.origem', error?.name ?? 'ERRO');
      return res.status(502).set('Cache-Control', 'no-store').end();
    }
    const type = (upstream.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    // Só fotos rasterizadas (nunca SVG, que poderia carregar script servido pela loja).
    if (!upstream.ok || !['image/webp', 'image/jpeg', 'image/png', 'image/avif', 'image/gif'].includes(type)) {
      const missing = upstream.ok || upstream.status === 404 || upstream.status === 400;
      return res.status(missing ? 404 : 502).set('Cache-Control', 'public, max-age=60').end();
    }
    const input = Buffer.from(await upstream.arrayBuffer());
    if (input.length > MAX_BYTES) return res.status(502).set('Cache-Control', 'no-store').end();
    try {
      const output = await resize(input, width);
      res.set({ 'Content-Type': 'image/webp', 'Cache-Control': CACHE_OK, 'X-Content-Type-Options': 'nosniff' }).send(output);
    } catch (error) {
      // Sem conseguir reduzir: entrega a original, ainda com cache (melhor que nada, nunca quebra a foto).
      log('imagem.reduzir', error?.message?.slice(0, 120) ?? 'ERRO');
      res.set({ 'Content-Type': type, 'Cache-Control': 'public, max-age=86400, s-maxage=86400', 'X-Content-Type-Options': 'nosniff' }).send(input);
    }
  });
  return router;
}
