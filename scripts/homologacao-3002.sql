-- Executar uma vez com uma conta autorizada, após as migrações 004 a 007.
BEGIN;
WITH categoria AS (
  INSERT INTO sports.categories(slug,name)
  VALUES ('homologacao-previa-3002','Homologação da prévia 3002') RETURNING id
), produto AS (
  INSERT INTO sports.products(category_id,slug,name,published_at)
  SELECT id,'teste-previa-3002-br36','Chuteira de teste 3002',now() FROM categoria RETURNING id
), variante AS (
  INSERT INTO sports.variants(product_id,sku,size_label,color_label,price_cents,active,unlimited_stock)
  SELECT id,'PREVIA-3002-BR36','36','Laranja',14900,true,false FROM produto RETURNING id
)
INSERT INTO sports.inventory(variant_id,on_hand,reserved) SELECT id,3,0 FROM variante;
GRANT SELECT ON sports.admin_catalog_products TO sports_panel_local;
COMMIT;
