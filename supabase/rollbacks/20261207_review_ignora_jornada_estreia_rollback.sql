-- Desfaz supabase/migrations/20261207_review_ignora_jornada_estreia.sql: volta os dois gatilhos de
-- games às definições lidas em produção em 07/12/2026 (qualquer mudança no JSON da review conta
-- como "review atualizada") e remove public.review_without_first_journey. Nenhum dado é apagado.
begin;

create or replace function public.trg_games_history_prepare()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  -- Quando o status vira concluído, grava a data automaticamente.
  if new.status = 'completed' then
    if tg_op = 'INSERT' then
      if new.completed_at is null then
        new.completed_at := now();
      end if;
    elsif old.status is distinct from new.status and new.completed_at is null then
      new.completed_at := now();
    end if;
  end if;

  -- Primeira review preenchida: cria data de cadastro da review.
  if public.is_meaningful_review(new.review) then
    if tg_op = 'INSERT' then
      if new.review_created_at is null then
        new.review_created_at := now();
      end if;
      new.review_updated_at := coalesce(new.review_updated_at, now());
    elsif old.review is distinct from new.review then
      if not public.is_meaningful_review(old.review) and new.review_created_at is null then
        new.review_created_at := now();
      end if;
      new.review_updated_at := now();
    end if;
  end if;

  return new;
end;
$function$;

create or replace function public.trg_games_history()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  -- Cadastro do jogo.
  if tg_op = 'INSERT' then
    perform public.upsert_journey_history_event(
      'default', 'game_registered', coalesce(new.created_at, now())::date, coalesce(new.created_at, now()),
      new.slug, null, 'games', new.id::text, 0, jsonb_build_object('title', new.title)
    );
  end if;

  -- Início do jogo.
  if new.started_at is not null then
    if tg_op = 'INSERT' then
      perform public.upsert_journey_history_event(
        'default', 'game_started', new.started_at::date, new.started_at,
        new.slug, null, 'games', new.id::text, 0, jsonb_build_object('title', new.title)
      );
    elsif old.started_at is distinct from new.started_at then
      perform public.upsert_journey_history_event(
        'default', 'game_started', new.started_at::date, new.started_at,
        new.slug, null, 'games', new.id::text, 0, jsonb_build_object('title', new.title)
      );
    end if;
  end if;

  -- Conclusão do jogo.
  if new.completed_at is not null then
    if tg_op = 'INSERT' then
      perform public.upsert_journey_history_event(
        'default', 'game_completed', new.completed_at::date, new.completed_at,
        new.slug, null, 'games', new.id::text, 0, jsonb_build_object('title', new.title)
      );
    elsif old.completed_at is distinct from new.completed_at then
      perform public.upsert_journey_history_event(
        'default', 'game_completed', new.completed_at::date, new.completed_at,
        new.slug, null, 'games', new.id::text, 0, jsonb_build_object('title', new.title)
      );
    end if;
  end if;

  -- Review criada.
  if new.review_created_at is not null and public.is_meaningful_review(new.review) then
    if tg_op = 'INSERT' then
      perform public.upsert_journey_history_event(
        'default', 'review_created', new.review_created_at::date, new.review_created_at,
        new.slug, null, 'games', new.id::text, 0, jsonb_build_object('title', new.title)
      );
    elsif old.review_created_at is distinct from new.review_created_at then
      perform public.upsert_journey_history_event(
        'default', 'review_created', new.review_created_at::date, new.review_created_at,
        new.slug, null, 'games', new.id::text, 0, jsonb_build_object('title', new.title)
      );
    end if;
  end if;

  -- Alteração de review.
  if tg_op = 'UPDATE'
     and public.is_meaningful_review(new.review)
     and public.is_meaningful_review(old.review)
     and old.review is distinct from new.review
     and new.review_updated_at is not null then
    perform public.upsert_journey_history_event(
      'default', 'review_updated', new.review_updated_at::date, new.review_updated_at,
      new.slug, null, 'games', new.id::text || ':' || new.review_updated_at::text, 0, jsonb_build_object('title', new.title)
    );
  end if;

  return new;
end;
$function$;

drop function if exists public.review_without_first_journey(jsonb);

commit;
