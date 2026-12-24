-- Recuperação por WhatsApp (Marketing → Leads): campanhas com modelo aprovado da Meta, fila de envios, opt-out e
-- acompanhamento dos status do webhook oficial (aceito, entregue, lido, falhou, resposta).
-- Rodar uma vez no SQL Editor do Supabase, DEPOIS das anteriores (pode repetir sem efeito colateral).
-- Aditiva: não altera leads, pedidos, checkout nem a confirmação de pagamento pelo WhatsApp. Reversível: db/reverter/070_recuperacao_whatsapp_down.sql.
--
-- Regras:
-- * O consentimento do WhatsApp já é obrigatório no cadastro do lead (pop-up "Receba ofertas", migração 032): por isso,
--   ao contrário do e-mail, o lead com WhatsApp já pode receber. Quem pede para sair entra em sports.whatsapp_descadastros
--   (vale para sempre, mesmo que o lead seja apagado ou cadastrado de novo).
-- * sports.whatsapp_campanhas: o texto do modelo escolhido e as variáveis ficam congelados. Uma campanha passa por
--   rascunho → (agendada) → enviando → concluída; pode ser pausada e os envios ainda não feitos, cancelados.
-- * sports.whatsapp_envios: um registro por destinatário (telefone +55 normalizado). Na mesma campanha ninguém recebe duas
--   vezes, e quem recebeu há menos de 30 dias fica de fora de outra campanha. "aceito" (a Meta recebeu) NUNCA é tratado
--   como "entregue": só o webhook oficial move para entregue/lido. Envio sem confirmação fica "aceito" e não é repetido.
-- * O webhook da Meta atualiza o status pelo id da mensagem (wamid). As respostas do cliente marcam "respondido" e, se for
--   um pedido de saída, gravam o opt-out. O painel não lê o token da Meta; os segredos ficam só no servidor da loja.
begin;

-- Celular brasileiro normalizado. whatsapp_nacional: DDD + número (10 ou 11 dígitos). whatsapp_e164: 55 + nacional (para
-- enviar e deduplicar). Só tira o "55" quando o total tem 12-13 dígitos: um número nacional de DDD 55 (RS) é preservado.
create or replace function sports.whatsapp_nacional(t text) returns text language sql immutable set search_path = '' as $$
  select n from (
    select nullif(regexp_replace(regexp_replace(coalesce(t, ''), '\D', '', 'g'), '^55(\d{10,11})$', '\1'), '') n
  ) s where n ~ '^\d{10,11}$'
$$;
create or replace function sports.whatsapp_e164(t text) returns text language sql immutable set search_path = '' as $$
  select '55' || sports.whatsapp_nacional(t)
$$;

create table if not exists sports.whatsapp_campanhas (
  id uuid primary key default gen_random_uuid(),
  modelo text not null check (length(modelo) between 1 and 512),
  idioma text not null default 'pt_BR' check (idioma ~ '^[a-z]{2,3}(_[A-Z]{2})?$'),
  variaveis jsonb not null default '[]',  -- valores do corpo, com {nome} opcional
  cabecalho jsonb,                        -- variável do cabeçalho do modelo, quando houver
  botao jsonb,                            -- parâmetro do botão (ex.: trecho dinâmico da URL), quando houver
  resumo text check (resumo is null or length(resumo) <= 200),
  custo_centavos integer not null default 0 check (custo_centavos >= 0),  -- preço por mensagem no momento da criação
  situacao text not null default 'rascunho' check (situacao in ('rascunho', 'agendada', 'enviando', 'pausada', 'concluida', 'cancelada')),
  agendar_para timestamptz,
  criado_por uuid not null,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  check (jsonb_typeof(variaveis) = 'array' and jsonb_array_length(variaveis) <= 20)
);
create index if not exists whatsapp_campanhas_situacao on sports.whatsapp_campanhas (situacao, agendar_para);
create index if not exists whatsapp_campanhas_recentes on sports.whatsapp_campanhas (criado_em desc);

create table if not exists sports.whatsapp_envios (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('campanha', 'teste')),
  campanha_id uuid references sports.whatsapp_campanhas(id) on delete cascade,
  telefone text check (telefone is null or telefone ~ '^55\d{10,11}$'), -- null: lead apagado (LGPD)
  lead_id bigint references sports.leads(id) on delete set null,
  situacao text not null default 'pendente' check (situacao in ('pendente', 'enviando', 'aceito', 'entregue', 'lido', 'respondido', 'falhou', 'cancelado')),
  codigo text check (codigo is null or length(codigo) <= 60),
  provider_message_id text check (provider_message_id is null or length(provider_message_id) <= 200),
  criado_por uuid not null,
  criado_em timestamptz not null default now(),
  enviado_em timestamptz,
  aceito_em timestamptz,
  entregue_em timestamptz,
  lido_em timestamptz,
  respondido_em timestamptz,
  atualizado_em timestamptz not null default now(),
  check (tipo = 'teste' or campanha_id is not null)
);
-- Trava contra duplicidade: na mesma campanha, só um envio por telefone que não tenha falhado nem sido cancelado.
create unique index if not exists whatsapp_envios_sem_duplicar on sports.whatsapp_envios (campanha_id, telefone)
  where tipo = 'campanha' and situacao <> 'falhou' and situacao <> 'cancelado';
