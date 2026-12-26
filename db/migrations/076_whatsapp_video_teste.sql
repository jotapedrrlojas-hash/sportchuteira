-- Recuperação por WhatsApp: vídeo no cabeçalho do modelo e campanha só depois de um teste aprovado.
-- Rodar uma vez no SQL Editor do Supabase, DEPOIS da 070 (pode repetir sem efeito colateral).
-- Aditiva: só acrescenta colunas vazias e uma tabela. Não altera envios, campanhas, opt-out, leads nem pedidos.
-- Reversível: db/reverter/076_whatsapp_video_teste_down.sql. Antes dela, o teste funciona e a criação de campanha fica bloqueada.
--
-- * whatsapp_envios.conteudo_hash: impressão do conteúdo testado (modelo aprovado, variáveis, vídeo e botão). Se algo mudar,
--   o teste aprovado deixa de valer. aprovado_em/aprovado_por: quem conferiu a mensagem no aparelho.
-- * whatsapp_midias: IDs oficiais de mídia da Meta usados no painel (o arquivo fica na Meta, não aqui).
begin;

alter table sports.whatsapp_envios add column if not exists conteudo_hash text check (conteudo_hash is null or conteudo_hash ~ '^[0-9a-f]{64}$');
alter table sports.whatsapp_envios add column if not exists aprovado_em timestamptz;
alter table sports.whatsapp_envios add column if not exists aprovado_por uuid;
create index if not exists whatsapp_envios_teste_conteudo on sports.whatsapp_envios (conteudo_hash, criado_em desc) where tipo = 'teste';

create table if not exists sports.whatsapp_midias (
  media_id text primary key check (media_id ~ '^\d{5,30}$'),
  nome text not null check (length(nome) between 1 and 120),
  mime text not null check (mime in ('video/mp4', 'video/3gpp')),
  tamanho integer check (tamanho is null or tamanho between 1 and 16777216),
  origem text not null check (origem in ('upload', 'id')),
  expira_em timestamptz,  -- só no upload feito pelo painel (30 dias, regra da Meta); no ID informado a data não é conhecida
  criado_por uuid not null,
  criado_em timestamptz not null default now()
);
alter table sports.whatsapp_midias enable row level security;
do $$ declare p text; begin
  revoke all on sports.whatsapp_midias from public;
  foreach p in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = p) then execute format('revoke all on sports.whatsapp_midias from %I', p); end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
commit;
