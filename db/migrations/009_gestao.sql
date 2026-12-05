begin;
alter type sports.admin_role add value if not exists 'gerente';
alter type sports.admin_role add value if not exists 'atendimento';
alter type sports.admin_role add value if not exists 'marketing';
alter type sports.admin_role add value if not exists 'estoque';
alter type sports.admin_role add value if not exists 'financeiro';

create table sports.chamados (
 id bigint generated always as identity primary key,
 assunto text not null check(length(assunto) between 1 and 180),
 pedido_id uuid references sports.orders,
 estado text not null default 'Aberto' check(estado in ('Aberto','Em atendimento','Concluído')),
 criado timestamptz not null default now()
);
create table sports.campanhas (
 id bigint generated always as identity primary key,
 nome text not null check(length(nome) between 1 and 120),
 origem text not null check(length(origem) between 1 and 100),
 meio text not null check(length(meio) between 1 and 100),
 criado timestamptz not null default now()
);
alter table sports.chamados enable row level security;
alter table sports.campanhas enable row level security;
revoke all on sports.chamados,sports.campanhas from public,anon,authenticated;

alter function public.sc_painel(text,jsonb) set schema sports;
revoke all on function sports.sc_painel(text,jsonb) from public,anon,authenticated;
create function public.sc_painel(acao text,dados jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 perfil text;
 acesso text[];
 pagina integer;
 resultado jsonb;
 registro text;
 inicio date;
 fim date;
 saldo integer;
 variante uuid;
 pedido uuid;
begin
 select role::text into perfil from sports.admins where subject_id=auth.uid() and active;
 if perfil is null then raise insufficient_privilege; end if;
 acesso:=case perfil
 when 'gerente' then array['resumo','catalogo','salvar_sku','estoque','movimentos','pedidos','preparar','historico','clientes','entregas']
 when 'atendimento' then array['pedidos','historico','clientes','entregas','chamados','abrir_chamado','alterar_chamado']
 when 'marketing' then array['campanhas','criar_campanha','arquivos']
 when 'estoque' then array['catalogo','salvar_sku','estoque','movimentos']
 when 'financeiro' then array['resumo','financeiro']
 when 'superadmin' then array['integracoes','usuarios','auditoria']
 else array[]::text[] end;
 if perfil in ('superadmin','store_admin') then
  acesso:=acesso||array['resumo','catalogo','salvar_sku','estoque','movimentos','pedidos','preparar','historico','clientes','entregas','chamados','abrir_chamado','alterar_chamado','campanhas','criar_campanha','arquivos','financeiro','vitrine','salvar_vitrine'];
 end if;
 if 'catalogo'=any(acesso) then acesso:=acesso||array['criar_produto','categorias','criar_variante']; end if;
 if 'pedidos'=any(acesso) then acesso:=array_append(acesso,'detalhe_pedido'); end if;
 if acao='perfil' then return to_jsonb(perfil); end if;
 if acao='acesso' then return to_jsonb(acesso); end if;
 if acao is null or not (acao=any(acesso)) then raise insufficient_privilege; end if;
 pagina:=coalesce((dados->>'pagina')::integer,0);
 if pagina not between 0 and 9999 then raise exception 'Página inválida.'; end if;
 if acao in ('catalogo','pedidos','integracoes','salvar_vitrine','preparar','salvar_sku') then
  if acao='salvar_sku' then
   select v.id,i.on_hand into variante,saldo from sports.variants v join sports.inventory i on i.variant_id=v.id
   where v.sku=dados->>'sku' and not v.unlimited_stock for update of v,i;
  end if;
  resultado:=sports.sc_painel(acao,dados);
  if acao='salvar_sku' and saldo is not null and saldo<>(dados->>'estoque')::integer then
   insert into sports.stock_movements(variant_id,actor_id,quantity_delta,reason) values(variante,auth.uid(),(dados->>'estoque')::integer-saldo,'adjustment');
  end if;
  if acao='preparar' and not exists(select 1 from sports.order_history h join sports.orders o on o.id=h.order_id where o.order_number=(dados->>'numero')::bigint and h.status='preparing') then
   insert into sports.order_history(order_id,status,actor_id) select id,'preparing',auth.uid() from sports.orders where order_number=(dados->>'numero')::bigint;
  end if;
  return resultado;
 end if;
 if acao='resumo' then
  fim:=coalesce((dados->>'fim')::date,(now() at time zone 'America/Sao_Paulo')::date);
  inicio:=coalesce((dados->>'inicio')::date,fim-29);
  if fim<inicio or fim-inicio>366 then raise exception 'Selecione até 367 dias consecutivos.'; end if;
  return jsonb_build_object('inicio',inicio,'fim',fim,
   'pedidos',(select count(*) from sports.orders where created_at >= (inicio::timestamp at time zone 'America/Sao_Paulo') and created_at < ((fim+1)::timestamp at time zone 'America/Sao_Paulo')),
   'pagos',(select count(distinct order_id) from sports.payments where status='paid' and (paid_at at time zone 'America/Sao_Paulo')::date between inicio and fim),
   'recebido',(select coalesce(sum(amount_cents),0) from sports.payments where status='paid' and (paid_at at time zone 'America/Sao_Paulo')::date between inicio and fim));
 end if;
 if acao='categorias' then
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'nome',name) order by name),'[]') into resultado from sports.categories;
 elsif acao='criar_produto' then
  if coalesce(length(btrim(dados->>'nome')),0) not between 1 and 150 or length(dados->>'slug')>150 then raise exception 'Confira o nome e o identificador.'; end if;
  insert into sports.products(name,slug,description,category_id)
  values(btrim(dados->>'nome'),dados->>'slug',left(coalesce(dados->>'descricao',''),4000),(dados->>'categoria')::uuid)
  returning slug into registro;
 elsif acao='criar_variante' then
  if coalesce(length(btrim(dados->>'sku')),0) not between 1 and 128 or coalesce(length(btrim(dados->>'tamanho')),0) not between 1 and 32 or coalesce(length(btrim(dados->>'cor')),0) not between 1 and 150 then raise exception 'Confira o SKU, tamanho e cor.'; end if;
  insert into sports.variants(product_id,sku,size_label,color_label,price_cents)
  values((select id from sports.products where slug=dados->>'slug'),btrim(dados->>'sku'),btrim(dados->>'tamanho'),btrim(dados->>'cor'),(dados->>'centavos')::int)
  returning id,sku into variante,registro;
  saldo:=(dados->>'saldo')::int;
  insert into sports.inventory(variant_id,on_hand) values(variante,saldo);
  if saldo>0 then insert into sports.stock_movements(variant_id,actor_id,quantity_delta,reason) values(variante,auth.uid(),saldo,'receipt'); end if;
 elsif acao='detalhe_pedido' then
  select jsonb_build_object('numero',o.order_number,'status',o.status,'subtotal',o.subtotal_cents,'frete',o.shipping_cents,'desconto',o.discount_cents,'total',o.total_cents,
   'itens',(select coalesce(jsonb_agg(jsonb_build_object('nome',product_snapshot,'sku',sku_snapshot,'tamanho',size_snapshot,'cor',color_snapshot,'quantidade',quantity,'unitario',unit_price_cents) order by sku_snapshot),'[]') from sports.order_items where order_id=o.id))
  into resultado from sports.orders o where o.order_number=(dados->>'numero')::bigint;
  if not found then raise exception 'Pedido não encontrado.'; end if;
 elsif acao='estoque' then
  select coalesce(jsonb_agg(to_jsonb(linha)),'[]') into resultado from (
   select v.sku, p.name produto, v.size_label tamanho, i.on_hand saldo, i.reserved reservado, i.on_hand-i.reserved disponivel, i.low_threshold alerta from sports.inventory i join sports.variants v on v.id=i.variant_id join sports.products p on p.id=v.product_id order by disponivel,v.sku
   limit 25 offset pagina*25
  ) linha;
