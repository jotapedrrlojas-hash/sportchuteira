-- Pedido manual (vendas fechadas no WhatsApp) e confirmação de pagamento pelo WhatsApp.
-- Rodar uma vez no SQL Editor do Supabase (pode repetir sem efeito colateral). Aditiva: não apaga nada.
--
-- 1. sc_pedido_manual: o painel lança uma venda já paga, com itens reais do catálogo, cliente e endereço.
--    O pedido entra como "confirmado" (A preparar), com pagamento "manual" pago, baixa de estoque (quando o
--    estoque não é ilimitado), cliente salvo e origem "whatsapp" nos relatórios de campanha.
-- 2. Mensagem de confirmação pelo WhatsApp (API oficial da Meta): o painel liga/desliga e escolhe o modelo
--    aprovado; o token e o ID do número ficam só na Vercel. Cada pedido recebe no máximo uma mensagem
--    (tabela notification_outbox, criada aqui se a migração 012 não foi aplicada).
-- 3. O CPF passa a ser gravado criptografado pela loja (order_private_details.cpf_ciphertext, já existente).
--    O banco nunca vê a chave; o painel mostra o CPF pela loja, com registro na Auditoria.
begin;

-- ======================================================================= CONFIGURAÇÃO DO WHATSAPP
alter table sports.store_settings add column if not exists whatsapp_confirmacao boolean not null default false;
alter table sports.store_settings add column if not exists whatsapp_modelo text;
alter table sports.store_settings add column if not exists whatsapp_idioma text not null default 'pt_BR';
do $$ begin
  alter table sports.store_settings add constraint store_settings_whatsapp_modelo
    check (whatsapp_modelo is null or (whatsapp_modelo ~ '^[a-z0-9_]+$' and length(whatsapp_modelo) <= 512));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table sports.store_settings add constraint store_settings_whatsapp_idioma
    check (whatsapp_idioma ~ '^[a-z]{2,3}(_[A-Z]{2})?$');
exception when duplicate_object then null; end $$;

-- Fila de mensagens (igual à migração 012): uma por pedido, evento e canal.
create table if not exists sports.notification_outbox (
  id bigint generated always as identity primary key,
  order_id uuid not null references sports.orders,
  event text not null check (event in (
    'payment_confirmed','preparing','shipped','tracking_available','in_transit',
    'delivered','return_requested','support_requested','review_request')),
  channel text not null check (channel in ('email','whatsapp')),
  state text not null default 'pending' check (state in ('pending','sent','skipped','failed')),
  reason text check (reason is null or reason ~ '^[a-z0-9_]{1,40}$'),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (order_id, event, channel)
);
alter table sports.notification_outbox add column if not exists provider_message_id text
  check (provider_message_id is null or length(provider_message_id) <= 200);
revoke all on sports.notification_outbox from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on sports.notification_outbox from anon, authenticated; end if;
end $$;
alter table sports.notification_outbox enable row level security;

create or replace function public.sc_whatsapp_confirmacao(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  v_modelo text;
  v_idioma text;
  r jsonb;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente') then raise insufficient_privilege; end if;

  if acao = 'ver' then
    select jsonb_build_object(
      'ligado', s.whatsapp_confirmacao, 'modelo', coalesce(s.whatsapp_modelo, ''), 'idioma', s.whatsapp_idioma,
      'servidor', (select x from jsonb_array_elements(coalesce(i.status->'itens', '[]')) x where x->>'id' = 'whatsapp_api' limit 1),
      'envios', coalesce((select jsonb_agg(jsonb_build_object('numero', o.order_number::text, 'estado', n.state, 'motivo', n.reason,
                  'quando', coalesce(n.sent_at, n.created_at)) order by n.id desc)
                from (select * from sports.notification_outbox where channel = 'whatsapp' and event = 'payment_confirmed' order by id desc limit 15) n
                join sports.orders o on o.id = n.order_id), '[]'))
    into r from sports.store_settings s cross join sports.integration_status i;
    return r;
  end if;

  if acao = 'salvar' then
    if jsonb_typeof(dados->'ligado') is distinct from 'boolean' then raise exception 'Informe se a mensagem fica ligada.'; end if;
    v_modelo := nullif(lower(btrim(coalesce(dados->>'modelo', ''))), '');
    v_idioma := coalesce(nullif(btrim(coalesce(dados->>'idioma', '')), ''), 'pt_BR');
    if v_modelo is not null and (v_modelo !~ '^[a-z0-9_]+$' or length(v_modelo) > 512) then
      raise exception 'Nome do modelo: só letras minúsculas, números e _ (igual ao nome cadastrado na Meta).';
    end if;
    if v_idioma !~ '^[a-z]{2,3}(_[A-Z]{2})?$' then raise exception 'Idioma inválido (ex.: pt_BR).'; end if;
    if (dados->>'ligado')::boolean and v_modelo is null then raise exception 'Informe o nome do modelo aprovado na Meta para ligar.'; end if;
    update sports.store_settings set whatsapp_confirmacao = (dados->>'ligado')::boolean, whatsapp_modelo = v_modelo,
      whatsapp_idioma = v_idioma, updated_at = now(), updated_by = auth.uid() where singleton;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'whatsapp_confirmacao_salvar', case when (dados->>'ligado')::boolean then 'ligado' else 'desligado' end);
    return 'true'::jsonb;
  end if;

  raise exception 'Ação inválida.';
