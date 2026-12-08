-- Clientes do painel a partir dos pedidos da loja.
-- A finalização gravava nome, e-mail e celular só nos dados privados do pedido (order_private_details), sem criar o
-- cliente em sports.customers nem ligar o pedido a ele: a tela Clientes do painel ficava vazia.
-- Esta migração cria a função usada pela loja a cada pedido e preenche os clientes dos pedidos já feitos.
-- Rodar uma vez no SQL Editor do Supabase (pode repetir sem efeito colateral). Aditiva: não apaga nada.
begin;

-- Um cliente por e-mail. Atualiza nome e celular com os dados do pedido mais recente e liga o pedido ao cliente.
create or replace function sports.salvar_cliente_do_pedido(p_order uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  d record;
  v_email text;
  v_id uuid;
begin
  select buyer_name, buyer_email, buyer_phone into d from sports.order_private_details where order_id = p_order;
  if not found then return null; end if;
  v_email := lower(btrim(d.buyer_email));
  if v_email = '' then return null; end if;
  -- Evita dois cadastros do mesmo e-mail quando dois pedidos chegam ao mesmo tempo.
  perform pg_advisory_xact_lock(hashtext('sports.customers:' || v_email));
  select id into v_id from sports.customers where email = v_email order by created_at, id limit 1;
  if v_id is null then
    insert into sports.customers (full_name, email, phone) values (btrim(d.buyer_name), v_email, btrim(d.buyer_phone)) returning id into v_id;
  else
    update sports.customers set full_name = btrim(d.buyer_name), phone = btrim(d.buyer_phone)
    where id = v_id and (full_name, phone) is distinct from (btrim(d.buyer_name), btrim(d.buyer_phone))
      -- só atualiza com dados do pedido mais novo desse e-mail
      and not exists (select 1 from sports.orders o2 join sports.order_private_details d2 on d2.order_id = o2.id
                      where lower(btrim(d2.buyer_email)) = v_email and o2.created_at > (select created_at from sports.orders where id = p_order));
  end if;
  update sports.orders set customer_id = v_id where id = p_order and customer_id is null;
  return v_id;
end $$;
revoke all on function sports.salvar_cliente_do_pedido(uuid) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function sports.salvar_cliente_do_pedido(uuid) from anon, authenticated; end if;
end $$;

-- Pedidos já feitos: cria/liga os clientes (do mais antigo para o mais novo, para ficar com os dados mais recentes).
do $$
declare r record;
begin
  for r in select o.id from sports.orders o join sports.order_private_details d on d.order_id = o.id
           where o.customer_id is null order by o.created_at loop
    perform sports.salvar_cliente_do_pedido(r.id);
  end loop;
end $$;

commit;
