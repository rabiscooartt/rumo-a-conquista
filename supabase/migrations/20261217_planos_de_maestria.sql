-- Planejamento de Maestria de cada jogo (gerado no programa do PC pelo prompt do ChatGPT).
-- Privado: só o Admin e o programa (AGENT_SYNC_TOKEN) leem e gravam, pelo servidor (service role).
-- Fica fora de games.review porque o review sai no catálogo público. RLS ligado e nenhuma política.
-- Só aditiva: tabela nova; ao remover o jogo, o plano sai junto (cascade).
begin;

create table if not exists public.game_mastery_plans (
  game_slug text primary key references public.games(slug) on update cascade on delete cascade,
  plan jsonb not null,
  source text not null default 'agent' check (source in ('agent', 'admin')),
  updated_at timestamptz not null default now()
);

alter table public.game_mastery_plans enable row level security;
revoke all on table public.game_mastery_plans from anon, authenticated;

commit;
