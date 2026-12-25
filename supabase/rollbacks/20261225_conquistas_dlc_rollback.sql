-- Desfaz supabase/migrations/20261225_conquistas_dlc.sql: remove a coluna achievements.dlc
-- (a separação entre jogo base e DLC feita no Admin se perde).
-- Antes de rodar, publique uma versão do site que não leia mais a coluna.
begin;

alter table public.achievements drop column if exists dlc;

commit;
