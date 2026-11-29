// Migração 20261129 (endurecimento do Security Advisor) em PostgreSQL 17, com postgres não superusuário:
// estado anterior, aplicação, privilégios, search_path, gatilhos ainda disparando como service_role
// (o papel com que o site grava), rollback e reaplicação.
import pg from "pg";
import { readFileSync } from "node:fs";

const repo = process.env.REPO;
const replica = process.argv[2];
const read = (p) => readFileSync(`${repo}/${p}`, "utf8");
const MIGRATION = "supabase/migrations/20261129_endurecer_funcoes_advisor.sql";
const ROLLBACK = "supabase/rollbacks/20261129_endurecer_funcoes_advisor_rollback.sql";
const TRIGGER_FUNCTIONS = ["trg_achievement_progress_history()", "trg_achievement_progress_prepare()", "trg_games_history()", "trg_games_history_prepare()", "trg_journey_entries_history()"];
const PATH_FUNCTIONS = ["set_updated_at()", "is_meaningful_review(jsonb)", "log_manual_game_total_time()"];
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

await admin.query("create database fh owner postgres");
const setup = new pg.Client({ ...base, user: ADMIN, database: "fh" });
await setup.connect();
// Como no Supabase: privilégios padrão do postgres para os papéis da API.
await setup.query(`grant usage on schema public to postgres, anon, authenticated, service_role;
  alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;`);
await setup.end();
const db = new pg.Client({ ...base, user: "postgres", database: "fh" });
await db.connect();
await db.query(readFileSync(replica, "utf8"));

const canExecute = async (role, fn) => (await db.query(`select has_function_privilege($1, $2, 'execute') ok`, [role, `public.${fn}`])).rows[0].ok;
const searchPath = async (fn) => (await db.query(`select coalesce(array_to_string(proconfig, ','), '') cfg from pg_proc where oid = $1::regprocedure`, [`public.${fn}`])).rows[0].cfg;
async function asService(text, params) {
  const c = new pg.Client({ ...base, user: "authenticator", database: "fh" });
  await c.connect();
  try { await c.query("set role service_role"); return (await c.query(text, params)).rows; } finally { await c.end(); }
}

// 1. Estado anterior, igual ao apontado pelo Security Advisor.
check("1. antes: anon e authenticated executam as funções de gatilho SECURITY DEFINER",
  (await Promise.all(TRIGGER_FUNCTIONS.flatMap((fn) => [canExecute("anon", fn), canExecute("authenticated", fn)]))).every(Boolean));

// 2. Aplicação por postgres (não superusuário), como no SQL Editor do Supabase.
const applyErr = await err(db.query(read(MIGRATION)));
check("2. migração aplicada por postgres não superusuário", applyErr === null, applyErr?.message);
const privs = await Promise.all(TRIGGER_FUNCTIONS.flatMap((fn) => [canExecute("anon", fn), canExecute("authenticated", fn)]));
check("3. anon e authenticated sem EXECUTE nas 5 funções de gatilho", privs.every((v) => v === false), JSON.stringify(privs));
check("4. service_role mantém EXECUTE (privilégio explícito)", (await Promise.all(TRIGGER_FUNCTIONS.map((fn) => canExecute("service_role", fn)))).every(Boolean));
const paths = await Promise.all(PATH_FUNCTIONS.map(searchPath));
check("5. search_path fixado nas 3 funções", paths.every((p) => p === 'search_path=""'), paths.join(" | "));

// 3. Gatilhos continuam disparando com o papel que o site usa para gravar.
const game = (await asService(`insert into public.games (slug, title, status, review) values ('jogo-fh', 'Jogo FH', 'completed', '{"nota": "9"}') returning id, completed_at, review_created_at`))[0];
check("6. games: preparo (completed_at e review_created_at) preenchido", game.completed_at !== null && game.review_created_at !== null);
const gameEvents = (await db.query(`select event_type from public.journey_history_events where game_slug = 'jogo-fh' order by event_type`)).rows.map((r) => r.event_type);
check("7. games: histórico registrado (game_registered, review_created)", gameEvents.join() === "game_registered,review_created", gameEvents.join());

const ach = (await asService(`insert into public.achievements (game_slug, legacy_id, title) values ('jogo-fh', 'fh-1', 'Conquista FH') returning id`))[0];
const prog = (await asService(`insert into public.achievement_progress (achievement_id, status) values ($1, 'completed') returning id, earned_at, updated_at`, [ach.id]))[0];
check("8. progresso: earned_at preenchido pelo gatilho de preparo", prog.earned_at !== null);
const unlocked = (await db.query(`select count(*)::int n from public.journey_history_events where event_type = 'achievement_unlocked' and achievement_id = $1`, [ach.id])).rows[0].n;
check("9. progresso: conquista registrada no histórico", unlocked === 1, String(unlocked));
await new Promise((r) => setTimeout(r, 20));
const upd = (await asService(`update public.achievement_progress set rank_override = 'Ouro' where id = $1 returning updated_at`, [prog.id]))[0];
check("10. set_updated_at (search_path vazio) atualiza updated_at", new Date(upd.updated_at) > new Date(prog.updated_at));
await asService(`update public.games set manual_total_played_minutes = 90 where slug = 'jogo-fh'`);
const manual = (await db.query(`select played_minutes from public.journey_history_events where event_type = 'game_total_played_time_set' and game_slug = 'jogo-fh'`)).rows;
check("11. log_manual_game_total_time (search_path vazio) registra o tempo manual", manual.length === 1 && manual[0].played_minutes === 90, JSON.stringify(manual));
const before = (await db.query(`select count(*)::int n from public.journey_history_events`)).rows[0].n;
await asService(`insert into public.journey_entries ("gameTitle", "gameSlug", date, notes, "playedMinutes") values ('Jogo FH', 'jogo-fh', current_date, 'sessão', 45)`);
const after = (await db.query(`select count(*)::int n from public.journey_history_events`)).rows[0].n;
check("12. journey_entries: gatilho de histórico continua disparando", after > before, `${before} → ${after}`);

// 4. Rollback e reaplicação.
const rbErr = await err(db.query(read(ROLLBACK)));
const restored = (await Promise.all(TRIGGER_FUNCTIONS.map((fn) => canExecute("anon", fn)))).every(Boolean);
const resetPaths = await Promise.all(PATH_FUNCTIONS.map(searchPath));
check("13. rollback devolve privilégios e search_path anteriores", rbErr === null && restored && resetPaths.every((p) => p === ""), rbErr?.message ?? resetPaths.join(" | "));
const again = await err(db.query(read(MIGRATION)));
check("14. reaplicar depois do rollback funciona", again === null, again?.message);

await db.end();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} verificações passaram`);
await admin.end();
process.exit(ok === results.length ? 0 : 1);
