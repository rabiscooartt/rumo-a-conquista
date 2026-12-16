-- Desfaz supabase/migrations/20261216_ep_conquistas_pos_jornada.sql: remove as colunas
-- achievement_progress.episode e live_url (os EPs gravados nelas se perdem).
-- Antes de rodar, publique uma versão do site que não leia mais as colunas.
begin;

alter table public.achievement_progress drop column if exists live_url;
alter table public.achievement_progress drop column if exists episode;

commit;