create index if not exists whatsapp_envios_wamid on sports.whatsapp_envios (provider_message_id) where provider_message_id is not null;
create index if not exists whatsapp_envios_telefone on sports.whatsapp_envios (telefone, criado_em desc);
create index if not exists whatsapp_envios_recentes on sports.whatsapp_envios (criado_em desc);
create index if not exists whatsapp_envios_campanha on sports.whatsapp_envios (campanha_id);
create index if not exists whatsapp_envios_pendentes on sports.whatsapp_envios (campanha_id) where situacao = 'pendente';

create table if not exists sports.whatsapp_descadastros (
  telefone text primary key check (telefone ~ '^55\d{10,11}$'),
  descadastrado_em timestamptz not null default now(),
  origem text not null check (origem in ('resposta', 'painel'))
);

-- Preço por mensagem e limite diário próprio (linha única). O preço alimenta a estimativa de custo no painel.
create table if not exists sports.whatsapp_marketing_config (
  singleton boolean primary key default true check (singleton),
  preco_centavos integer not null default 0 check (preco_centavos between 0 and 100000),
  limite_dia integer not null default 500 check (limite_dia between 1 and 100000),
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid
);
insert into sports.whatsapp_marketing_config (singleton) values (true) on conflict (singleton) do nothing;

do $$ declare t text; p text; begin
  foreach t in array array['whatsapp_campanhas', 'whatsapp_envios', 'whatsapp_descadastros', 'whatsapp_marketing_config'] loop
    execute format('alter table sports.%I enable row level security', t);
    execute format('revoke all on sports.%I from public', t);
    foreach p in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = p) then execute format('revoke all on sports.%I from %I', t, p); end if;
    end loop;
  end loop;
end $$;

-- Lead apagado (pedido do titular ou anonimização): some o telefone dos envios; o opt-out continua valendo pelo número.
create or replace function sports.whatsapp_lead_apagado() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update sports.whatsapp_envios e set telefone = null where e.lead_id = old.id or e.telefone = sports.whatsapp_e164(old.whatsapp);
  return old;
end $$;
drop trigger if exists whatsapp_lead_apagado on sports.leads;
create trigger whatsapp_lead_apagado before delete on sports.leads for each row execute function sports.whatsapp_lead_apagado();

-- Contatos com WhatsApp e TODOS os motivos que impedem o envio (lista vazia = pode receber), além dos dados para os filtros
-- do painel (origem, período, status, se já comprou e se abandonou o checkout).
create or replace function sports.whatsapp_contatos(p_telefone text default null)
returns table (telefone text, lead_id bigint, nome text, origem text, status text, criado_em timestamptz,
  tem_compra boolean, abandonou boolean, motivos text[])
