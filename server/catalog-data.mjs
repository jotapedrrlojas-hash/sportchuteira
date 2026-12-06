const pageSize = 12;
const maxPage = 100;
const sortOrders = new Map([
  ['menor-preco', 'price ASC, slug'],
  ['maior-preco', 'price DESC, slug'],
  ['recentes', 'published_at DESC, slug'],
  ['mais-vendidos', 'sold DESC, published_at DESC, slug'],
  ['relevancia', 'rank DESC, published_at DESC, slug'],
]);
export const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const cleaned = (s, max) => typeof s === 'string' ? s.trim().slice(0, max) : '';
const slugged = (s) => {
  const value = cleaned(s, 100);
  return slugPattern.test(value) ? value : '';
};
const cents = (s) => {
  const value = cleaned(s, 20);
  if (!/^[0-9]{1,7}(?:[.,][0-9]{1,2})?$/.test(value)) return null;
  const [whole, decimal = ''] = value.replace(',', '.').split('.');
  return Number(whole) * 100 + Number(decimal.padEnd(2, '0'));
};
export function parseCatalogQuery(query = {}) {
  const order = cleaned(query.ordem, 20);
  const page = /^[0-9]{1,3}$/.test(cleaned(query.pagina, 4)) ? Number(query.pagina) : 1;
  return {
    q: cleaned(query.q, 100), category: slugged(query.categoria),
    brand: slugged(query.marca), size: cleaned(query.numero, 20),
    pitch: cleaned(query.campo, 60),
    min: cents(query.min), max: cents(query.max),
    available: query.disponivel === '1', sale: query.promocao === '1',
    // Migração 020: departamento (chuteiras, bolas…) e coleção manual (premium, pronta-entrega).
    department: slugged(query.departamento), collection: slugged(query.colecao),
    soldOnly: query.vendidos === '1', newest: query.novidades === '1',
    order: sortOrders.has(order) ? order : 'relevancia',
    page: Math.max(1, Math.min(page, maxPage)),
  };
}

