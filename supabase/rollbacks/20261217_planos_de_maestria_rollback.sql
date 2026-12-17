-- Desfaz 20261217_planos_de_maestria.sql. Os planos de Maestria guardados são perdidos.
begin;
drop table if exists public.game_mastery_plans;
commit;
