-- Desfaz supabase/migrations/20261208_conquistas_perdiveis.sql: remove a coluna
-- achievements.is_missable (as marcas de perdível feitas no Admin se perdem).
-- Antes de rodar, publique uma versão do site que não leia mais a coluna.
begin;

alter table public.achievements drop column if exists is_missable;

commit;
