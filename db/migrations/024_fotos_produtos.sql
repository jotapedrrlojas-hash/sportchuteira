-- Fotos dos produtos pelo painel: enviar várias fotos, escolher a capa, mudar a ordem e tirar fotos.
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–023 (pode repetir sem efeito colateral).
-- Aditiva: não apaga produtos nem fotos já importadas do catálogo.
--
-- Regras:
-- * Os arquivos vão para o bucket "produtos", na pasta fotos/<identificador-do-produto>/.
-- * A ordem das fotos é a ordem em sports.product_images (a primeira é a capa da loja). Até 16 fotos por produto,
--   o mesmo limite que a página do produto mostra.
-- * Tirar uma foto do produto não apaga o arquivo do Storage (dá para recolocar e nada some por engano).
-- * Perfis que editam fotos: superadmin, store_admin, gerente, estoque e marketing.
begin;

create or replace function public.sc_pode_editar_fotos() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from sports.admins a where a.subject_id = auth.uid() and a.active
                 and a.role::text in ('superadmin', 'store_admin', 'gerente', 'estoque', 'marketing'));
$$;
revoke all on function public.sc_pode_editar_fotos() from public, anon;
grant execute on function public.sc_pode_editar_fotos() to authenticated;

-- Só existe no Supabase; em outros bancos este bloco não faz nada.
do $$ begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists sc_painel_upload_fotos on storage.objects';
    execute $p$create policy sc_painel_upload_fotos on storage.objects for insert to authenticated
      with check (bucket_id = 'produtos' and (storage.foldername(name))[1] = 'fotos'
        and public.sc_pode_editar_fotos())$p$;
  end if;
end $$;

create or replace function public.sc_fotos_produto(acao text, dados jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_produto uuid;
  v_slug text;
  v_nome text;
  v_total integer;
  v_chave text;
  v_ids uuid[];
  i integer;
begin
  if not public.sc_pode_editar_fotos() then raise insufficient_privilege; end if;
  select p.id, p.slug, p.name into v_produto, v_slug, v_nome from sports.products p where p.slug = dados->>'slug';
  if v_produto is null then raise exception 'Produto não encontrado.'; end if;

  if acao = 'adicionar' then
    if jsonb_typeof(dados->'chaves') is distinct from 'array' or jsonb_array_length(dados->'chaves') = 0 then
      raise exception 'Nenhuma foto enviada.';
    end if;
    select count(*) into v_total from sports.product_images where product_id = v_produto;
    if v_total + jsonb_array_length(dados->'chaves') > 16 then
      raise exception 'Limite de 16 fotos por produto (já tem %).', v_total;
    end if;
    for v_chave in select jsonb_array_elements_text(dados->'chaves') loop
      if v_chave !~ ('^fotos/' || v_slug || '/[A-Za-z0-9][A-Za-z0-9_.-]{0,80}\.(jpg|png|webp)$') then
        raise exception 'Arquivo de foto inválido.';
      end if;
      if exists (select 1 from sports.product_images where product_id = v_produto and storage_key = v_chave) then continue; end if;
      insert into sports.product_images (product_id, storage_key, alt_text, position)
      values (v_produto, v_chave, v_nome,
              coalesce((select max(position) + 1 from sports.product_images where product_id = v_produto), 0));
    end loop;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'fotos_adicionar', v_slug);

  elsif acao = 'ordenar' then
    -- dados.ids: todas as fotos do produto, na nova ordem (a primeira vira capa).
    select array_agg(x::uuid) into v_ids from jsonb_array_elements_text(dados->'ids') x;
    if v_ids is null or cardinality(v_ids) <> (select count(*) from sports.product_images where product_id = v_produto)
       or cardinality(v_ids) <> (select count(distinct x) from unnest(v_ids) x)
       or exists (select 1 from unnest(v_ids) x where not exists (
         select 1 from sports.product_images where id = x and product_id = v_produto)) then
      raise exception 'A lista de fotos mudou. Recarregue e tente de novo.';
    end if;
    -- Afasta as posições antes de regravar (a tabela não aceita duas fotos na mesma posição).
    update sports.product_images set position = position + 100000 where product_id = v_produto;
    for i in 1 .. cardinality(v_ids) loop
      update sports.product_images set position = i - 1 where id = v_ids[i];
    end loop;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'fotos_ordenar', v_slug);

  elsif acao = 'remover' then
    delete from sports.product_images where product_id = v_produto and id = (dados->>'id')::uuid;
    if not found then raise exception 'Foto não encontrada. Recarregue a tela.'; end if;
    -- Reorganiza as posições (0, 1, 2…) mantendo a ordem.
    update sports.product_images set position = position + 100000 where product_id = v_produto;
    update sports.product_images pi set position = o.n - 1
      from (select id, row_number() over (order by position) n from sports.product_images where product_id = v_produto) o
      where pi.id = o.id;
    insert into sports.admin_audit (actor_id, action, entity_id) values (auth.uid(), 'fotos_remover', v_slug);

  elsif acao is distinct from 'listar' then
    raise exception 'Ação desconhecida.';
  end if;

  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'chave', storage_key, 'descricao', alt_text, 'posicao', position)
                                    order by position), '[]')
          from sports.product_images where product_id = v_produto);
end $$;
revoke all on function public.sc_fotos_produto(text, jsonb) from public, anon;
grant execute on function public.sc_fotos_produto(text, jsonb) to authenticated;

notify pgrst, 'reload schema';
commit;
