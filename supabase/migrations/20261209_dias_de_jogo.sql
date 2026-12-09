-- Dias de jogo (Jornada de Estreia, etapa 3): cada dia em que o agente viu o jogo aberto.
--
-- O EP automático de cada conquista é "EP de início" + a posição do dia em que ela foi feita
-- entre os dias de jogo. Os dias vêm daqui (avisados pelo agente) e das datas dos desbloqueios.
-- Tabela própria, fora de games.review: os salvamentos do Admin regravam a review inteira e
-- qualquer chave nova nela contaria como "review atualizada" no histórico.
-- Só o servidor (service role) lê e grava: RLS ligado e nenhuma política.
begin;

create table if not exists public.game_play_days (
  game_slug text not null references public.games(slug) on update cascade on delete cascade,
  play_date date not null,
  source text not null default 'agent' check (source in ('agent', 'admin')),
  created_at timestamptz not null default now(),
  primary key (game_slug, play_date)
);

comment on table public.game_play_days is
  'Dias em que o jogo foi jogado (avisados pelo agente). Base do EP automático da Jornada de Estreia.';

alter table public.game_play_days enable row level security;
revoke all on table public.game_play_days from anon, authenticated;

commit;
