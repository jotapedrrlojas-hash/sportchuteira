-- Aba "Chuteiras" só com chuteiras: bolas, bolsas, garrafas e acessórios cadastrados por engano em
-- Campo / Society / Futsal / Trava mista (ex.: importação de pastas) passam para a categoria certa.
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–029 (pode repetir sem efeito colateral).
--
-- Segura: não apaga produto, categoria, foto, preço, estoque nem pedido. Só troca a categoria (category_id)
-- de produtos cujo NOME começa claramente com um tipo que não é chuteira ("Bola de Futebol…", "Garrafa…",
-- "Mala…", "Meião…" etc.) e que hoje estão numa categoria do departamento Chuteiras.
-- O endereço do produto (slug) e o agrupamento de cores (model_key) não mudam: links antigos continuam valendo.
-- Chuteiras nunca são tocadas: o nome precisa começar com uma das palavras abaixo.
begin;

-- Categorias de destino (as mesmas da migração 020), no departamento certo mesmo se já existiam antes dela.
insert into sports.categories (slug, name, department, position, short_name) values
  ('bola-campo', 'Bolas de campo', 'bolas', 110, 'Campo'),
  ('bola-society', 'Bolas de society', 'bolas', 120, 'Society'),
  ('bola-futsal', 'Bolas de futsal', 'bolas', 130, 'Futsal'),
  ('bola-treino', 'Bolas de treino', 'bolas', 140, 'Treino'),
  ('bolsas-mochilas', 'Bolsas e mochilas', 'bolsas', 200, null),
  ('garrafas-hidratacao', 'Garrafas e hidratação', 'garrafas', 300, null),
  ('acessorios', 'Acessórios', 'acessorios', 400, null)
on conflict (slug) do nothing;
update sports.categories set department = case
    when slug like 'bola-%' then 'bolas' when slug = 'bolsas-mochilas' then 'bolsas'
    when slug = 'garrafas-hidratacao' then 'garrafas' else 'acessorios' end
  where slug in ('bola-campo', 'bola-society', 'bola-futsal', 'bola-treino', 'bolsas-mochilas', 'garrafas-hidratacao', 'acessorios')
    and department = 'chuteiras';

-- Regras na ordem (a primeira que casar vale). Nome comparado em minúsculas e sem acento, só no começo.
create temporary table _destino (ordem int, padrao text, categoria text) on commit drop;
insert into _destino values
  (10, '^bola (de futebol )?society( |$)', 'bola-society'),
  (20, '^bola (de )?futsal( |$)', 'bola-futsal'),
  (30, '^bola (de futebol |de campo )?.*( train| treino)( |$)', 'bola-treino'),
  (40, '^bola( |$)', 'bola-campo'),
  (50, '^(bolsa|mala|mochila|sacola|porta[- ]chuteira)( |$)', 'bolsas-mochilas'),
  (60, '^(garrafa|squeeze|cantil|coqueteleira)( |$)', 'garrafas-hidratacao'),
  (70, '^(barreira|bomba de ar|bracadeira|caneleira|cinto de treino|colete|cone|cones|escada de agilidade|kit|luva de goleiro|massageador|meia|meiao|meias|rede|rolo de massagem|cotoveleira|joelheira|tornozeleira|apito|bandagem|faixa|munhequeira|toalha)( |$)', 'acessorios');

with alvo as (
  select distinct on (p.id) p.id, dest.id as categoria
  from sports.products p
  join sports.categories atual on atual.id = p.category_id and atual.department = 'chuteiras'
  join _destino d on lower(translate(btrim(p.name), 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ',
                                     'AAAAAEEEEIIIIOOOOOUUUUCNaaaaaeeeeiiiiooooouuuucn')) ~ d.padrao
  join sports.categories dest on dest.slug = d.categoria
  order by p.id, d.ordem
)
update sports.products p set category_id = alvo.categoria from alvo where p.id = alvo.id;

-- =============================================================== NUMERAÇÃO 32–46 FORA DAS CHUTEIRAS
-- Bolas, garrafas, bolsas e acessórios importados como chuteira ganharam as 15 numerações (32 a 46).
-- Para cada produto + cor fora do departamento Chuteiras em que TODAS as opções ativas são numeração de
-- chuteira (e são pelo menos 5, o padrão da importação), fica uma opção só, "Único":
--   * a opção mantida é a usada como brinde em campanha (se houver) ou a de menor numeração;
--   * as demais são DESATIVADAS (não apagadas: pedidos antigos continuam apontando para elas);
--   * o saldo livre das desativadas passa para a mantida (o reservado por pedidos em aberto fica onde está);
--   * se alguma era "estoque ilimitado", a mantida também fica.
-- Pedidos antigos não mudam: guardam a numeração no próprio item (size_snapshot).
create temporary table _grupo on commit drop as
select v.product_id, v.color_label,
  (array_agg(v.id order by (exists (select 1 from sports.campaigns c where c.gift_variant_id = v.id)) desc, case when v.size_label ~ '^[0-9]{1,3}$' then v.size_label::int end, v.sku))[1] as manter,
  bool_or(v.unlimited_stock) as ilimitado
from sports.variants v
join sports.products p on p.id = v.product_id
join sports.categories c on c.id = p.category_id and c.department <> 'chuteiras'
where v.active
group by v.product_id, v.color_label
having count(*) >= 5 and bool_and(v.size_label ~ '^(3[2-9]|4[0-6])$')
  and not exists (select 1 from sports.variants u where u.product_id = v.product_id and u.color_label = v.color_label and u.size_label = 'Único');

create temporary table _sai on commit drop as
select v.id, g.manter from sports.variants v join _grupo g on g.product_id = v.product_id and g.color_label = v.color_label
where v.active and v.id <> g.manter;

-- Saldo livre das que saem vai para a mantida (cria a linha de estoque se ela não tinha).
insert into sports.inventory (variant_id, on_hand)
select g.manter, 0 from _grupo g where not exists (select 1 from sports.inventory i where i.variant_id = g.manter);
update sports.inventory i set on_hand = i.on_hand + s.livre
from (select s.manter, sum(greatest(i2.on_hand - i2.reserved, 0))::int as livre
      from _sai s join sports.inventory i2 on i2.variant_id = s.id group by s.manter) s
where i.variant_id = s.manter and s.livre > 0;
update sports.inventory i set on_hand = i.reserved from _sai s where i.variant_id = s.id and i.on_hand > i.reserved;

update sports.variants v set active = false from _sai s where v.id = s.id;
update sports.variants v set size_label = 'Único', unlimited_stock = g.ilimitado from _grupo g where v.id = g.manter;

commit;
