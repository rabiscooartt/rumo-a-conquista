-- Desfaz 20261209_dias_de_jogo.sql. Os dias de jogo avisados pelo agente são perdidos;
-- os EPs já gravados ao concluir a Jornada (review.__firstJourney.achievementMeta) ficam.
begin;
drop table if exists public.game_play_days;
commit;
