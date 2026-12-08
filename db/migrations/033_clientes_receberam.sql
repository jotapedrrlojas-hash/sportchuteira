-- Galeria "Quem comprou, recebeu": fotos e vídeos curtos de clientes com a compra entregue.
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações anteriores (pode repetir sem efeito colateral).
-- Aditiva: não apaga produtos, pedidos, fotos nem configurações.
--
-- Regras:
-- * Só o painel cria, edita, publica e apaga (perfis de vitrine). A loja lê apenas a view pública, que expõe
--   PRIMEIRO NOME, cidade, UF, mês/ano, legenda, a mídia e os produtos ligados (nada de pedido, e-mail ou telefone).
-- * Mídia no bucket "produtos", pasta clientes/ (fotos já convertidas para WebP e sem EXIF no navegador do painel;
--   vídeo + imagem de capa). Apagar o item devolve as chaves dos arquivos para o painel removê-los do Storage.
begin;

create table if not exists sports.clientes_galeria (
  id bigint generated always as identity primary key,
  nome text not null check (nome ~ '^[^\s<>]{1,30}$'),
  cidade text not null check (length(cidade) between 2 and 60 and cidade !~ '[<>]'),
  uf text not null check (uf in ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO')),
  mes date not null check (extract(day from mes) = 1),
  tipo text not null check (tipo in ('foto', 'video')),
  arquivo text not null check (arquivo ~ '^clientes/[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$'),
  poster text check (poster is null or poster ~ '^clientes/[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$'),
  largura integer not null check (largura between 1 and 10000),
  altura integer not null check (altura between 1 and 10000),
  duracao numeric(5,1) check (duracao is null or duracao between 0 and 60),
  legenda text check (legenda is null or (length(legenda) <= 160 and legenda !~ '[<>]')),
  pedido_id uuid references sports.orders on delete set null,
  status text not null default 'rascunho' check (status in ('rascunho', 'publicado')),
  destaque boolean not null default false,
  posicao integer not null default 0,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  check (tipo = 'foto' or poster is not null)
);
create index if not exists clientes_galeria_publicados on sports.clientes_galeria (destaque desc, posicao, criado_em desc) where status = 'publicado';
create table if not exists sports.clientes_galeria_produtos (
  item_id bigint not null references sports.clientes_galeria on delete cascade,
  product_id uuid not null references sports.products on delete cascade,
  primary key (item_id, product_id)
);
create index if not exists clientes_galeria_produtos_produto on sports.clientes_galeria_produtos (product_id);
alter table sports.clientes_galeria enable row level security;
alter table sports.clientes_galeria_produtos enable row level security;
revoke all on sports.clientes_galeria, sports.clientes_galeria_produtos from public, anon, authenticated;

-- O que a loja pode mostrar (servidor da loja; não exposta ao navegador).
create or replace view sports.clientes_galeria_publica as
select g.id, g.nome, g.cidade, g.uf, g.mes, g.tipo, g.arquivo, g.poster, g.largura, g.altura, g.legenda, g.destaque, g.posicao, g.criado_em,
  coalesce((select jsonb_agg(jsonb_build_object('slug', p.slug, 'name', p.name, 'category', c.slug, 'category_name', c.name) order by p.name)
    from sports.clientes_galeria_produtos gp join sports.products p on p.id = gp.product_id
    left join sports.categories c on c.id = p.category_id
    where gp.item_id = g.id and p.published_at is not null), '[]'::jsonb) as produtos
from sports.clientes_galeria g
where g.status = 'publicado';
revoke all on sports.clientes_galeria_publica from public, anon, authenticated;

-- Upload e remoção da pasta clientes/ pelo painel (mesma checagem de perfil da vitrine, migração 022).
do $$ begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists sc_painel_upload_clientes on storage.objects';
    execute $p$create policy sc_painel_upload_clientes on storage.objects for insert to authenticated
      with check (bucket_id = 'produtos' and (storage.foldername(name))[1] = 'clientes' and public.sc_pode_enviar_vitrine())$p$;
    execute 'drop policy if exists sc_painel_apagar_clientes on storage.objects';
    execute $p$create policy sc_painel_apagar_clientes on storage.objects for delete to authenticated
      using (bucket_id = 'produtos' and (storage.foldername(name))[1] = 'clientes' and public.sc_pode_enviar_vitrine())$p$;
    -- O Storage confere a regra de leitura antes de apagar.
    execute 'drop policy if exists sc_painel_ler_clientes on storage.objects';
    execute $p$create policy sc_painel_ler_clientes on storage.objects for select to authenticated
      using (bucket_id = 'produtos' and (storage.foldername(name))[1] = 'clientes' and public.sc_pode_enviar_vitrine())$p$;
  end if;
end $$;

-- =============================================================== PAINEL
create or replace function public.sc_clientes(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  perfil text;
  v_id bigint;
  v_pedido uuid;
  v_mes date;
  v_nome text;
  v_arquivo2 text;
  r jsonb;
  ids bigint[];
begin
  select role::text into perfil from sports.admins where active and subject_id = auth.uid();
  if perfil is null or perfil not in ('superadmin', 'store_admin', 'gerente', 'marketing') then raise insufficient_privilege; end if;

  if acao = 'listar' then
    return coalesce((select jsonb_agg(to_jsonb(t) order by t.destaque desc, t.posicao, t.criado_em desc) from (
      select g.id, g.nome, g.cidade, g.uf, to_char(g.mes, 'YYYY-MM') as mes, g.tipo, g.arquivo, g.poster, g.largura, g.altura, g.duracao,
        g.legenda, g.status, g.destaque, g.posicao, g.criado_em, o.order_number as pedido,
        coalesce((select jsonb_agg(jsonb_build_object('slug', p.slug, 'name', p.name) order by p.name)
          from sports.clientes_galeria_produtos gp join sports.products p on p.id = gp.product_id where gp.item_id = g.id), '[]') as produtos
      from sports.clientes_galeria g left join sports.orders o on o.id = g.pedido_id) t), '[]');
  end if;

  if acao = 'salvar' then
    v_id := nullif(dados->>'id', '')::bigint;
    -- Só o primeiro nome aparece na loja.
    v_nome := split_part(btrim(coalesce(dados->>'nome', '')), ' ', 1);
    if v_nome !~ '^[^\s<>]{1,30}$' then raise exception 'Informe o primeiro nome do cliente.'; end if;
    if length(btrim(coalesce(dados->>'cidade', ''))) < 2 then raise exception 'Informe a cidade.'; end if;
    if coalesce(dados->>'mes', '') !~ '^20[0-9]{2}-(0[1-9]|1[0-2])$' then raise exception 'Informe o mês e o ano.'; end if;
    v_mes := ((dados->>'mes') || '-01')::date;
    if v_mes > (now() at time zone 'America/Sao_Paulo')::date then raise exception 'O mês não pode ser no futuro.'; end if;
    if nullif(dados->>'pedido', '') is not null then
      if dados->>'pedido' !~ '^[0-9]{1,12}$' then raise exception 'Número do pedido inválido.'; end if;
      select id into v_pedido from sports.orders where order_number = (dados->>'pedido')::bigint;
      if v_pedido is null then raise exception 'Pedido não encontrado.'; end if;
    end if;
    if v_id is null then
      insert into sports.clientes_galeria (nome, cidade, uf, mes, tipo, arquivo, poster, largura, altura, duracao, legenda, pedido_id, status, destaque, posicao)
      values (v_nome, btrim(dados->>'cidade'), upper(dados->>'uf'), v_mes, dados->>'tipo', dados->>'arquivo', nullif(dados->>'poster', ''),
        (dados->>'largura')::integer, (dados->>'altura')::integer, nullif(dados->>'duracao', '')::numeric,
        nullif(btrim(coalesce(dados->>'legenda', '')), ''), v_pedido, coalesce(nullif(dados->>'status', ''), 'rascunho'),
        coalesce((dados->>'destaque')::boolean, false),
        coalesce((select max(posicao) + 1 from sports.clientes_galeria), 0))
      returning id into v_id;
    else
      -- A mídia não muda na edição (para trocar, apague e envie de novo).
      update sports.clientes_galeria set nome = v_nome, cidade = btrim(dados->>'cidade'), uf = upper(dados->>'uf'), mes = v_mes,
        legenda = nullif(btrim(coalesce(dados->>'legenda', '')), ''), pedido_id = v_pedido,
        status = coalesce(nullif(dados->>'status', ''), status), destaque = coalesce((dados->>'destaque')::boolean, destaque), atualizado_em = now()
      where id = v_id;
      if not found then raise exception 'Item não encontrado.'; end if;
    end if;
    if dados ? 'produtos' then
      delete from sports.clientes_galeria_produtos where item_id = v_id;
      insert into sports.clientes_galeria_produtos (item_id, product_id)
      select v_id, p.id from sports.products p
      where p.slug in (select jsonb_array_elements_text(dados->'produtos') limit 20)
      on conflict do nothing;
    end if;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'clientes_salvar', v_id::text);
    return jsonb_build_object('id', v_id);
  end if;

  if acao in ('status', 'destaque') then
    v_id := (dados->>'id')::bigint;
    if acao = 'status' then
      if coalesce(dados->>'status', '') not in ('rascunho', 'publicado') then raise exception 'Situação inválida.'; end if;
      update sports.clientes_galeria set status = dados->>'status', atualizado_em = now() where id = v_id;
    else
      update sports.clientes_galeria set destaque = coalesce((dados->>'destaque')::boolean, not destaque), atualizado_em = now() where id = v_id;
    end if;
    if not found then raise exception 'Item não encontrado.'; end if;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'clientes_' || acao, v_id::text);
    return 'true'::jsonb;
  end if;

  -- Ordem manual: lista de ids na ordem desejada.
  if acao = 'ordenar' then
    select array_agg(x::bigint) into ids from jsonb_array_elements_text(coalesce(dados->'ids', '[]')) x;
    update sports.clientes_galeria g set posicao = o.i - 1 from unnest(ids) with ordinality o(id, i) where g.id = o.id;
    return 'true'::jsonb;
  end if;

  if acao = 'excluir' then
    v_id := (dados->>'id')::bigint;
    delete from sports.clientes_galeria where id = v_id returning arquivo, poster into v_nome, v_arquivo2;
    if v_nome is null then raise exception 'Item não encontrado.'; end if;
    r := jsonb_build_object('arquivos', case when v_arquivo2 is null then jsonb_build_array(v_nome) else jsonb_build_array(v_nome, v_arquivo2) end);
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'clientes_excluir', v_id::text);
    return r;
  end if;

  raise exception 'Ação inválida.';
end $$;
revoke all on function public.sc_clientes(text, jsonb) from public, anon;
grant execute on function public.sc_clientes(text, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
