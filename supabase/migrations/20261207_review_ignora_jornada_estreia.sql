-- Histórico: a Jornada de Estreia deixa de contar como "review atualizada".
--
-- A Jornada de Estreia fica em games.review.__firstJourney (Admin e aplicativo, rota
-- /api/agent/journey). Os gatilhos de games (definições lidas em produção em 07/12/2026) tratavam
-- qualquer mudança no JSON da review como edição da review: trg_games_history_prepare atualizava
-- review_updated_at e trg_games_history gravava um evento 'review_updated', que entra no total anual
-- de "reviews atualizadas". Cada envio da Jornada (um EP novo, uma conquista anotada) virava uma
-- "review atualizada", sem o texto da review ter mudado.
--
-- Defeito relacionado (encontrado no teste de integração): public.is_meaningful_review devolve NULL,
-- e não false, para um objeto sem campos de review (ex.: só {"__firstJourney": ...}). No preparo,
-- "not is_meaningful_review(old.review)" virava NULL e a primeira review escrita DEPOIS da Jornada
-- ficava sem review_created_at e sem o evento 'review_created'.
--
-- Correção mínima, sem alterar dados existentes:
--   - public.review_without_first_journey(jsonb): a review sem a chave __firstJourney;
--   - os dois gatilhos comparam a review SEM a Jornada. Mudança só na Jornada não mexe em
--     review_updated_at nem grava evento; mudança no conteúdo da review continua gravando;
--   - no preparo, a review anterior sem conteúdo conta como "sem review" (coalesce ... false).
-- O resto dos dois gatilhos fica idêntico ao de produção. Eventos já gravados não são tocados.
-- Reverso: supabase/rollbacks/20261207_review_ignora_jornada_estreia_rollback.sql
begin;

do $$
begin
  if to_regprocedure('public.trg_games_history_prepare()') is null
     or to_regprocedure('public.trg_games_history()') is null
     or to_regprocedure('public.is_meaningful_review(jsonb)') is null
     or to_regprocedure('public.upsert_journey_history_event(text, text, date, timestamptz, text, uuid, text, text, integer, jsonb)') is null then
    raise exception 'As funções de histórico de games não existem como esperado; nada foi alterado.';
  end if;
end $$;

create or replace function public.review_without_first_journey(p_review jsonb)
returns jsonb
language sql
immutable
set search_path to ''
as $function$
  select case when jsonb_typeof(p_review) = 'object' then p_review - '__firstJourney' else p_review end;
$function$;

revoke execute on function public.review_without_first_journey(jsonb) from public, anon, authenticated;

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
  -- A Jornada de Estreia (__firstJourney) não conta como edição da review.
  if public.is_meaningful_review(new.review) then
    if tg_op = 'INSERT' then
      if new.review_created_at is null then
        new.review_created_at := now();
      end if;
      new.review_updated_at := coalesce(new.review_updated_at, now());
    elsif public.review_without_first_journey(old.review) is distinct from public.review_without_first_journey(new.review) then
      -- coalesce: is_meaningful_review devolve NULL (não false) para um objeto sem campos de review,
      -- como {"__firstJourney": ...}; sem ele, a primeira review depois da Jornada não teria data.
      if not coalesce(public.is_meaningful_review(old.review), false) and new.review_created_at is null then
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

  -- Alteração de review (a Jornada de Estreia em __firstJourney não conta).
  if tg_op = 'UPDATE'
     and public.is_meaningful_review(new.review)
     and public.is_meaningful_review(old.review)
     and public.review_without_first_journey(old.review) is distinct from public.review_without_first_journey(new.review)
     and new.review_updated_at is not null then
    perform public.upsert_journey_history_event(
      'default', 'review_updated', new.review_updated_at::date, new.review_updated_at,
      new.slug, null, 'games', new.id::text || ':' || new.review_updated_at::text, 0, jsonb_build_object('title', new.title)
    );
  end if;

  return new;
end;
$function$;

commit;