language sql stable security definer set search_path = '' as $$
  with base as (
    select sports.whatsapp_e164(l.whatsapp) telefone, max(l.id) lead_id,
      (array_agg(l.nome order by l.atualizado_em desc) filter (where l.nome is not null))[1] nome,
      (array_agg(l.origem order by l.atualizado_em desc))[1] origem,
      (array_agg(l.status order by l.atualizado_em desc))[1] status,
      min(l.criado_em) criado_em,
      bool_or(l.status = 'cliente') cliente, bool_or(l.status = 'descartado') descartado
    from sports.leads l
    where l.whatsapp is not null and sports.whatsapp_e164(l.whatsapp) is not null
      and (p_telefone is null or sports.whatsapp_e164(l.whatsapp) = p_telefone)
    group by sports.whatsapp_e164(l.whatsapp)
  ), pedidos as (
    select o.id, o.customer_id from sports.orders o
    where o.status in ('confirmed', 'preparing', 'shipped', 'in_transit', 'delivered', 'refunded')
      or exists (select 1 from sports.payments g where g.order_id = o.id and (g.status in ('paid', 'refunded') or g.paid_at is not null))
  ), compradores as materialized (
    select distinct sports.whatsapp_nacional(d.buyer_phone) nacional
      from pedidos o join sports.order_private_details d on d.order_id = o.id where d.buyer_phone is not null
    union select sports.whatsapp_nacional(c.phone) from pedidos o join sports.customers c on c.id = o.customer_id where c.phone is not null
  ), abandonos as materialized (
    select distinct d.buyer_phone nacional from sports.checkout_drafts d
    where d.order_id is null or not exists (select 1 from sports.payments g where g.order_id = d.order_id and (g.status in ('paid', 'refunded') or g.paid_at is not null))
  )
  select b.telefone, b.lead_id, b.nome, b.origem, b.status, b.criado_em,
    coalesce(b.cliente, false) or exists (select 1 from compradores c where c.nacional = sports.whatsapp_nacional(b.telefone)) tem_compra,
    exists (select 1 from abandonos a where a.nacional = sports.whatsapp_nacional(b.telefone)) abandonou,
    array_remove(array[
      case when exists (select 1 from sports.whatsapp_descadastros s where s.telefone = b.telefone) then 'descadastrado' end,
      case when coalesce(b.cliente, false) or exists (select 1 from compradores c where c.nacional = sports.whatsapp_nacional(b.telefone)) then 'ja_comprou' end,
      case when coalesce(b.descartado, false) then 'descartado' end,
      case when exists (select 1 from sports.whatsapp_envios e where e.tipo = 'campanha' and e.telefone = b.telefone
        and e.situacao not in ('falhou', 'cancelado') and e.criado_em > now() - interval '30 days') then 'ja_recebeu' end
    ], null) motivos
  from base b
$$;

-- O limite diário conta só o que de fato saiu (ou está saindo) nas últimas 24 h: pendente, cancelado e falhou não contam.
create or replace function sports.whatsapp_enviados_24h() returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::int from sports.whatsapp_envios
  where situacao in ('enviando', 'aceito', 'entregue', 'lido', 'respondido') and criado_em > now() - interval '24 hours'
$$;

-- Reserva um teste (envio único para o número do próprio admin). Confere o limite de 24 h. Devolve { id } ou { motivo }.
create or replace function sports.whatsapp_reservar_teste(p_telefone text, p_ator uuid, p_limite integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtext('sports.whatsapp_envios'));
  if sports.whatsapp_enviados_24h() >= p_limite then return jsonb_build_object('motivo', 'limite_dia'); end if;
  insert into sports.whatsapp_envios (tipo, telefone, situacao, criado_por) values ('teste', p_telefone, 'enviando', p_ator) returning id into v_id;
  return jsonb_build_object('id', v_id);
end $$;