elsif acao='movimentos' then
  select coalesce(jsonb_agg(to_jsonb(linha)),'[]') into resultado from (
   select v.sku, m.reason motivo,m.quantity_delta quantidade,m.created_at data from sports.stock_movements m join sports.variants v on v.id=m.variant_id order by m.id desc
   limit 25 offset pagina*25
  ) linha;
elsif acao='clientes' then
  select coalesce(jsonb_agg(to_jsonb(linha)),'[]') into resultado from (
   select c.full_name nome,c.email,c.phone telefone,count(o.id) pedidos,c.created_at cadastro from sports.customers c left join sports.orders o on o.customer_id=c.id group by c.id order by c.created_at desc,c.id
   limit 25 offset pagina*25
  ) linha;
elsif acao='entregas' then
  select coalesce(jsonb_agg(to_jsonb(linha)),'[]') into resultado from (
   select o.order_number pedido,s.carrier transportadora,s.service_label servico,s.tracking_code rastreio,s.shipped_at envio,o.status from sports.shipments s join sports.orders o on o.id=s.order_id order by o.order_number desc
   limit 25 offset pagina*25
  ) linha;
elsif acao='historico' then
  select coalesce(jsonb_agg(to_jsonb(linha)),'[]') into resultado from (
   select o.order_number pedido,h.status,h.created_at data from sports.order_history h join sports.orders o on o.id=h.order_id order by h.id desc
   limit 25 offset pagina*25
  ) linha;
