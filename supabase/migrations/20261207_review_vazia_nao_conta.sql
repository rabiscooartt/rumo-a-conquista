-- Review vazia não conta como review.
--
-- public.is_meaningful_review decide se um jogo "tem review" (gatilhos de games: data de criação da
-- review, eventos 'review_created' e 'review_updated'). A definição lida em produção em 07/12/2026
-- considerava qualquer lista em positivos/pontosPositivos/negativos/pontosNegativos como conteúdo,
-- mesmo vazia. O formulário do Admin grava essas listas vazias, então um jogo sem review escrita
-- (ex.: Monster Hunter World, ainda em andamento) já "tinha review": cada salvamento virava
-- 'review_updated', e a review escrita de verdade não ganharia data de criação nem 'review_created'.
--
-- Correção: uma lista só conta se tiver ao menos um item com texto. O resto da regra fica igual.
-- A função passa a devolver sempre true/false (antes podia devolver NULL). Nenhum dado é alterado.
-- Reverso: supabase/rollbacks/20261207_review_vazia_nao_conta_rollback.sql
begin;

do $$
begin
  if to_regprocedure('public.is_meaningful_review(jsonb)') is null then
    raise exception 'public.is_meaningful_review(jsonb) não existe; nada foi alterado.';
  end if;
end $$;

create or replace function public.is_meaningful_review(p_review jsonb)
returns boolean
language sql
immutable
set search_path to ''
as $function$
  select coalesce(
    p_review is not null and p_review <> 'null'::jsonb and (
      coalesce(trim(p_review->>'nota'), '') <> ''
      or coalesce(trim(p_review->>'resumo'), '') <> ''
      or coalesce(trim(p_review->>'texto'), '') <> ''
      or coalesce(trim(p_review->>'review'), '') <> ''
      or coalesce(trim(p_review->>'analysis'), '') <> ''
      or coalesce(trim(p_review->>'text'), '') <> ''
      or coalesce(trim(p_review->>'summary'), '') <> ''
      or coalesce(trim(p_review->>'label'), '') <> ''
      -- Listas: só contam com ao menos um item com texto.
      or exists (
        select 1
        from unnest(array['positivos', 'pontosPositivos', 'negativos', 'pontosNegativos']) as k(key)
        cross join lateral jsonb_array_elements(
          case when jsonb_typeof(p_review->k.key) = 'array' then p_review->k.key else '[]'::jsonb end
        ) as item(value)
        where coalesce(trim(item.value #>> '{}'), '') <> ''
      )
    ),
    false
  );
$function$;

commit;
