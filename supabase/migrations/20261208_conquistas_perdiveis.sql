-- Conquistas perdíveis (Jornada de Estreia, etapa 1A).
--
-- achievements.is_missable: conquista que se perde se o jogador avançar sem fazê-la (ponto sem
-- retorno, escolha de história, item único). O Admin marca à mão ou colando a lista de um guia;
-- serve para avisar "faça antes de avançar". Não muda total, Maestria nem visibilidade no site.
--
-- Migração só aditiva: a coluna nova começa em false para todas as conquistas existentes.
-- Reverso: supabase/rollbacks/20261208_conquistas_perdiveis_rollback.sql
begin;

alter table public.achievements add column if not exists is_missable boolean not null default false;

comment on column public.achievements.is_missable is
  'Conquista perdível: some se o jogador avançar sem fazê-la. Marcada no Admin (Jornada de Estreia).';

commit;
