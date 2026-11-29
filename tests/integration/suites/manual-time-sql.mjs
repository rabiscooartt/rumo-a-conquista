// Migração 20261130 (tempo total manual) em PostgreSQL 17, com postgres não superusuário.
// Parte do estado de produção lido em 29/11/2026: as duas restrições de tipo de evento e o corpo atual
// de log_manual_game_total_time (sem tratamento de conflito, search_path vazio). Reproduz o defeito,
// aplica a correção, confere idempotência, eventos existentes, restrições, privilégios, recusa sem a
// restrição nova, rollback e reaplicação. As gravações usam service_role, como o Admin do site.
import pg from "pg";
import { readFileSync } from "node:fs";

const repo = process.env.REPO;
const replica = process.argv[2];
const read = (p) => readFileSync(`${repo}/${p}`, "utf8");
const MIGRATION = "supabase/migrations/20261130_corrigir_tempo_manual_historico.sql";
const ROLLBACK = "supabase/rollbacks/20261130_corrigir_tempo_manual_historico_rollback.sql";
const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "✔" : "✘"} ${name}${detail ? ` — ${String(detail).slice(0, 200)}` : ""}`); };
const err = async (p) => { try { await p; return null; } catch (e) { return e; } };

const base = { host: process.env.PGHOST ?? "127.0.0.1", port: Number(process.env.PGPORT ?? 55433) };
const ADMIN = process.env.PG_ADMIN_USER ?? "supabase_admin";
const admin = new pg.Client({ ...base, user: ADMIN, database: "postgres" });
await admin.connect();
await admin.query(`
  create role postgres login createrole bypassrls inherit;
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
  create role authenticator login noinherit;
  grant anon to authenticator with inherit false; grant authenticated to authenticator with inherit false; grant service_role to authenticator with inherit false;
  grant anon, authenticated, service_role, authenticator to postgres with admin option;`);

// Corpo de produção (29/11/2026) = o que o rollback restaura.
const PROD_FUNCTION = read(ROLLBACK).match(/create or replace function public\.log_manual_game_total_time\(\)[\s\S]*?\$function\$;/)[0];
const OLD_TYPES = `'game_registered', 'game_started', 'game_completed', 'play_session', 'achievement_unlocked', 'review_created', 'review_updated'`;

async function productionLikeDb(name, { withNewConstraint = true } = {}) {
  await admin.query(`create database ${name} owner postgres`);
  const setup = new pg.Client({ ...base, user: ADMIN, database: name });
  await setup.connect();
  await setup.query(`grant usage on schema public to postgres, anon, authenticated, service_role;
    alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;`);
  await setup.end();
  const db = new pg.Client({ ...base, user: "postgres", database: name });
  await db.connect();
  await db.query(readFileSync(replica, "utf8"));
  await db.query(`alter table public.journey_history_events add constraint journey_history_events_type_check check (event_type = any (array[${OLD_TYPES}]))`);
  if (withNewConstraint) {
    await db.query(`alter table public.journey_history_events add constraint journey_history_events_event_type_check check (event_type = any (array[${OLD_TYPES}, 'game_total_played_time_set']))`);
  }
  await db.query(`alter table public.journey_history_events add constraint journey_history_events_minutes_check check (played_minutes >= 0)`);
  await db.query(PROD_FUNCTION);
  return db;
}
async function asService(dbName, text, params) {
  const c = new pg.Client({ ...base, user: "authenticator", database: dbName });
  await c.connect();
  try { await c.query("set role service_role"); return (await c.query(text, params)).rows; } finally { await c.end(); }
}

const db = await productionLikeDb("mt");
await db.query(`insert into public.games (slug, title) values ('jogo-mt', 'Jogo MT'), ('jogo-outro', 'Jogo Outro')`);
const manualEvents = async (slug) => (await db.query(`select played_minutes, metadata from public.journey_history_events where event_type = 'game_total_played_time_set' and game_slug = $1`, [slug])).rows;
const otherEvents = async () => (await db.query(`select id, event_type, played_minutes, source_id from public.journey_history_events where event_type <> 'game_total_played_time_set' order by id`)).rows;

// 1. O defeito, como em produção.
const bug = await err(asService("mt", `update public.games set manual_total_played_minutes = 90 where slug = 'jogo-mt'`));
check("1. antes: salvar o tempo manual falha (23514 em journey_history_events_type_check)", bug?.code === "23514" && /journey_history_events_type_check/.test(bug.message), bug?.message);
const eventsBefore = await otherEvents();

// 2. Correção.
const applyErr = await err(db.query(read(MIGRATION)));
check("2. migração aplicada por postgres não superusuário", applyErr === null, applyErr?.message);
const constraints = (await db.query(`select conname from pg_constraint where conrelid = 'public.journey_history_events'::regclass and contype = 'c' order by conname`)).rows.map((r) => r.conname);
check("3. só a restrição redundante saiu", constraints.join() === "journey_history_events_event_type_check,journey_history_events_minutes_check", constraints.join());

const first = await err(asService("mt", `update public.games set manual_total_played_minutes = 90 where slug = 'jogo-mt'`));
let rows = await manualEvents("jogo-mt");
check("4. salvar o tempo manual funciona e registra o evento", first === null && rows.length === 1 && rows[0].played_minutes === 90, first?.message ?? JSON.stringify(rows));
const second = await err(asService("mt", `update public.games set manual_total_played_minutes = 150, hours = '2h 30min' where slug = 'jogo-mt'`));
rows = await manualEvents("jogo-mt");
check("5. segunda gravação do mesmo jogo: sem erro de duplicidade, um evento com o total mais recente", second === null && rows.length === 1 && rows[0].played_minutes === 150, second?.message ?? JSON.stringify(rows));
await asService("mt", `update public.games set manual_total_played_minutes = 150, subtitle = 'x' where slug = 'jogo-mt'`);
await asService("mt", `update public.games set manual_total_played_minutes = null where slug = 'jogo-outro'`);
await asService("mt", `update public.games set manual_total_played_minutes = 0 where slug = 'jogo-outro'`);
check("6. mesmo valor, nulo ou zero: salva sem criar evento", (await manualEvents("jogo-mt")).length === 1 && (await manualEvents("jogo-outro")).length === 0);
await asService("mt", `update public.games set manual_total_played_minutes = 45 where slug = 'jogo-outro'`);
check("7. eventos por jogo: cada jogo com o seu", (await manualEvents("jogo-outro"))[0]?.played_minutes === 45 && (await manualEvents("jogo-mt"))[0]?.played_minutes === 150);
const eventsAfter = await otherEvents();
check("8. eventos históricos existentes intactos", JSON.stringify(eventsAfter.filter((e) => eventsBefore.some((b) => b.id === e.id))) === JSON.stringify(eventsBefore) && eventsBefore.length > 0, `${eventsBefore.length} antes, ${eventsAfter.length} depois`);
const invalid = await err(db.query(`insert into public.journey_history_events (owner_key, event_type, event_date, source_table, source_id) values ('default', 'tipo_invalido', current_date, 'games', 'x')`));
check("9. a restrição que ficou continua recusando tipos inválidos", invalid?.code === "23514" && /event_type_check/.test(invalid.message), invalid?.message);
const fn = (await db.query(`select coalesce(array_to_string(proconfig, ','), '') cfg, prosecdef, has_function_privilege('service_role', oid, 'execute') svc from pg_proc where oid = 'public.log_manual_game_total_time()'::regprocedure`)).rows[0];
check("10. função mantém search_path vazio, SECURITY INVOKER e privilégios", fn.cfg === 'search_path=""' && fn.prosecdef === false && fn.svc === true, JSON.stringify(fn));
const replay = await err(db.query(read(MIGRATION)));
check("11. reaplicar a migração não muda nada (idempotente)", replay === null && (await manualEvents("jogo-mt")).length === 1, replay?.message);

// 3. Recusa sem a restrição nova.
const noNew = await productionLikeDb("mt_sem_nova", { withNewConstraint: false });
const refused = await err(noNew.query(read(MIGRATION)));
await noNew.query("rollback").catch(() => {});
const stillOld = (await noNew.query(`select count(*)::int n from pg_constraint where conname = 'journey_history_events_type_check'`)).rows[0].n;
check("12. sem a restrição nova, a migração recusa e não altera nada", refused !== null && /não existe/.test(refused.message) && stillOld === 1, refused?.message);
await noNew.end();

// 4. Rollback e reaplicação.
const rbErr = await err(db.query(read(ROLLBACK)));
const restored = (await db.query(`select convalidated from pg_constraint where conname = 'journey_history_events_type_check'`)).rows[0];
check("13. rollback recria a restrição antiga (NOT VALID) sem apagar os eventos gravados", rbErr === null && restored?.convalidated === false && (await manualEvents("jogo-mt")).length === 1, rbErr?.message ?? JSON.stringify(restored));
const bugAgain = await err(asService("mt", `update public.games set manual_total_played_minutes = 200 where slug = 'jogo-mt'`));
check("14. depois do rollback, o comportamento anterior volta (recusa)", bugAgain?.code === "23514", bugAgain?.message);
const again = await err(db.query(read(MIGRATION)));
const after = await err(asService("mt", `update public.games set manual_total_played_minutes = 200 where slug = 'jogo-mt'`));
check("15. reaplicar depois do rollback funciona", again === null && after === null && (await manualEvents("jogo-mt"))[0]?.played_minutes === 200, again?.message ?? after?.message);

await db.end();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} verificações passaram`);
await admin.end();
process.exit(ok === results.length ? 0 : 1);
