begin;

-- Privado: nenhum perfil da API recebe acesso direto a esta tabela.
create table sports.storefront_copy (
  singleton boolean primary key default true check(singleton),
  headline text not null check(length(headline) between 1 and 72),
  subtitle text not null check(length(subtitle) between 1 and 160),
  revision integer not null default 1
);
alter table sports.storefront_copy enable row level security;
revoke all on sports.storefront_copy from public, anon, authenticated;
insert into sports.storefront_copy(headline,subtitle)
values ('O JOGO COMEÇA AQUI.','Do gramado à quadra. Encontre a chuteira certa para o seu jogo.');

create function public.sc_vitrine() returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('headline',headline,'subtitle',subtitle,'revision',revision)
 from sports.storefront_copy where singleton
$$;
revoke all on function public.sc_vitrine() from public;
grant execute on function public.sc_vitrine() to anon, authenticated;

create function public.sc_painel(acao text, dados jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  perfil sports.admin_role;
  resultado jsonb;
  pagina integer;
  atual sports.inventory%rowtype;
  variante sports.variants%rowtype;
  nome text;
  cor text;
  qtd integer;
begin
  select role into perfil from sports.admins where subject_id=auth.uid() and active;
  if perfil is null then raise insufficient_privilege using message='Acesso administrativo necessário.'; end if;
  if acao='perfil' then return to_jsonb(perfil); end if;
  if acao='integracoes' then
    if perfil <> 'superadmin' then raise insufficient_privilege using message='Acesso restrito.'; end if;
    return jsonb_build_object('autenticacao','Supabase Auth','painel','Postgres','pix','Desligado na vitrine de teste');
  end if;
  if acao in ('catalogo','pedidos') then
    pagina:=coalesce((dados->>'pagina')::integer,0);
    if pagina not between 0 and 9999 then raise exception 'Página inválida.'; end if;
  end if;
  if acao='catalogo' then
    select coalesce(jsonb_agg(to_jsonb(t)),'[]') into resultado from (
      select v.sku,p.name as nome,v.color_label as cor,v.size_label as tamanho,
             v.unlimited_stock as ilimitado,i.on_hand as estoque,i.reserved as reservado
      from sports.variants v join sports.products p on p.id=v.product_id
      left join sports.inventory i on i.variant_id=v.id
      where strpos(lower(v.sku||' '||p.name),lower(left(coalesce(dados->>'busca',''),100)))>0
      order by v.sku limit 25 offset pagina*25
    ) t;
    return resultado;
  elsif acao='pedidos' then
    select coalesce(jsonb_agg(to_jsonb(t)),'[]') into resultado from (
      select order_number::text as numero,status,total_cents as centavos,created_at as criado
      from sports.orders order by order_number desc limit 25 offset pagina*25
    ) t;
    return resultado;
  elsif acao='preparar' then
    update sports.orders set status='preparing' where order_number=(dados->>'numero')::bigint and status='confirmed';
    if not found then raise exception 'Somente pedidos confirmados podem entrar em preparação.'; end if;
  elsif acao='salvar_vitrine' then
    update sports.storefront_copy set headline=btrim(dados->>'headline'),subtitle=btrim(dados->>'subtitle'),revision=revision+1
    where singleton and revision=(dados->>'revision')::integer;
    if not found then raise exception 'A vitrine mudou. Recarregue a página.'; end if;
  elsif acao='salvar_sku' then
    select * into strict variante from sports.variants where sku=dados->>'sku' for update;
    nome:=btrim(dados->>'nome'); cor:=btrim(dados->>'cor');
    if nome is null or cor is null or length(nome) not between 1 and 150 or length(cor) not between 1 and 150 then raise exception 'Nome ou cor inválidos.'; end if;
    update sports.products set name=nome where id=variante.product_id and name=dados->>'nome_anterior';
    if not found or variante.color_label is distinct from dados->>'cor_anterior' then raise exception 'Produto alterado. Recarregue a página.'; end if;
    update sports.variants set color_label=cor where id=variante.id;
    if not variante.unlimited_stock then
      select * into strict atual from sports.inventory where variant_id=variante.id for update;
      qtd:=(dados->>'estoque')::integer;
      if qtd is null or qtd not between atual.reserved and 1000000 or atual.on_hand is distinct from (dados->>'estoque_anterior')::integer then raise exception 'Confira o saldo e as reservas e recarregue a página.'; end if;
      update sports.inventory set on_hand=qtd where variant_id=variante.id;
    end if;
  else raise exception 'Ação inválida.';
  end if;
  insert into sports.admin_audit(actor_id,action,entity_id) values(auth.uid(),acao,left(coalesce(dados->>'sku',dados->>'numero','vitrine'),128));
  return 'true'::jsonb;
end
$$;
revoke all on function public.sc_painel(text,jsonb) from public,anon;
grant execute on function public.sc_painel(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