-- Enfileira (pendente) os contatos elegíveis de uma campanha, em bloco e sem duplicar. Devolve quantos entraram e quantos
-- ficaram de fora (já na fila ou inelegíveis). A elegibilidade de cada um é reconferida de novo na hora do envio (opt-out).
create or replace function sports.whatsapp_enfileirar(p_campanha uuid, p_telefones text[], p_ator uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_pedidos int; v_eleg int; v_add int;
begin
  perform pg_advisory_xact_lock(hashtext('sports.whatsapp_envios'));
  if not exists (select 1 from sports.whatsapp_campanhas where id = p_campanha) then return jsonb_build_object('erro', 'nao_encontrado'); end if;
  select count(distinct t) into v_pedidos from unnest(p_telefones) t;
  select count(*) into v_eleg from sports.whatsapp_contatos() c where c.telefone = any (p_telefones) and cardinality(c.motivos) = 0;
  with ins as (
    insert into sports.whatsapp_envios (tipo, campanha_id, telefone, lead_id, situacao, criado_por)
    select 'campanha', p_campanha, c.telefone, c.lead_id, 'pendente', p_ator
    from sports.whatsapp_contatos() c where c.telefone = any (p_telefones) and cardinality(c.motivos) = 0
    on conflict (campanha_id, telefone) where tipo = 'campanha' and situacao <> 'falhou' and situacao <> 'cancelado' do nothing
    returning 1
  ) select count(*) into v_add from ins;
  return jsonb_build_object('enfileirados', v_add, 'ja_na_fila', v_eleg - v_add, 'inelegiveis', v_pedidos - v_eleg);
end $$;

-- Pega o próximo bloco da fila de uma campanha, respeitando o que ainda cabe no limite de 24 h. Marca como "enviando" e
-- devolve (id, telefone, nome). Reconfere o opt-out na hora: quem saiu entre o enfileiramento e agora é cancelado.
create or replace function sports.whatsapp_proximos(p_campanha uuid, p_lote integer, p_limite integer)
returns table (id uuid, telefone text, nome text) language plpgsql security definer set search_path = '' as $$
declare v_restam int;
begin
  perform pg_advisory_xact_lock(hashtext('sports.whatsapp_envios'));
  v_restam := p_limite - sports.whatsapp_enviados_24h();
  if v_restam <= 0 then return; end if;
  return query
  with alvo as (
    select e.id, e.telefone, e.lead_id from sports.whatsapp_envios e
    where e.campanha_id = p_campanha and e.situacao = 'pendente'
    order by e.criado_em limit least(p_lote, v_restam) for update skip locked
  ), fora as (
    update sports.whatsapp_envios e set situacao = 'cancelado', codigo = 'descadastrado', atualizado_em = now()
    from alvo a where e.id = a.id and exists (select 1 from sports.whatsapp_descadastros s where s.telefone = a.telefone)
    returning e.id
  )
  update sports.whatsapp_envios e set situacao = 'enviando', enviado_em = now(), atualizado_em = now()
  from alvo a where e.id = a.id and e.id not in (select fora.id from fora)
  returning e.id, e.telefone, (select l.nome from sports.leads l where l.id = e.lead_id);
end $$;

-- Cancela os envios ainda não feitos (pendentes) de uma campanha e marca a campanha como cancelada. Devolve quantos.
create or replace function sports.whatsapp_cancelar(p_campanha uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  update sports.whatsapp_envios set situacao = 'cancelado', codigo = 'cancelado_painel', atualizado_em = now()
    where campanha_id = p_campanha and situacao = 'pendente';
  get diagnostics v_n = row_count;
  update sports.whatsapp_campanhas set situacao = 'cancelada', atualizado_em = now() where id = p_campanha and situacao <> 'concluida';
  return v_n;
end $$;

-- Webhook da Meta: avança o status pelo id da mensagem (wamid). Nunca retrocede (lido não volta a entregue) e nunca mexe
-- em quem já falhou ou respondeu. Devolve a situação resultante ou null quando o id é desconhecido.
create or replace function sports.whatsapp_status(p_message_id text, p_situacao text, p_codigo text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare v record; ordem constant text[] := array['enviando', 'aceito', 'entregue', 'lido']; nova text;
begin
  select id, situacao into v from sports.whatsapp_envios where provider_message_id = p_message_id order by criado_em desc limit 1;
  if not found then return null; end if;
  if v.situacao in ('falhou', 'respondido') then return v.situacao; end if;
  if p_situacao = 'falhou' then
    update sports.whatsapp_envios set situacao = 'falhou', codigo = left(p_codigo, 60), atualizado_em = now() where id = v.id;
    return 'falhou';
  end if;
  if array_position(ordem, p_situacao) is null or array_position(ordem, p_situacao) <= array_position(ordem, v.situacao) then
    return v.situacao; -- status igual ou anterior: ignora
  end if;
  nova := p_situacao;
  update sports.whatsapp_envios set situacao = nova, atualizado_em = now(),
    aceito_em = case when nova = 'aceito' and aceito_em is null then now() else aceito_em end,
    entregue_em = case when nova = 'entregue' and entregue_em is null then now() else entregue_em end,
    lido_em = case when nova = 'lido' and lido_em is null then now() else lido_em end
  where id = v.id;
  return nova;
end $$;

-- Resposta recebida do cliente: marca o último envio como "respondido" (conversão atribuível). p_sair grava o opt-out.
create or replace function sports.whatsapp_resposta(p_telefone text, p_sair boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update sports.whatsapp_envios set situacao = 'respondido', respondido_em = now(), atualizado_em = now()
    where id = (select id from sports.whatsapp_envios where telefone = p_telefone and tipo = 'campanha'
      and situacao in ('aceito', 'entregue', 'lido') and criado_em > now() - interval '30 days' order by criado_em desc limit 1);
  if p_sair then
    insert into sports.whatsapp_descadastros (telefone, origem) values (p_telefone, 'resposta') on conflict (telefone) do nothing;
  end if;
end $$;

do $$ declare f text; p text; begin
  foreach f in array array['sports.whatsapp_lead_apagado()', 'sports.whatsapp_nacional(text)', 'sports.whatsapp_e164(text)',
    'sports.whatsapp_contatos(text)', 'sports.whatsapp_enviados_24h()', 'sports.whatsapp_reservar_teste(text, uuid, integer)',
    'sports.whatsapp_enfileirar(uuid, text[], uuid)', 'sports.whatsapp_proximos(uuid, integer, integer)',
    'sports.whatsapp_cancelar(uuid)', 'sports.whatsapp_status(text, text, text)', 'sports.whatsapp_resposta(text, boolean)'] loop
    execute 'revoke all on function ' || f || ' from public';
    foreach p in array array['anon', 'authenticated'] loop
      if exists (select 1 from pg_roles where rolname = p) then execute 'revoke all on function ' || f || ' from ' || p; end if;
    end loop;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
