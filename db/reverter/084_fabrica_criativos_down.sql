-- Desfaz a 084: some a Fábrica de Criativos do painel e todo Studio conectado perde o acesso.
-- APAGA a lista de peças e as decisões guardadas na loja. No Studio, criativos, arquivos e aprovações continuam.
-- Os arquivos do bucket "criativos" não são apagados por SQL: no Supabase, Storage → criativos → Delete bucket.
begin;
do $$ begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists sc_fabrica_envio on storage.objects';
    execute 'drop policy if exists sc_fabrica_ver on storage.objects';
    execute 'drop policy if exists sc_fabrica_apagar on storage.objects';
  end if;
end $$;
drop function if exists public.sc_estudio(text, text, jsonb);
drop function if exists public.sc_fabrica(text, jsonb);
drop function if exists public.sc_fabrica_envio_aberto(text);
drop function if exists public.sc_fabrica_pode_ver();
drop function if exists sports.fabrica_usado();
drop function if exists sports.fabrica_limite();
drop table if exists sports.fabrica_envios;
drop table if exists sports.fabrica_pecas;
drop table if exists sports.fabrica_estudios;
drop sequence if exists sports.fabrica_rev;
notify pgrst, 'reload schema';
commit;
