-- Corrige o salvamento do tempo total manual (games.manual_total_played_minutes).
--
-- Defeito em produção (verificado em 29/11/2026): o gatilho trg_games_manual_total_time chama
-- public.log_manual_game_total_time(), que grava o evento 'game_total_played_time_set'. Havia duas
-- restrições de tipo em journey_history_events:
--   - journey_history_events_event_type_check: aceita os 7 tipos + 'game_total_played_time_set';
--   - journey_history_events_type_check (antiga, redundante): só os 7 tipos.
-- A antiga recusava o evento (23514) e a gravação do jogo inteira falhava, inclusive a sincronização das
-- horas feita pelo Admin → Jornada. Além disso, o INSERT não tratava o índice único
-- (owner_key, source_table, source_id, event_type): a segunda gravação do mesmo jogo falharia (23505).
--
-- Correção mínima, sem alterar dados existentes:
--   1. remove a restrição antiga; a nova continua validando todos os tipos (superconjunto);
--   2. o registro passa a ser idempotente: um evento por jogo, atualizado com o total mais recente.
-- Reverso: supabase/rollbacks/20261130_corrigir_tempo_manual_historico_rollback.sql
begin;

do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_constraint
    where conrelid = 'public.journey_history_events'::regclass
      and conname = 'journey_history_events_event_type_check'
      and pg_catalog.pg_get_constraintdef(oid) like '%game_total_played_time_set%'
  ) then
    raise exception 'A restrição journey_history_events_event_type_check (com game_total_played_time_set) não existe; nada foi alterado.';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_indexes
    where schemaname = 'public' and tablename = 'journey_history_events' and indexname = 'journey_history_events_source_unique'
  ) then
    raise exception 'O índice journey_history_events_source_unique não existe; nada foi alterado.';
  end if;
end $$;

alter table public.journey_history_events drop constraint if exists journey_history_events_type_check;

create or replace function public.log_manual_game_total_time()
returns trigger
language plpgsql
set search_path to ''
as $function$
BEGIN
  IF NEW.manual_total_played_minutes IS DISTINCT FROM OLD.manual_total_played_minutes
     AND NEW.manual_total_played_minutes IS NOT NULL
     AND NEW.manual_total_played_minutes > 0
     AND EXISTS (
       SELECT 1
       FROM information_schema.tables
       WHERE table_schema = 'public'
         AND table_name = 'journey_history_events'
     ) THEN
    INSERT INTO public.journey_history_events (
      owner_key,
      event_type,
      event_date,
      event_at,
      game_slug,
      source_table,
      source_id,
      played_minutes,
      metadata
    ) VALUES (
      'default',
      'game_total_played_time_set',
      CURRENT_DATE,
      NOW(),
      NEW.slug,
      'games',
      NEW.id::text,
      NEW.manual_total_played_minutes,
      jsonb_build_object(
        'manual', true,
        'status', NEW.status
      )
    )
    ON CONFLICT (owner_key, source_table, source_id, event_type) DO UPDATE SET
      event_date = EXCLUDED.event_date,
      event_at = EXCLUDED.event_at,
      game_slug = EXCLUDED.game_slug,
      played_minutes = EXCLUDED.played_minutes,
      metadata = EXCLUDED.metadata;
  END IF;

  RETURN NEW;
END;
$function$;

commit;
