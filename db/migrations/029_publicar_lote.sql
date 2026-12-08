-- Publicar e voltar para rascunho vários produtos de uma vez, na tela "Editar vários produtos".
-- Substitui a função sc_editar_lote da migração 028 (mesmas ações listar/salvar) acrescentando o campo "publicar".
-- Publicar exige perfil superadmin, administrador ou gerente (como na publicação individual) e numerações ativas.
-- Rodar uma vez no SQL Editor do Supabase, depois da 028 (pode repetir sem efeito colateral). Aditiva: não apaga nada.
begin;

create or replace function public.sc_editar_lote(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  item jsonb;
  prod record;
  preco integer;
  busca text := left(btrim(coalesce(dados->>'busca', '')), 100);
  retorno jsonb;
  total integer := 0;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'estoque') then raise insufficient_privilege; end if;

  if acao = 'listar' then
    -- Até 500 produtos com os filtros da lista; preço mínimo/máximo das numerações e o maior preço promocional.
    select coalesce(jsonb_agg(to_jsonb(t) - 'id' order by t.nome, t.slug), '[]') into retorno from (
      select p.id, p.slug, p.name nome, p.description descricao, c.name categoria, b.name marca, p.published_at publicacao,
        (select i.storage_key from sports.product_images i where i.product_id = p.id order by i.position limit 1) capa,
        (select min(v.price_cents) from sports.variants v where v.product_id = p.id) preco_min,
        (select max(v.price_cents) from sports.variants v where v.product_id = p.id) preco_max,
        (select max(v.sale_price_cents) from sports.variants v where v.product_id = p.id) promocional,
        (select count(*) from sports.variants v where v.product_id = p.id)::int variantes,
        (select string_agg(distinct v.color_label, ' / ') from sports.variants v where v.product_id = p.id and coalesce(v.color_label, '') <> '') cor
      from sports.products p join sports.categories c on c.id = p.category_id left join sports.brands b on b.id = p.brand_id
      where (busca = '' or strpos(lower(p.name || ' ' || p.slug || ' ' || coalesce(b.name, '')), lower(busca)) > 0
             or exists (select 1 from sports.variants v where v.product_id = p.id and lower(v.sku) = lower(busca)))
        and (nullif(dados->>'categoria', '') is null or c.slug = dados->>'categoria')
        and (coalesce(dados->>'situacao', '') = '' or (dados->>'situacao' = 'publicado' and p.published_at is not null)
             or (dados->>'situacao' = 'rascunho' and p.published_at is null))
      order by p.name, p.slug limit 500
    ) t;
    return retorno;
  end if;

  if acao <> 'salvar' then raise exception 'Ação desconhecida.'; end if;
  if jsonb_typeof(dados->'itens') is distinct from 'array' or jsonb_array_length(dados->'itens') not between 1 and 500 then
    raise exception 'Envie entre 1 e 500 produtos por vez.';
  end if;
  if (select count(distinct x->>'slug') from jsonb_array_elements(dados->'itens') x) <> jsonb_array_length(dados->'itens') then
    raise exception 'Produto ausente ou repetido.';
  end if;

  for item in select x from jsonb_array_elements(dados->'itens') x order by x->>'slug' loop
    select p.id, p.name, p.description, p.published_at into prod from sports.products p where p.slug = item->>'slug' for update;
    if not found then raise exception 'Produto % não encontrado.', item->>'slug'; end if;
    if not (item ? 'preco_centavos' or item ? 'descricao' or item ? 'publicar') then raise exception 'Nada para salvar em %.', prod.name; end if;

    if item ? 'descricao' then
      if jsonb_typeof(item->'descricao') is distinct from 'string' or length(item->>'descricao') > 4000 then
        raise exception 'Descrição de "%" inválida (até 4.000 caracteres).', prod.name;
      end if;
      -- Proteção contra edição simultânea: o painel manda o valor que leu.
      if item ? 'descricao_anterior' and coalesce(prod.description, '') is distinct from coalesce(item->>'descricao_anterior', '') then
        raise exception '"%" mudou enquanto você editava. Recarregue e tente de novo.', prod.name;
      end if;
      update sports.products set description = item->>'descricao' where id = prod.id and description is distinct from item->>'descricao';
    end if;

    if item ? 'preco_centavos' then
      if coalesce(item->>'preco_centavos', '') !~ '^[0-9]{1,9}$' then raise exception 'Preço inválido para "%".', prod.name; end if;
      preco := (item->>'preco_centavos')::integer;
      if preco < 100 or preco > 100000000 then raise exception 'Preço inválido para "%".', prod.name; end if;
      if not exists (select 1 from sports.variants v where v.product_id = prod.id) then
        raise exception '"%" ainda não tem numerações: cadastre-as antes de definir o preço.', prod.name;
      end if;
      if exists (select 1 from sports.variants v where v.product_id = prod.id and v.sale_price_cents >= preco) then
        raise exception 'O preço de "%" precisa ser maior que o preço promocional.', prod.name;
      end if;
      if (item ? 'preco_min_anterior' and (select min(v.price_cents) from sports.variants v where v.product_id = prod.id) is distinct from (item->>'preco_min_anterior')::integer)
         or (item ? 'preco_max_anterior' and (select max(v.price_cents) from sports.variants v where v.product_id = prod.id) is distinct from (item->>'preco_max_anterior')::integer) then
        raise exception 'O preço de "%" mudou enquanto você editava. Recarregue e tente de novo.', prod.name;
      end if;
      update sports.variants set price_cents = preco where product_id = prod.id and price_cents <> preco;
    end if;

    if item ? 'publicar' then
      if jsonb_typeof(item->'publicar') is distinct from 'boolean' then raise exception 'Situação inválida para "%".', prod.name; end if;
      if perfil not in ('superadmin', 'store_admin', 'gerente') then raise exception 'Seu perfil não pode publicar ou despublicar produtos.'; end if;
      if item ? 'publicado_anterior' and (prod.published_at is not null) is distinct from (item->>'publicado_anterior')::boolean then
        raise exception '"%" mudou enquanto você editava. Recarregue e tente de novo.', prod.name;
      end if;
      if (item->>'publicar')::boolean then
        if not exists (select 1 from sports.variants v where v.product_id = prod.id and v.active) then
          raise exception '"%" não tem numerações ativas: não pode ser publicado.', prod.name;
        end if;
        update sports.products set published_at = now() where id = prod.id and (published_at is null or published_at > now());
      else
        update sports.products set published_at = null where id = prod.id and published_at is not null;
      end if;
    end if;

    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'editar_lote', left(item->>'slug', 128));
    total := total + 1;
  end loop;
  return to_jsonb(total);
end $$;
revoke all on function public.sc_editar_lote(text, jsonb) from public, anon;
grant execute on function public.sc_editar_lote(text, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
