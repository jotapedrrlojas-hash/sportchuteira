import { slugPattern } from './catalog-data.mjs';

const categories = new Map([['campo','Campo'],['futsal','Futsal'],['society','Society'],['trava-mista','Trava mista']]);
export const catalogSizes = Object.freeze(Array.from({ length:15 }, (_, i) => String(32 + i)));
const tiers = new Map([['padrao',14900],['especial-confirmado',18990]]);
const text = (value) => typeof value === 'string' ? value.trim() : '';
const safeSlug = (value) => value.length < 90 && slugPattern.test(value);
const safePath = (path) => path.length <= 512 && path.split('/').every(p=>/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(p));

export function planCatalogDrafts(items) {
  if (!Array.isArray(items) || !items.length || items.length > 1000) throw new Error('Envie entre 1 e 1000 versões já revisadas.');
  const slugs = new Set();
  return items.map((item, index) => {
    const slug = text(item?.slug);
    const category = text(item?.categoria);
    const tier = text(item?.faixaPreco);
    const name = text(item?.modelo);
    const color = text(item?.cor);
    const brand = text(item?.marca);
    const brandSlug = text(item?.marcaSlug);
    const description = text(item?.descricao);
    const pitch = text(item?.piso);
    const rawImages = item?.imagens ?? [];
    const fail = (s) => { throw new Error('Item ' + (index+1) + ': ' + s); };
    if (item?.revisado !== true || !tiers.has(tier)) fail('confirme a versão e sua faixa de preço antes de importar.');
    if (!safeSlug(slug) || slugs.has(slug)) fail('slug inválido ou duplicado.');
    if (!categories.has(category) || !name || name.length > 160 || !color || color.length > 55) fail('informe categoria, modelo e cor.');
    if ((brand || brandSlug) && (!brand || brand.length > 80 || !safeSlug(brandSlug))) fail('marca inválida.');
    if (description.length > 2500 || pitch.length > 60 || !Array.isArray(rawImages) || rawImages.length > 16) fail('detalhes inválidos.');
    const imageKeys = new Set();
    const images = rawImages.map(i => {
      const key = text(i?.chave), alt = text(i?.descricao);
      if (!key || !safePath(key) || imageKeys.has(key) || !alt || alt.length > 180) fail('foto inválida, duplicada ou sem descrição.');
      imageKeys.add(key);
      return { key, alt };
    });
    slugs.add(slug);
    return {
      slug, category, categoryName:categories.get(category), name, brand, brandSlug, pitch, description, images,
      variants:catalogSizes.map(size=>({ size, color, sku:'SC-' + slug + '-' + size, price:tiers.get(tier) })),
    };
  });
}

// Use a dedicated transaction on one trusted operator connection, never the runtime DB role.
export async function importCatalogDrafts(client, items) {
  const drafts = planCatalogDrafts(items);
  await client.query('BEGIN');
  try {
    for (const p of drafts) {
      await client.query('INSERT INTO sports.categories (slug,name) VALUES ($1,$2) ON CONFLICT (slug) DO NOTHING',[p.category,p.categoryName]);
      if (p.brand) {
        await client.query('INSERT INTO sports.brands (slug,name) VALUES ($1,$2) ON CONFLICT (slug) DO NOTHING',[p.brandSlug,p.brand]);
      }
      const {rows:[product]} = await client.query(
        `INSERT INTO sports.products (category_id,brand_id,slug,name,description,pitch,published_at)
         SELECT c.id, b.id, $3, $4, $5, nullif($6,''), NULL
         FROM sports.categories c LEFT JOIN sports.brands b ON b.slug = $2
         WHERE c.slug = $1 RETURNING id`,[p.category,p.brandSlug || null,p.slug,p.name,p.description,p.pitch]
      );
      await client.query(
        `INSERT INTO sports.variants (product_id,sku,size_label,color_label,price_cents,unlimited_stock)
         SELECT $1::uuid, v.sku, v.size, v.color, v.price, true
         FROM jsonb_to_recordset($2::jsonb) AS v(sku text,size text,color text,price integer)`,
         [product.id,JSON.stringify(p.variants)]
      );
      for (const [position, i] of p.images.entries()) {
        await client.query('INSERT INTO sports.product_images (product_id,storage_key,alt_text,position) VALUES ($1,$2,$3,$4)',[product.id,i.key,i.alt,position]);
      }
    }
    await client.query('COMMIT');
    return { drafts:drafts.length, variants:drafts.length * catalogSizes.length };
  } catch (e) {
    await client.query('ROLLBACK').catch(()=>{});
    throw e;
  }
}