elsif acao='financeiro' then
  select coalesce(jsonb_agg(to_jsonb(linha)),'[]') into resultado from (
   select o.order_number pedido,p.provider provedor,p.status,p.amount_cents valor_centavos,p.created_at criado,p.paid_at pago from sports.payments p join sports.orders o on o.id=p.order_id order by p.created_at desc,p.id
   limit 25 offset pagina*25
  ) linha;
elsif acao='arquivos' then
  select coalesce(jsonb_agg(to_jsonb(linha)),'[]') into resultado from (
   select p.name produto,i.storage_key arquivo,i.alt_text descricao,i.position posicao from sports.product_images i join sports.products p on p.id=i.product_id order by p.name,p.id,i.position
   limit 25 offset pagina*25
  ) linha;
elsif acao='usuarios' then
  select coalesce(jsonb_agg(to_jsonb(linha)),'[]') into resultado from (
   select a.subject_id usuario,a.role perfil,a.active ativo,a.created_at cadastro from sports.admins a order by a.created_at desc,a.subject_id
   limit 25 offset pagina*25
  ) linha;
elsif acao='auditoria' then
  select coalesce(jsonb_agg(to_jsonb(linha)),'[]') into resultado from (
   select a.action acao,a.entity_id registro,a.actor_id responsavel,a.created_at data from sports.admin_audit a order by a.id desc
   limit 25 offset pagina*25
  ) linha;
elsif acao='chamados' then
  select coalesce(jsonb_agg(to_jsonb(linha)),'[]') into resultado from (
   select t.id,t.assunto,o.order_number pedido,t.estado,t.criado from sports.chamados t left join sports.orders o on o.id=t.pedido_id order by t.id desc
   limit 25 offset pagina*25
  ) linha;
elsif acao='campanhas' then
  select coalesce(jsonb_agg(to_jsonb(linha)),'[]') into resultado from (
   select id,nome,origem,meio,criado from sports.campanhas order by id desc
   limit 25 offset pagina*25
  ) linha;
 elsif acao='abrir_chamado' then
  if nullif(dados->>'pedido','') is not null then
   select id into pedido from sports.orders where order_number=(dados->>'pedido')::bigint;
   if pedido is null then raise exception 'Pedido não encontrado.'; end if;
  end if;
  insert into sports.chamados(assunto,pedido_id) values(btrim(dados->>'assunto'),pedido) returning id::text into registro;
 elsif acao='alterar_chamado' then
  update sports.chamados set estado=dados->>'estado' where id=(dados->>'id')::bigint and estado=dados->>'anterior' returning id::text into registro;
  if not found then raise exception 'Chamado alterado. Recarregue a lista.'; end if;
 elsif acao='criar_campanha' then
  insert into sports.campanhas(nome,origem,meio) values(btrim(dados->>'nome'),btrim(dados->>'origem'),btrim(dados->>'meio')) returning id::text into registro;
 else raise exception 'Ação inválida.';
 end if;
 if registro is not null then
  insert into sports.admin_audit(actor_id,action,entity_id) values(auth.uid(),acao,registro);
  return 'true'::jsonb;
 end if;
 return resultado;
end $$;
revoke all on function public.sc_painel(text,jsonb) from public,anon;
grant execute on function public.sc_painel(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
