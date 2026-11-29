-- Desfaz supabase/migrations/20261130_corrigir_tempo_manual_historico.sql: volta a função ao INSERT sem
-- tratamento de conflito (definição lida em produção em 29/11/2026) e recria a restrição antiga.
-- A restrição volta como NOT VALID: passa a valer para novas gravações sem reprovar eventos
-- 'game_total_played_time_set' gravados enquanto a correção esteve ativa (nenhum dado é apagado).
begin;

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
    );
  END IF;

  RETURN NEW;
END;
$function$;

alter table public.journey_history_events
  add constraint journey_history_events_type_check
  check (event_type = any (array['game_registered'::text, 'game_started'::text, 'game_completed'::text, 'play_session'::text,
                                 'achievement_unlocked'::text, 'review_created'::text, 'review_updated'::text]))
  not valid;

commit;
