BEGIN;

-- Only published, active SKUs; never customer information or write access.
CREATE VIEW sports.checkout_catalog WITH (security_barrier = true) AS
SELECT v.sku, v.id AS variant_id, p.slug, p.name AS product_name,
       v.size_label, v.color_label,
       coalesce(v.sale_price_cents, v.price_cents) AS unit_price_cents,
       v.unlimited_stock,
       CASE WHEN v.unlimited_stock THEN NULL
            ELSE coalesce(i.on_hand - i.reserved, 0)
       END AS available_quantity
FROM sports.variants AS v
JOIN sports.products AS p ON p.id = v.product_id
LEFT JOIN sports.inventory AS i ON i.variant_id = v.id
WHERE v.active AND p.published_at IS NOT NULL AND p.published_at <= now();

REVOKE ALL ON sports.checkout_catalog FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sports_panel_local') THEN
    GRANT USAGE ON SCHEMA sports TO sports_panel_local;
    GRANT SELECT ON sports.checkout_catalog TO sports_panel_local;
  END IF;
END $$;

COMMIT;