end $$;
revoke all on function public.sc_whatsapp_confirmacao(text, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.sc_whatsapp_confirmacao(text, jsonb) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then grant execute on function public.sc_whatsapp_confirmacao(text, jsonb) to authenticated; end if;
end $$;

-- ======================================================================= PEDIDO MANUAL
-- acao 'variantes' { slug }  → numerações do produto com preço e saldo
-- acao 'criar' { cliente{nome,telefone,email,cep,rua,numero,complemento,bairro,cidade,uf}, itens[{sku,quantidade,preco_centavos}],
--                frete_centavos, desconto_centavos, forma }  → { numero, id }
create or replace function public.sc_pedido_manual(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  c jsonb := coalesce(dados->'cliente', '{}');
  v_nome text; v_tel text; v_email text; v_cep text; v_rua text; v_num text; v_compl text; v_bairro text; v_cidade text; v_uf text;
  v_frete integer; v_desc integer; v_forma text; v_subtotal bigint := 0; v_qtd integer := 0;
  v_order uuid; v_numero bigint; v_cliente uuid;
  item jsonb; linha record; v_preco integer; v_q integer;
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'atendimento') then raise insufficient_privilege; end if;

  if acao = 'variantes' then
    return coalesce((select jsonb_agg(jsonb_build_object(
        'sku', v.sku, 'tamanho', v.size_label, 'cor', v.color_label,
        'preco_centavos', coalesce(v.sale_price_cents, v.price_cents), 'ilimitado', v.unlimited_stock,
        'disponivel', case when v.unlimited_stock then null else greatest(coalesce(i.on_hand, 0) - coalesce(i.reserved, 0), 0) end)
      order by case when v.size_label ~ '^[0-9]+$' then v.size_label::integer end, v.size_label, v.color_label)
      from sports.variants v join sports.products p on p.id = v.product_id left join sports.inventory i on i.variant_id = v.id
      where p.slug = dados->>'slug' and v.active), '[]');
  end if;

  if acao <> 'criar' then raise exception 'Ação inválida.'; end if;

  v_nome := left(regexp_replace(btrim(coalesce(c->>'nome', '')), '\s+', ' ', 'g'), 120);
  v_tel := regexp_replace(coalesce(c->>'telefone', ''), '\D', '', 'g');
  if length(v_tel) in (12, 13) and v_tel like '55%' then v_tel := substr(v_tel, 3); end if;
  v_email := lower(btrim(coalesce(c->>'email', '')));
  v_cep := regexp_replace(coalesce(c->>'cep', ''), '\D', '', 'g');
  v_rua := left(btrim(coalesce(c->>'rua', '')), 160);
  v_num := left(btrim(coalesce(c->>'numero', '')), 20);
  v_compl := nullif(left(btrim(coalesce(c->>'complemento', '')), 80), '');
  v_bairro := left(btrim(coalesce(c->>'bairro', '')), 80);
  v_cidade := left(btrim(coalesce(c->>'cidade', '')), 80);
  v_uf := upper(btrim(coalesce(c->>'uf', '')));
  v_forma := coalesce(dados->>'forma', '');

  if length(v_nome) < 3 then raise exception 'Informe o nome do cliente.'; end if;
  if length(v_tel) not between 10 and 11 then raise exception 'Informe o celular com DDD.'; end if;
  if v_email <> '' and (v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 160) then raise exception 'E-mail inválido (ou deixe em branco).'; end if;
  if v_cep !~ '^[0-9]{8}$' then raise exception 'Informe o CEP com 8 números.'; end if;
  if length(v_rua) < 2 or v_num = '' or length(v_bairro) < 2 or length(v_cidade) < 2 then raise exception 'Preencha rua, número, bairro e cidade.'; end if;
  if v_uf !~ '^[A-Z]{2}$' then raise exception 'Escolha o estado.'; end if;
  if v_forma not in ('pix', 'cartao', 'dinheiro', 'transferencia', 'link') then raise exception 'Escolha a forma de pagamento.'; end if;
  if coalesce(dados->>'frete_centavos', '0') !~ '^[0-9]{1,7}$' or coalesce(dados->>'desconto_centavos', '0') !~ '^[0-9]{1,8}$' then raise exception 'Frete ou desconto inválido.'; end if;
  v_frete := coalesce((dados->>'frete_centavos')::integer, 0);
  v_desc := coalesce((dados->>'desconto_centavos')::integer, 0);
  if jsonb_typeof(dados->'itens') is distinct from 'array' or jsonb_array_length(dados->'itens') not between 1 and 25 then raise exception 'Adicione de 1 a 25 produtos.'; end if;
  if (select count(distinct x->>'sku') from jsonb_array_elements(dados->'itens') x) <> jsonb_array_length(dados->'itens') then raise exception 'O mesmo produto e numeração aparece duas vezes: junte as quantidades.'; end if;

  -- Confere preço, quantidade e saldo antes de gravar (com trava nas linhas de estoque).
  for item in select x from jsonb_array_elements(dados->'itens') x order by x->>'sku' loop
    if coalesce(item->>'quantidade', '') !~ '^[0-9]{1,2}$' or coalesce(item->>'preco_centavos', '') !~ '^[0-9]{1,8}$' then raise exception 'Quantidade ou preço inválido.'; end if;
    v_q := (item->>'quantidade')::integer; v_preco := (item->>'preco_centavos')::integer;
    if v_q < 1 or v_preco < 1 then raise exception 'Quantidade e preço precisam ser maiores que zero.'; end if;
    select v.id, v.unlimited_stock, i.on_hand, i.reserved into linha
      from sports.variants v left join sports.inventory i on i.variant_id = v.id where v.sku = item->>'sku' and v.active
      for update of v;
    if not found then raise exception 'Produto % não encontrado ou inativo.', item->>'sku'; end if;
    if not linha.unlimited_stock and coalesce(linha.on_hand, 0) - coalesce(linha.reserved, 0) < v_q then
      raise exception 'Sem saldo suficiente para %. Ajuste o estoque ou a quantidade.', item->>'sku';
    end if;
    v_subtotal := v_subtotal + v_q::bigint * v_preco; v_qtd := v_qtd + v_q;
  end loop;
  if v_qtd > 99 or v_subtotal > 2147483647 then raise exception 'Pedido grande demais.'; end if;
  if v_desc > v_subtotal then raise exception 'O desconto não pode passar do valor dos produtos.'; end if;
  if v_subtotal - v_desc + v_frete <= 0 then raise exception 'O total precisa ser maior que zero.'; end if;

  insert into sports.orders (status, subtotal_cents, discount_cents, shipping_cents)
    values ('confirmed', v_subtotal, v_desc, v_frete) returning id, order_number into v_order, v_numero;
  insert into sports.order_items (order_id, variant_id, sku_snapshot, product_snapshot, size_snapshot, color_snapshot, quantity, unit_price_cents)
    select v_order, v.id, v.sku, p.name, v.size_label, v.color_label, (x->>'quantidade')::integer, (x->>'preco_centavos')::integer
    from jsonb_array_elements(dados->'itens') x join sports.variants v on v.sku = x->>'sku' join sports.products p on p.id = v.product_id;
  -- Baixa de estoque (só o que não é ilimitado).
  for linha in select oi.variant_id, oi.quantity from sports.order_items oi join sports.variants v on v.id = oi.variant_id
               where oi.order_id = v_order and not v.unlimited_stock loop
    update sports.inventory set on_hand = on_hand - linha.quantity where variant_id = linha.variant_id;
    insert into sports.stock_movements (variant_id, order_id, actor_id, quantity_delta, reason) values (linha.variant_id, v_order, auth.uid(), -linha.quantity, 'sale');
  end loop;
  insert into sports.order_private_details (order_id, buyer_name, buyer_email, buyer_phone, postal_code, street, street_number, complement, neighborhood, city, state)
    values (v_order, v_nome, v_email, v_tel, v_cep, v_rua, v_num, v_compl, v_bairro, v_cidade, v_uf);
  insert into sports.payments (order_id, provider, provider_charge_id, idempotency_key, amount_cents, status, expires_at, paid_at)
    values (v_order, 'manual', 'manual-' || v_forma || '-' || v_numero, gen_random_uuid(), v_subtotal - v_desc + v_frete, 'paid', now(), now());
  insert into sports.order_history (order_id, status) values (v_order, 'confirmed');
  insert into sports.order_attribution (order_id, utm_source, utm_medium, utm_campaign) values (v_order, 'whatsapp', 'venda-manual', 'venda-whatsapp');

  -- Cliente: pelo e-mail (mesma regra da loja); sem e-mail, pelo celular.
  if v_email <> '' and to_regprocedure('sports.salvar_cliente_do_pedido(uuid)') is not null then
    execute 'select sports.salvar_cliente_do_pedido($1)' using v_order;
  else
    select id into v_cliente from sports.customers where regexp_replace(phone, '\D', '', 'g') in (v_tel, '55' || v_tel) order by created_at, id limit 1;
    if v_cliente is null then
      insert into sports.customers (full_name, email, phone) values (v_nome, v_email, v_tel) returning id into v_cliente;
    end if;
    update sports.orders set customer_id = v_cliente where id = v_order;
  end if;

  insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'pedido_manual', v_numero::text);
  return jsonb_build_object('numero', v_numero::text, 'id', v_order);
end $$;
revoke all on function public.sc_pedido_manual(text, jsonb) from public;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then revoke all on function public.sc_pedido_manual(text, jsonb) from anon; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then grant execute on function public.sc_pedido_manual(text, jsonb) to authenticated; end if;
end $$;

notify pgrst, 'reload schema';
commit;
