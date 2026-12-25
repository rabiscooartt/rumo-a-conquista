-- Jogo base e DLC na lista de conquistas.
--
-- achievements.dlc: nome da DLC a que a conquista pertence (ex.: 'Iceborne'); nulo = jogo base.
-- Serve para filtrar a lista na página do jogo. Não muda total, Maestria nem visibilidade.
--
-- Migração só aditiva: a coluna nova começa nula para todas as conquistas existentes.
-- Aplique ANTES de publicar o site que lê a coluna.
-- Reverso: supabase/rollbacks/20261225_conquistas_dlc_rollback.sql
begin;

alter table public.achievements add column if not exists dlc text;

comment on column public.achievements.dlc is
  'Nome da DLC da conquista; nulo = jogo base. Marcado no Admin, só para filtrar a lista.';

commit;
