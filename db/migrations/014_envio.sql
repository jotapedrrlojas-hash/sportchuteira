-- Envio do pedido pelo painel: transportadora + código de rastreio reais e avanço do status.
-- Cada passo grava order_history (o que o cliente vê no rastreio) e admin_audit (quem fez).
-- Não cria movimentações da transportadora: só o que a loja de fato registrou.
begin;
create or replace function public.sc_envio(acao text, dados jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 perfil text;
 pedido record;
 transportadora text:=btrim(coalesce(dados->>'transportadora',''));
 codigo text:=upper(btrim(coalesce(dados->>'codigo','')));
 novo sports.order_status;
begin
 select role::text into perfil from sports.admins where active and subject_id=auth.uid();
 if perfil is null or perfil not in ('superadmin','store_admin','gerente','atendimento') then raise insufficient_privilege; end if;
 if coalesce(dados->>'numero','') !~ '^[1-9][0-9]{0,17}$' then raise exception 'Número do pedido inválido.'; end if;
 select o.id,o.status,o.shipping_cents into pedido from sports.orders o where o.order_number=(dados->>'numero')::bigint for update;
 if not found then raise exception 'Pedido não encontrado.'; end if;
 case acao
 when 'enviar' then
  if transportadora !~ '^[[:alnum:] .&''()_-]{2,80}$' then raise exception 'Informe o nome da transportadora.'; end if;
  if codigo !~ '^[A-Z0-9][A-Z0-9-]{2,63}$' then raise exception 'Código de rastreio inválido (letras, números e hífen).'; end if;
  if pedido.status not in ('confirmed','preparing','shipped') then raise exception 'Só pedidos pagos e ainda não entregues podem ser enviados.'; end if;
  insert into sports.shipments(order_id,service_label,carrier,estimated_business_days,tracking_code,shipped_at)
   values(pedido.id,case when pedido.shipping_cents>0 then 'Frete expresso' else 'Frete grátis' end,transportadora,
          case when pedido.shipping_cents>0 then 3 else 10 end,codigo,now())
   on conflict(order_id) do update set carrier=excluded.carrier,tracking_code=excluded.tracking_code,
          shipped_at=coalesce(sports.shipments.shipped_at,excluded.shipped_at);
  novo:='shipped';
 when 'em_transito' then
  if pedido.status not in ('shipped','in_transit') then raise exception 'Registre o envio antes.'; end if;
  novo:='in_transit';
 when 'entregue' then
  if pedido.status not in ('shipped','in_transit','delivered') then raise exception 'Registre o envio antes.'; end if;
  novo:='delivered';
 else raise exception 'Ação inválida.';
 end case;
 if pedido.status<>novo then
  update sports.orders set status=novo where id=pedido.id;
  insert into sports.order_history(order_id,status,actor_id) values(pedido.id,novo,auth.uid());
 end if;
 insert into sports.admin_audit(actor_id,action,entity_id) values(auth.uid(),'envio.'||acao,dados->>'numero');
 return 'true'::jsonb;
end $$;
revoke all on function public.sc_envio(text,jsonb) from public,anon;
grant execute on function public.sc_envio(text,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
