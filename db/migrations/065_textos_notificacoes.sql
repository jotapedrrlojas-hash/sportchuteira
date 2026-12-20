-- Notificações: textos editáveis (venda paga, Pix avulso pago, pagamento pendente), resumos do dia escritos por IA e ícone do app.
-- Rodar uma vez no SQL Editor do Supabase, depois das migrações 001–064 (pode repetir sem efeito colateral).
-- Aditiva: cria só sports.push_config (uma linha, da loja inteira). Sem ela, os avisos saem com o texto padrão.
-- Acesso só pelo servidor da loja (rotas /api/painel/notificacoes). Reversão: db/reverter/065_textos_notificacoes_down.sql.
begin;
create table if not exists sports.push_config (
  id boolean primary key default true check (id),
  modelos jsonb not null default '{}'::jsonb check (jsonb_typeof(modelos) = 'object'),
  resumo_ia boolean not null default false,
  resumo_estilo text not null default '' check (length(resumo_estilo) <= 300),
  icone bytea check (octet_length(icone) <= 2000000), -- PNG 512x512 do app do painel; nulo = ícone padrão
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid
);
insert into sports.push_config (id) values (true) on conflict do nothing;
alter table sports.push_config enable row level security;
revoke all on sports.push_config from public;
do $$ begin
  revoke all on sports.push_config from anon, authenticated;
exception when undefined_object then null; end $$;
commit;
