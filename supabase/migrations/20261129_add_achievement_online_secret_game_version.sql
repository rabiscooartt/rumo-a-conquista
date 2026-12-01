-- Parte D (preparação da sessão de gameplay). Migração só aditiva: nenhuma linha existente muda
-- de comportamento, porque todos os campos novos começam no valor neutro.
--
--  * achievements.is_online: conquista que exige jogo online (multijogador, cooperativo,
--    servidores). Na versão não oficial do jogo, fica fora da Maestria e das sugestões.
--    Não tem relação com is_hidden (que tira a conquista do site).
--  * achievements.is_secret: conquista secreta (spoiler). No modo sem spoiler do overlay,
--    o nome dela não aparece. Continua visível e contando normalmente no site.
--  * games.achievement_version: versão em que o jogo é jogado ('official' ou 'unofficial').
--    Define se as conquistas online contam para a Maestria.

-- Colunas já existentes em Production, criadas fora do repositório; aqui só para a réplica.
alter table public.achievements add column if not exists source text not null default 'manual';
alter table public.achievements add column if not exists external_id text;
alter table public.achievements add column if not exists official_image text;

alter table public.achievements add column if not exists is_online boolean not null default false;
alter table public.achievements add column if not exists is_secret boolean not null default false;

alter table public.games add column if not exists achievement_version text not null default 'official';
alter table public.games drop constraint if exists games_achievement_version_check;
alter table public.games
  add constraint games_achievement_version_check
  check (achievement_version in ('official', 'unofficial'));
