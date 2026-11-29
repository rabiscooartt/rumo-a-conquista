-- Desfaz supabase/migrations/20261129_endurecer_funcoes_advisor.sql, voltando aos privilégios e ao
-- search_path anteriores (padrão do PostgreSQL: EXECUTE para public; search_path herdado da sessão).
begin;

grant execute on function public.trg_achievement_progress_history() to public, anon, authenticated;
grant execute on function public.trg_achievement_progress_prepare() to public, anon, authenticated;
grant execute on function public.trg_games_history() to public, anon, authenticated;
grant execute on function public.trg_games_history_prepare() to public, anon, authenticated;
grant execute on function public.trg_journey_entries_history() to public, anon, authenticated;

alter function public.set_updated_at() reset search_path;
alter function public.is_meaningful_review(jsonb) reset search_path;
alter function public.log_manual_game_total_time() reset search_path;

commit;