export function catalogRepository(db) {
  return {
    async list(filters) {
      const args = [filters.q, filters.category, filters.brand, filters.size, filters.pitch,
        filters.min, filters.max, filters.available, filters.sale, pageSize, (filters.page - 1) * pageSize];
      // Filtros da migração 020 entram só quando usados (o SQL base funciona sem ela).
      const extra = [];
      if (filters.department) { args.push(filters.department); extra.push(`AND category_slug IN (SELECT slug FROM sports.categories WHERE department = $${args.length})`); }
      if (filters.collection) { args.push(filters.collection); extra.push(`AND product_id IN (SELECT product_id FROM sports.public_collection_products WHERE collection_slug = $${args.length})`); }
      // Novidades: os 24 modelos publicados mais recentemente.
      if (filters.newest) extra.push('AND published_at >= (SELECT min(published_at) FROM (SELECT published_at FROM sports.catalog_items GROUP BY product_id, published_at ORDER BY published_at DESC LIMIT 24) n)');
      const having = filters.soldOnly ? 'HAVING sum(units_sold) > 0' : '';
      const ordering = sortOrders.get(filters.order) ?? sortOrders.get('relevancia');
      const { rows } = await db.query(`
        WITH matches AS (
          SELECT product_id, slug, product_name, category_name, brand_name,
            published_at, min(current_price_cents) AS price, min(price_cents) FILTER (WHERE sale_price_cents IS NOT NULL) AS list_price, bool_or(available) AS available,
            bool_or(sale_price_cents IS NOT NULL) AS has_sale, sum(units_sold) AS sold,
            CASE WHEN $1 <> '' AND position(lower($1) in lower(product_name)) = 1 THEN 2
                 WHEN $1 <> '' AND position(lower($1) in lower(product_name)) > 0 THEN 1 ELSE 0 END AS rank
          FROM sports.catalog_items
          WHERE ($1 = '' OR position(lower($1) in lower(concat_ws(' ',product_name,brand_name,category_name,pitch,description))) > 0)
            AND ($2 = '' OR category_slug = $2) AND ($3 = '' OR brand_slug = $3)
            AND ($4 = '' OR size_label = $4) AND ($5 = '' OR pitch = $5)
            AND ($6::int IS NULL OR current_price_cents >= $6)
            AND ($7::int IS NULL OR current_price_cents <= $7)
            AND (NOT $8::boolean OR available) AND (NOT $9::boolean OR sale_price_cents IS NOT NULL)
            ${extra.join(' ')}
          GROUP BY product_id, slug, product_name, category_name, brand_name, published_at
          ${having}
        ), page AS (
          SELECT * FROM matches ORDER BY ${ordering} LIMIT $10 OFFSET $11
        )
        SELECT (SELECT count(*)::int FROM matches) AS total,
        coalesce((SELECT json_agg(card ORDER BY ${ordering}) FROM (
          SELECT page.*, i.storage_key, i.alt_text, colors.color_count,
            CASE WHEN colors.color_count = 1 THEN colors.first_label END AS color_label
          FROM page LEFT JOIN LATERAL (
            SELECT storage_key, alt_text FROM sports.catalog_images ci
            WHERE ci.product_id = page.product_id ORDER BY position LIMIT 1
          ) i ON true
          CROSS JOIN LATERAL (
            SELECT count(DISTINCT lower(nullif(btrim(ci.color_label), '')))::int AS color_count,
              min(nullif(btrim(ci.color_label), '')) AS first_label
            FROM sports.catalog_items ci WHERE ci.product_id = page.product_id
          ) colors
        ) card), '[]'::json) AS products`, args);
      return rows[0];
    },
    /** Cards de produtos escolhidos (seleção da loja), na ordem pedida. Só produtos publicados. */
    async cards(slugs) {
      const list = [...new Set(slugs)].filter((s) => slugPattern.test(s)).slice(0, 24);
      if (!list.length) return [];
      const { rows } = await db.query(`
        SELECT m.*, i.storage_key, i.alt_text, colors.color_count,
          CASE WHEN colors.color_count = 1 THEN colors.first_label END AS color_label
        FROM (
          SELECT product_id, slug, product_name, category_name, brand_name, published_at,
            min(current_price_cents) AS price, min(price_cents) FILTER (WHERE sale_price_cents IS NOT NULL) AS list_price,
            bool_or(available) AS available, bool_or(sale_price_cents IS NOT NULL) AS has_sale, sum(units_sold) AS sold
          FROM sports.catalog_items WHERE slug = ANY($1::text[])
          GROUP BY product_id, slug, product_name, category_name, brand_name, published_at
        ) m LEFT JOIN LATERAL (
          SELECT storage_key, alt_text FROM sports.catalog_images ci WHERE ci.product_id = m.product_id ORDER BY position LIMIT 1
        ) i ON true
        CROSS JOIN LATERAL (
          SELECT count(DISTINCT lower(nullif(btrim(ci.color_label), '')))::int AS color_count, min(nullif(btrim(ci.color_label), '')) AS first_label
          FROM sports.catalog_items ci WHERE ci.product_id = m.product_id
        ) colors`, [list]);
      const bySlug = new Map(rows.map((r) => [r.slug, r]));
      return list.map((s) => bySlug.get(s)).filter(Boolean);
    },
    /** Opções de filtro. Com departamento (migração 020), só as do departamento (ex.: numerações de chuteira). */
    async facets(department = '', collection = '') {
      const args = [];
      const conds = [];
      if (department) { args.push(department); conds.push(`category_slug IN (SELECT slug FROM sports.categories WHERE department = $${args.length})`); }
      if (collection) { args.push(collection); conds.push(`product_id IN (SELECT product_id FROM sports.public_collection_products WHERE collection_slug = $${args.length})`); }
      const scope = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
      const and = scope ? scope + ' AND' : 'WHERE';
      const { rows } = await db.query(`
      SELECT
        coalesce((SELECT json_agg(f ORDER BY f.name) FROM (SELECT DISTINCT category_slug AS slug, category_name AS name FROM sports.catalog_items ${scope}) f), '[]'::json) AS categories,
        coalesce((SELECT json_agg(f ORDER BY f.name) FROM (SELECT DISTINCT brand_slug AS slug, brand_name AS name FROM sports.catalog_items ${and} brand_slug IS NOT NULL) f), '[]'::json) AS brands,
        coalesce((SELECT json_agg(f.size_label ORDER BY length(f.size_label), f.size_label) FROM (SELECT DISTINCT size_label FROM sports.catalog_items ${scope}) f), '[]'::json) AS sizes,
        coalesce((SELECT json_agg(f.pitch ORDER BY f.pitch) FROM (SELECT DISTINCT pitch FROM sports.catalog_items ${and} nullif(pitch, '') IS NOT NULL) f), '[]'::json) AS pitches
      `, args);
      return rows[0];
    },
    async product(slug) {
      const { rows } = await db.query(`
        SELECT product_id, product_name, slug, description, category_name, category_slug, brand_name, pitch, material, manufacturing_details,
          json_agg(json_build_object('size', size_label, 'color', color_label, 'price', price_cents,
            'sale', sale_price_cents, 'available', available) ORDER BY length(size_label), size_label, color_label) AS variants,
          coalesce((SELECT json_agg(i ORDER BY i.position) FROM (
            SELECT storage_key, alt_text, position FROM sports.catalog_images WHERE product_id = v.product_id ORDER BY position LIMIT 16
          ) i), '[]'::json) AS images
        FROM sports.catalog_items v WHERE slug = $1
        GROUP BY product_id, product_name, slug, description, category_name, category_slug, brand_name, pitch, material, manufacturing_details`, [slug]);
      return rows[0] ?? null;
    },
  };
}
export { pageSize, maxPage };
