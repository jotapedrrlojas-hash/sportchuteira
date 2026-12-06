import test from 'node:test';
import assert from 'node:assert/strict';
import { withSeo, robotsTxt, sitemapXml, productJsonLd, pageLayout } from '../server/store-markup.mjs';

const html = '<html><head><title>x</title></head><body></body></html>';
const origin = 'https://loja.example.test';

test('canonical keeps only the category on the catalog and noindexes filtered results', () => {
  const out = withSeo(html, { originalUrl: '/catalogo?categoria=society&q=nike&pagina=1' }, origin);
  assert.match(out, /<link rel="canonical" href="https:\/\/loja\.example\.test\/catalogo\?categoria=society">/);
  assert.match(out, /noindex,follow/);
  const product = withSeo(html, { originalUrl: '/produto/campo-x?utm_source=ig' }, origin);
  assert.match(product, /href="https:\/\/loja\.example\.test\/produto\/campo-x"/);
  assert.match(product, /og:type" content="product"/);
  assert.equal(withSeo(html, { originalUrl: '/' }, null), html, 'no origin, no tags');
});

test('robots blocks private areas, and blocks everything when not indexable', () => {
  const open = robotsTxt({ origin, index: true });
  assert.match(open, /Disallow: \/admin/);
  assert.match(open, /Sitemap: https:\/\/loja\.example\.test\/sitemap\.xml/);
  assert.equal(robotsTxt({ index: false }), 'User-agent: *\nDisallow: /\n');
});

test('sitemap is deduplicated and escaped', () => {
  const xml = sitemapXml(origin, ['/', '/', '/a&b']);
  assert.equal(xml.match(/<url>/g).length, 2);
  assert.match(xml, /a&amp;b/);
});

test('product JSON-LD uses real data only and cannot break out of the script tag', () => {
  const ld = productJsonLd({ slug: 'x', product_name: 'A</script><b>', brand_name: 'Nike' }, { origin, price: 14900, inStock: true });
  assert.equal(ld.offers.price, '149.00');
  assert.equal(ld.aggregateRating, undefined);
  const page = pageLayout({ title: 't', body: '', jsonLd: ld });
  assert.ok(!page.includes('A</script>'));
  assert.ok(page.includes('A\\u003c/script>'));
});
