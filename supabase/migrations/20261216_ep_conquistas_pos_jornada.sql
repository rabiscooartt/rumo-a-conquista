-- EP e link da live das conquistas feitas DEPOIS da Jornada de Estreia.
--
-- Antes, o EP de qualquer conquista ia para games.review.__firstJourney.achievementMeta,
-- misturado com a Jornada. Agora as conquistas de fora da Jornada guardam o EP na própria
-- linha de progresso, junto da data (earned_at). A Jornada continua em achievementMeta.
--
-- episode:  rótulo do episódio, como "EP 23" (o mesmo formato do "Zerei o jogo").
-- live_url: link da live em que a conquista foi feita.
--
-- Migração só aditiva: as colunas novas começam vazias e nenhuma linha existente muda.
-- O site lê o EP antigo de achievementMeta quando as colunas estão vazias.
-- APLICAR ANTES de publicar a versão do site que lê as colunas.
-- Reverso: supabase/rollbacks/20261216_ep_conquistas_pos_jornada_rollback.sql
begin;

alter table public.achievement_progress add column if not exists episode text;
alter table public.achievement_progress add column if not exists live_url text;

comment on column public.achievement_progress.episode is
  'EP da live em que a conquista foi feita (fora da Jornada de Estreia). Ex.: EP 23.';
comment on column public.achievement_progress.live_url is
  'Link da live em que a conquista foi feita (fora da Jornada de Estreia).';

commit;
