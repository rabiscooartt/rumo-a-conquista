-- Desfaz supabase/migrations/20261207_review_vazia_nao_conta.sql: volta public.is_meaningful_review à
-- definição lida em produção em 07/12/2026 (qualquer lista, mesmo vazia, conta como review).
-- Nenhum dado é apagado.
begin;

create or replace function public.is_meaningful_review(p_review jsonb)
returns boolean
language sql
immutable
set search_path to ''
as $function$
  select p_review is not null and p_review <> 'null'::jsonb and ( coalesce(trim(p_review->>'nota'), '') <> '' or coalesce(trim(p_review->>'resumo'), '') <> '' or coalesce(trim(p_review->>'texto'), '') <> '' or coalesce(trim(p_review->>'review'), '') <> '' or coalesce(trim(p_review->>'analysis'), '') <> '' or coalesce(trim(p_review->>'text'), '') <> '' or coalesce(trim(p_review->>'summary'), '') <> '' or coalesce(trim(p_review->>'label'), '') <> '' or jsonb_typeof(p_review->'positivos') = 'array' or jsonb_typeof(p_review->'pontosPositivos') = 'array' or jsonb_typeof(p_review->'negativos') = 'array' or jsonb_typeof(p_review->'pontosNegativos') = 'array' );
$function$;

commit;
