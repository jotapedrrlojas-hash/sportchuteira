-- Corrige o envio de imagens pelo painel (banners, capas de categoria e fotos de avaliações).
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–021 (pode repetir sem efeito colateral).
-- Aditiva: não apaga imagens, produtos nem configurações.
--
-- Causa: a regra de upload da migração 017 consultava sports.admins direto. Essa regra roda com o usuário
-- logado (papel authenticated), que não tem acesso ao esquema sports, então todo envio era recusado
-- ("permission denied for table admins"). Agora a checagem passa por uma função security definer que só
-- responde se o próprio usuário logado é administrador ativo com papel que edita a vitrine.
begin;

create or replace function public.sc_pode_enviar_vitrine() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from sports.admins a where a.subject_id = auth.uid() and a.active
                 and a.role::text in ('superadmin', 'store_admin', 'gerente', 'marketing', 'atendimento'));
$$;
revoke all on function public.sc_pode_enviar_vitrine() from public, anon;
grant execute on function public.sc_pode_enviar_vitrine() to authenticated;

-- Só existe no Supabase; em outros bancos este bloco não faz nada.
do $$ begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists sc_painel_upload_vitrine on storage.objects';
    execute $p$create policy sc_painel_upload_vitrine on storage.objects for insert to authenticated
      with check (bucket_id = 'produtos' and (storage.foldername(name))[1] in ('banners', 'avaliacoes')
        and public.sc_pode_enviar_vitrine())$p$;
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
