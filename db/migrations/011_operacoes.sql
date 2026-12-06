begin;
create function public.sc_operacao(acao text, dados jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 perfil text;
 retorno jsonb;
 entidade text;
 usuario uuid;
 item jsonb;
 linha record;
 preco integer;
 quantidade integer;
 total integer:=0;
 pagina integer:=coalesce((dados->>'pagina')::integer,0);
 busca text:=left(btrim(coalesce(dados->>'busca','')),100);
begin
 select role::text into perfil from sports.admins where active and subject_id=auth.uid();
 if perfil is null then raise insufficient_privilege; end if;
 if pagina not between 0 and 9999 then raise exception 'Página inválida.'; end if;
 case acao
 when 'acesso_usuario' then
  if perfil<>'superadmin' then raise insufficient_privilege; end if;
  if coalesce(dados->>'perfil','') not in ('store_admin','gerente','atendimento','marketing','estoque','financeiro') or jsonb_typeof(dados->'ativo') is distinct from 'boolean' then raise exception 'Perfil ou situação inválida.'; end if;
  select id into usuario from auth.users where lower(email)=lower(btrim(dados->>'email')) and email_confirmed_at is not null;
  if usuario is null or usuario=auth.uid() then raise exception 'Informe outra conta confirmada da loja.'; end if;
  insert into sports.admins(subject_id,role,active) values(usuario,(dados->>'perfil')::sports.admin_role,(dados->>'ativo')::boolean)
  on conflict(subject_id) do update set role=excluded.role,active=excluded.active where sports.admins.role<>'superadmin'
  returning subject_id::text into entidade;
  if entidade is null then raise exception 'Conta de superadministrador protegida.'; end if;
 when 'variantes_csv' then
  if perfil not in ('superadmin','store_admin','gerente','estoque') then raise insufficient_privilege; end if;
  select coalesce(jsonb_agg(to_jsonb(t)),'[]') into retorno from (
   select v.sku,p.slug produto,v.size_label tamanho,v.color_label cor,v.price_cents preco_centavos,i.on_hand saldo,i.reserved reservado,v.unlimited_stock ilimitado
   from sports.variants v join sports.products p on p.id=v.product_id left join sports.inventory i on i.variant_id=v.id
   order by v.sku limit 100 offset pagina*100
  )t;
 when 'importar_saldos' then
  if perfil not in ('superadmin','store_admin','gerente','estoque') then raise insufficient_privilege; end if;
  if jsonb_typeof(dados->'itens') is distinct from 'array' then raise exception 'Arquivo inválido.'; end if;
  if jsonb_array_length(dados->'itens') not between 1 and 500 then raise exception 'Importe entre 1 e 500 SKUs por vez.'; end if;
  if (select count(distinct v->>'sku') from jsonb_array_elements(dados->'itens') v)<>jsonb_array_length(dados->'itens') then raise exception 'O arquivo contém SKU ausente ou duplicado.'; end if;
  for item in select v from jsonb_array_elements(dados->'itens') v order by v->>'sku' loop
   select v.id,v.price_cents,v.sale_price_cents,i.on_hand,i.reserved into linha
   from sports.variants v join sports.inventory i on i.variant_id=v.id
   where v.sku=item->>'sku' and not v.unlimited_stock for update of v,i;
   if not found or linha.price_cents is distinct from (item->>'preco_anterior')::int or linha.on_hand is distinct from (item->>'saldo_anterior')::int then raise exception 'SKU indisponível ou alterado. Gere outra prévia.'; end if;
   preco:=(item->>'preco_centavos')::int; quantidade:=(item->>'saldo')::int;
   if preco is null or preco<=0 or preco<=linha.sale_price_cents or quantidade is null or quantidade not between linha.reserved and 1000000 then raise exception 'Preço ou saldo inválido para o SKU %.',item->>'sku'; end if;
   if preco<>linha.price_cents then update sports.variants set price_cents=preco where id=linha.id; end if;
   if quantidade<>linha.on_hand then
    update sports.inventory set on_hand=quantidade where variant_id=linha.id;
    insert into sports.stock_movements(variant_id,actor_id,quantity_delta,reason) values(linha.id,auth.uid(),quantidade-linha.on_hand,'adjustment');
   end if;
   insert into sports.admin_audit(actor_id,action,entity_id) values(auth.uid(),'importar_saldo_preco',item->>'sku');
   total:=total+1;
  end loop;
  return to_jsonb(total);
 when 'produtos' then
  if perfil not in ('superadmin','store_admin','gerente','estoque') then raise insufficient_privilege; end if;
  select coalesce(jsonb_agg(to_jsonb(t)),'[]') into retorno from (
   select p.slug,p.name nome,p.description descricao,c.name categoria,p.published_at publicacao,
    (select count(*) from sports.variants v where v.product_id=p.id) variantes
   from sports.products p join sports.categories c on c.id=p.category_id
   where strpos(lower(p.name||' '||p.slug),lower(busca))>0 order by p.name,p.slug limit 25 offset pagina*25
  ) t;
 when 'editar_produto' then
  if perfil not in ('superadmin','store_admin','gerente','estoque') then raise insufficient_privilege; end if;
  if coalesce(length(btrim(dados->>'nome')),0) not between 1 and 150 or length(dados->>'descricao')>4000 then raise exception 'Confira o nome e a descrição.'; end if;
  update sports.products set name=btrim(dados->>'nome'),description=coalesce(dados->>'descricao','')
   where slug=dados->>'slug' and name=dados->>'nome_anterior' and description=dados->>'descricao_anterior' returning slug into entidade;
  if not found then raise exception 'O produto mudou. Atualize a lista.'; end if;
 when 'publicacao' then
  if perfil not in ('superadmin','store_admin','gerente') then raise insufficient_privilege; end if;
  if jsonb_typeof(dados->'publicar') is distinct from 'boolean' then raise exception 'Situação inválida.'; end if;
  update sports.products p set published_at=case when (dados->>'publicar')::boolean then now() end
   where p.slug=dados->>'slug' and p.published_at is not distinct from (dados->>'anterior')::timestamptz
   and (not (dados->>'publicar')::boolean or exists(select 1 from sports.variants v where v.product_id=p.id and v.active))
   returning slug into entidade;
  if not found then raise exception 'Confira as variantes ativas e atualize a lista.'; end if;
 when 'pedidos' then
  if perfil not in ('superadmin','store_admin','gerente','atendimento') then raise insufficient_privilege; end if;
  select coalesce(jsonb_agg(to_jsonb(t)),'[]') into retorno from (
   select o.order_number::text numero,o.status,o.total_cents centavos,o.created_at criado,
    coalesce(d.buyer_name,c.full_name) cliente,s.tracking_code rastreio
   from sports.orders o left join sports.order_private_details d on d.order_id=o.id left join sports.customers c on c.id=o.customer_id left join sports.shipments s on s.order_id=o.id
   where (busca='' or strpos(lower(concat_ws(' ',o.order_number,d.buyer_name,c.full_name,s.tracking_code)),lower(busca))>0)
   and (nullif(dados->>'estado','') is null or o.status::text=dados->>'estado')
   order by o.order_number desc limit 25 offset pagina*25
  )t;
 when 'saude' then
  if perfil<>'superadmin' then raise insufficient_privilege; end if;
  select jsonb_build_object('verificado',now(),'banco',current_database(),
   'produtos',(select count(*) from sports.products),'variantes',(select count(*) from sports.variants),'pedidos',(select count(*) from sports.orders),
   'chamados',(select count(*) from sports.chamados),'campanhas',(select count(*) from sports.campanhas)) into retorno;
 else raise insufficient_privilege;
 end case;
 if entidade is not null then
  insert into sports.admin_audit(actor_id,action,entity_id) values(auth.uid(),acao||case when acao='acesso_usuario' then '.'||(dados->>'perfil')||'.'||(dados->>'ativo') else '' end,entidade);
  return 'true'::jsonb;
 end if;
 return retorno;
end $$;
revoke all on function public.sc_operacao(text,jsonb) from public,anon;
grant execute on function public.sc_operacao(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
