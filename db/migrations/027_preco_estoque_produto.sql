-- Preço e estoque de qualquer numeração pelo painel, inclusive as "sob encomenda" (estoque ilimitado).
-- Antes, numerações com estoque ilimitado (todo o catálogo importado) não tinham preço editável e não podiam passar
-- a ter estoque controlado. Agora a aba "Numerações e preços" do produto edita preço, modo de estoque e saldo,
-- e a importação CSV também muda o preço das numerações ilimitadas.
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações anteriores (pode repetir sem efeito colateral).
-- Aditiva: não apaga nada; cada mudança de saldo gera movimentação de estoque e auditoria.
begin;

create or replace function public.sc_estoque_produto(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  item jsonb;
  linha record;
  preco integer;
  saldo integer;
  ilimitado boolean;
  em_maos integer;
  reservado integer;
  total integer := 0;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'estoque') then raise insufficient_privilege; end if;
  if acao not in ('salvar', 'precos') then raise exception 'Ação desconhecida.'; end if;
  if jsonb_typeof(dados->'itens') is distinct from 'array' or jsonb_array_length(dados->'itens') not between 1 and 500 then
    raise exception 'Envie entre 1 e 500 numerações por vez.';
  end if;
  if (select count(distinct x->>'sku') from jsonb_array_elements(dados->'itens') x) <> jsonb_array_length(dados->'itens') then
    raise exception 'SKU ausente ou repetido.';
  end if;

  for item in select x from jsonb_array_elements(dados->'itens') x order by x->>'sku' loop
    -- salvar: numerações de um produto (aba do produto); precos: só preço de numerações ilimitadas (importação CSV).
    select v.id, v.price_cents, v.sale_price_cents, v.unlimited_stock into linha
    from sports.variants v join sports.products p on p.id = v.product_id
    where v.sku = item->>'sku' and (acao = 'precos' or p.slug = dados->>'slug')
    for update of v;
    if not found then raise exception 'SKU % não encontrado neste produto.', item->>'sku'; end if;

    if coalesce(item->>'preco_centavos', '') !~ '^[0-9]{1,9}$' then raise exception 'Preço inválido para o SKU %.', item->>'sku'; end if;
    preco := (item->>'preco_centavos')::integer;
    if preco < 100 or preco > 100000000 or preco <= coalesce(linha.sale_price_cents, 0) then
      raise exception 'Preço inválido para o SKU % (precisa ser maior que o preço promocional).', item->>'sku';
    end if;
    -- Proteção contra edição simultânea: o painel manda o valor que leu.
    if item ? 'preco_anterior' and linha.price_cents is distinct from (item->>'preco_anterior')::integer then
      raise exception 'O SKU % mudou enquanto você editava. Recarregue e tente de novo.', item->>'sku';
    end if;

    if acao = 'precos' then
      if not linha.unlimited_stock then raise exception 'O SKU % tem estoque controlado: use as colunas de saldo.', item->>'sku'; end if;
      update sports.variants set price_cents = preco where id = linha.id and price_cents <> preco;
      insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'importar_preco', left(item->>'sku', 128));
      total := total + 1;
      continue;
    end if;

    if jsonb_typeof(item->'ilimitado') is distinct from 'boolean' then raise exception 'Informe o tipo de estoque do SKU %.', item->>'sku'; end if;
    ilimitado := (item->>'ilimitado')::boolean;
    if item ? 'ilimitado_anterior' and linha.unlimited_stock is distinct from (item->>'ilimitado_anterior')::boolean then
      raise exception 'O SKU % mudou enquanto você editava. Recarregue e tente de novo.', item->>'sku';
    end if;
    update sports.variants set price_cents = preco, unlimited_stock = ilimitado
      where id = linha.id and (price_cents <> preco or unlimited_stock <> ilimitado);

    if not ilimitado then
      if coalesce(item->>'saldo', '') !~ '^[0-9]{1,7}$' then raise exception 'Saldo inválido para o SKU %.', item->>'sku'; end if;
      saldo := (item->>'saldo')::integer;
      if saldo > 1000000 then raise exception 'Saldo inválido para o SKU %.', item->>'sku'; end if;
      select i.on_hand, i.reserved into em_maos, reservado
      from sports.inventory i where i.variant_id = linha.id for update;
      if not found then
        insert into sports.inventory (variant_id, on_hand, reserved) values (linha.id, saldo, 0);
        if saldo > 0 then
          insert into sports.stock_movements (variant_id, actor_id, quantity_delta, reason) values (linha.id, auth.uid(), saldo, 'adjustment');
        end if;
      else
        if item ? 'saldo_anterior' and jsonb_typeof(item->'saldo_anterior') = 'number' and em_maos <> (item->>'saldo_anterior')::integer then
          raise exception 'O saldo do SKU % mudou enquanto você editava. Recarregue e tente de novo.', item->>'sku';
        end if;
        if saldo < reservado then
          raise exception 'O saldo do SKU % não pode ficar abaixo do reservado (%).', item->>'sku', reservado;
        end if;
        if saldo <> em_maos then
          update sports.inventory set on_hand = saldo where variant_id = linha.id;
          insert into sports.stock_movements (variant_id, actor_id, quantity_delta, reason) values (linha.id, auth.uid(), saldo - em_maos, 'adjustment');
        end if;
      end if;
    end if;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'estoque_preco', left(item->>'sku', 128));
    total := total + 1;
  end loop;
  return to_jsonb(total);
end $$;
revoke all on function public.sc_estoque_produto(text, jsonb) from public, anon;
grant execute on function public.sc_estoque_produto(text, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
