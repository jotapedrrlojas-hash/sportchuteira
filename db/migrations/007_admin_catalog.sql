BEGIN;

-- Optional administrative listing surface, not part of the public catalog.
-- Deployment must explicitly choose a dedicated server role; nothing is granted here.
CREATE VIEW sports.admin_catalog_products WITH (security_barrier = true) AS
SELECT p.slug, p.name AS product_name, c.name AS category_name,
       CASE WHEN p.published_at IS NULL THEN 'draft'
            WHEN p.published_at > now() THEN 'scheduled' ELSE 'published' END AS state,
       CASE WHEN v.active_count = 0 THEN 'empty'
            WHEN v.unlimited_count = v.active_count THEN 'unlimited'
            WHEN v.unlimited_count = 0 THEN 'finite'
            ELSE 'mixed' END AS stock_mode,
       v.variant_count, v.active_count, p.created_at
FROM sports.products p
JOIN sports.categories c ON c.id = p.category_id
CROSS JOIN LATERAL (
  SELECT count(*)::int AS variant_count,
         count(*) FILTER (WHERE active)::int AS active_count,
         count(*) FILTER (WHERE active AND unlimited_stock)::int AS unlimited_count
  FROM sports.variants WHERE product_id = p.id
) v;

REVOKE ALL ON sports.admin_catalog_products FROM PUBLIC;

COMMIT;
