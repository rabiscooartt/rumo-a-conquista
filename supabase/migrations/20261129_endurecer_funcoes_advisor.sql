-- Endurecimento apontado pelo Security Advisor do Supabase (29/11/2026). Não muda dados nem comportamento.
--
-- 1. Funções de gatilho SECURITY DEFINER executáveis por anon/authenticated (10 avisos). Elas não são
--    chamáveis pela API (o PostgREST não expõe funções do tipo trigger), mas não precisam do privilégio:
--    o PostgreSQL só confere EXECUTE da função de gatilho ao criar o gatilho, não quando ele dispara.
--    As funções do ciclo de vida das imagens já seguem esse padrão (revoke all ... from public).
-- 2. search_path mutável em 3 funções (3 avisos): fixado em '' (vazio). Os corpos usam só funções do
--    pg_catalog (sempre pesquisado) e nomes qualificados com public.
--
-- Aplicação manual, com autorização, no SQL Editor. Reverso: supabase/rollbacks/20261129_endurecer_funcoes_advisor_rollback.sql
begin;

revoke execute on function public.trg_achievement_progress_history() from public, anon, authenticated;
revoke execute on function public.trg_achievement_progress_prepare() from public, anon, authenticated;
revoke execute on function public.trg_games_history() from public, anon, authenticated;
revoke execute on function public.trg_games_history_prepare() from public, anon, authenticated;
revoke execute on function public.trg_journey_entries_history() from public, anon, authenticated;

alter function public.set_updated_at() set search_path = '';
alter function public.is_meaningful_review(jsonb) set search_path = '';
alter function public.log_manual_game_total_time() set search_path = '';

commit;
