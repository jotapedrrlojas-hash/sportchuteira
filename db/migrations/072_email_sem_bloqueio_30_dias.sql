-- Recuperação por e-mail: a mesma pessoa pode receber campanhas diferentes, mesmo com menos de 30 dias entre elas.
-- Rodar uma vez no SQL Editor do Supabase, depois da 059 (pode repetir sem efeito colateral).
-- Reversível: db/reverter/072_email_sem_bloqueio_30_dias_down.sql. Só troca duas funções: não apaga nem muda dados.
-- Se a 059 for rodada de novo depois desta, o bloqueio de 30 dias volta: rode a 072 outra vez.
--
-- * sports.email_contatos: igual à da 059, sem o motivo 'ja_recebeu' (recebeu há menos de 30 dias).
-- * sports.email_reservar: igual à da 059, e 'ja_recebeu' passa a valer para a mesma campanha (sempre) e para o mesmo
--   assunto e mensagem nas últimas 24 horas. Antes, quem impedia essa repetição era o bloqueio de 30 dias.
-- Continuam iguais: aceite, descadastro, compra, lead descartado, e-mail inválido e o limite de envios em 24 horas.
begin;

create or replace function sports.email_contatos(p_email text default null)
returns table (email text, lead_id bigint, nome text, origem text, criado_em timestamptz,
  aceite_em timestamptz, aceite_origem text, aceite_pagina text, aceite_texto text, motivos text[])
language sql stable security definer set search_path = '' as $$
  with pares as (
    select l.email, l.id from sports.leads l where l.email is not null and (p_email is null or l.email = p_email)
    union
    select a.email, a.lead_id from sports.email_aceites a where p_email is null or a.email = p_email
  ), base as (
    select p.email, max(p.id) filter (where l.email = p.email) dono, max(p.id) algum,
      bool_or(l.status = 'cliente') cliente, bool_or(l.status = 'descartado') descartado,
      array_remove(array_agg(sports.email_celular(l.whatsapp)), null) celulares
    from pares p left join sports.leads l on l.id = p.id group by p.email
  ), pedidos as (
    select o.id, o.customer_id from sports.orders o
    where o.status in ('confirmed', 'preparing', 'shipped', 'in_transit', 'delivered', 'refunded')
      or exists (select 1 from sports.payments g where g.order_id = o.id and (g.status in ('paid', 'refunded') or g.paid_at is not null))
  ), compradores as materialized (
    select lower(btrim(d.buyer_email)) email, sports.email_celular(d.buyer_phone) celular
      from pedidos o join sports.order_private_details d on d.order_id = o.id
    union select lower(btrim(c.email)), sports.email_celular(c.phone) from pedidos o join sports.customers c on c.id = o.customer_id
    union select lower(btrim(x.payer_email)), null from sports.pix_avulso x where x.status in ('paid', 'refunded') or x.paid_at is not null
  )
  select b.email, coalesce(b.dono, b.algum), l.nome, l.origem, l.criado_em, a.aceito_em, a.origem, a.pagina, a.texto,
    array_remove(array[
      case when a.id is null then 'sem_aceite' end,
      case when exists (select 1 from sports.email_descadastros s where s.email = b.email) then 'descadastrado' end,
      case when coalesce(b.cliente, false) or exists (select 1 from compradores c where c.email = b.email)
        or exists (select 1 from compradores c where c.celular = any (b.celulares)) then 'ja_comprou' end,
      case when coalesce(b.descartado, false) then 'descartado' end,
      case when b.email !~ '^[a-z0-9._%+-]{1,64}@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}$' then 'email_invalido' end
    ], null)
  from base b
  left join sports.leads l on l.id = coalesce(b.dono, b.algum)
  left join lateral (select * from sports.email_aceites x where x.email = b.email order by x.aceito_em desc, x.id desc limit 1) a on true
$$;

create or replace function sports.email_reservar(p_tipo text, p_campanha uuid, p_email text, p_token_hash text, p_ator uuid, p_limite integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare c record; v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('sports.email_envios'));
  if (select count(*) from sports.email_envios where situacao <> 'falhou' and criado_em > now() - interval '24 hours') >= p_limite then
    return jsonb_build_object('motivo', 'limite_dia');
  end if;
  if p_tipo = 'campanha' then
    select * into c from sports.email_contatos(p_email);
    if not found then return jsonb_build_object('motivo', 'nao_encontrado'); end if;
    if cardinality(c.motivos) > 0 then return jsonb_build_object('motivo', c.motivos[1]); end if;
    -- A mesma campanha nunca repete. Cada clique em "Enviar" cria uma campanha: refazer em até 24 h com o mesmo assunto e
    -- a mesma mensagem é a retomada de um envio (parado, com falha, duas abas), não uma campanha diferente.
    if exists (select 1 from sports.email_envios e join sports.email_campanhas k on k.id = e.campanha_id
      where e.tipo = 'campanha' and e.email = p_email and e.situacao <> 'falhou'
        and (e.campanha_id = p_campanha or (e.criado_em > now() - interval '24 hours' and exists (
          select 1 from sports.email_campanhas n where n.id = p_campanha and n.assunto = k.assunto and n.mensagem = k.mensagem)))) then
      return jsonb_build_object('motivo', 'ja_recebeu');
    end if;
    insert into sports.email_envios (tipo, campanha_id, email, lead_id, token_hash, criado_por)
      values ('campanha', p_campanha, p_email, c.lead_id, p_token_hash, p_ator) returning id into v_id;
    return jsonb_build_object('id', v_id, 'nome', c.nome, 'aceite_em', c.aceite_em);
  end if;
  insert into sports.email_envios (tipo, email, token_hash, criado_por) values ('teste', p_email, p_token_hash, p_ator) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- As permissões não mudam (só o servidor da loja chama); repetidas aqui por segurança.
do $$ declare f text; p text; begin
  foreach f in array array['sports.email_contatos(text)', 'sports.email_reservar(text, uuid, text, text, uuid, integer)'] loop
    execute 'revoke all on function ' || f || ' from public';
    foreach p in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = p) then execute 'revoke all on function ' || f || ' from ' || p; end if;
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
