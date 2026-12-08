// Migração 20261207 (a Jornada de Estreia não conta como "review atualizada") em PostgreSQL 17, com
// postgres não superusuário. Parte do estado de produção lido em 07/12/2026 (os dois gatilhos de games,
// que o rollback restaura). Reproduz o defeito, aplica a correção e confere: mudança só na Jornada não
// grava evento nem mexe em review_updated_at; mudança real da review continua gravando; eventos
// existentes intactos; privilégios e search_path; idempotência; rollback e reaplicação.
// As gravações usam service_role, como o site (Admin e /api/agent/journey).
import pg from "pg";
import { readFileSync } from "node:fs";

const repo = process.env.REPO;
const replica = process.argv[2];
const read = (p) => readFileSync(`${repo}/${p}`, "utf8");
const MIGRATION = "supabase/migrations/20261207_review_ignora_jornada_estreia.sql";
const ROLLBACK = "supabase/rollbacks/20261207_review_ignora_jornada_estreia_rollback.sql";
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

const DB = "rj";
await admin.query(`create database ${DB} owner postgres`);
const setup = new pg.Client({ ...base, user: ADMIN, database: DB });
await setup.connect();
await setup.query(`grant usage on schema public to postgres, anon, authenticated, service_role;
  alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;`);
await setup.end();
const db = new pg.Client({ ...base, user: "postgres", database: DB });
await db.connect();
await db.query(readFileSync(replica, "utf8"));
// Estado de produção (07/12/2026): o rollback recria exatamente os dois gatilhos lidos em produção.
await db.query(read(ROLLBACK));
await db.query(`revoke execute on function public.trg_games_history() from public, anon, authenticated;
  revoke execute on function public.trg_games_history_prepare() from public, anon, authenticated;`);

async function asService(text, params) {
  const c = new pg.Client({ ...base, user: "authenticator", database: DB });
  await c.connect();
  try { await c.query("set role service_role"); return (await c.query(text, params)).rows; } finally { await c.end(); }
}
const REVIEW = { nota: "9", texto: "Ótimo jogo.", __achievementActivityNumbers: { a1: 1 } };
const journey = (ids, meta = {}) => ({ status: "in_progress", achievementIds: ids, achievementMeta: meta });
const setReview = (slug, review) => asService(`update public.games set review = $2::jsonb where slug = $1`, [slug, JSON.stringify(review)]);
const reviewUpdates = async (slug) => (await db.query(`select id, source_id from public.journey_history_events where event_type = 'review_updated' and game_slug = $1 order by created_at, id`, [slug])).rows;
const gameRow = async (slug) => (await db.query(`select review, review_created_at, review_updated_at from public.games where slug = $1`, [slug])).rows[0];
const allEvents = async () => (await db.query(`select id, event_type, source_id, event_at from public.journey_history_events order by id`)).rows;

await asService(`insert into public.games (slug, title, review) values ('jogo-rj', 'Jogo RJ', $1::jsonb), ('jogo-sem-review', 'Sem review', null)`, [JSON.stringify(REVIEW)]);

// 1. O defeito, como em produção.
await setReview("jogo-rj", { ...REVIEW, __firstJourney: journey([]) });
check("1. antes: anotar a Jornada grava um 'review_updated'", (await reviewUpdates("jogo-rj")).length === 1);
const eventsBefore = await allEvents();

// 2. Correção.
const applyErr = await err(db.query(read(MIGRATION)));
check("2. migração aplicada por postgres não superusuário", applyErr === null, applyErr?.message);

const before = await gameRow("jogo-rj");
await setReview("jogo-rj", { ...before.review, __firstJourney: journey(["a1"], { a1: { episode: "EP 1", date: "2026-12-05" } }) });
let after = await gameRow("jogo-rj");
check("3. só a Jornada muda: nenhum evento novo", (await reviewUpdates("jogo-rj")).length === 1);
check("4. só a Jornada muda: review_updated_at não muda", after.review_updated_at.getTime() === before.review_updated_at.getTime());
check("5. a Jornada foi gravada e o resto da review ficou igual",
  after.review.__firstJourney.achievementIds[0] === "a1" && after.review.texto === REVIEW.texto && after.review.__achievementActivityNumbers.a1 === 1);

await setReview("jogo-rj", { ...after.review, texto: "Ótimo jogo, revisado." });
const edited = await gameRow("jogo-rj");
check("6. texto da review muda: grava 'review_updated'", (await reviewUpdates("jogo-rj")).length === 2);
check("7. texto da review muda: review_updated_at avança", edited.review_updated_at > after.review_updated_at);

await setReview("jogo-rj", { ...edited.review, nota: "10", __firstJourney: journey(["a1", "a2"]) });
check("8. review e Jornada mudam juntas: grava 'review_updated'", (await reviewUpdates("jogo-rj")).length === 3);

await setReview("jogo-sem-review", { __firstJourney: journey(["b1"]) });
const onlyJourney = await gameRow("jogo-sem-review");
check("9. jogo sem review, só com a Jornada: nenhum evento de review", onlyJourney.review_created_at === null &&
  (await db.query(`select count(*)::int n from public.journey_history_events where game_slug = 'jogo-sem-review' and event_type like 'review%'`)).rows[0].n === 0);
await setReview("jogo-sem-review", { ...onlyJourney.review, texto: "Primeira review." });
const created = (await db.query(`select event_type from public.journey_history_events where game_slug = 'jogo-sem-review' and event_type like 'review%'`)).rows.map((r) => r.event_type);
const firstReview = await gameRow("jogo-sem-review");
const gameEvents = (await db.query(`select event_type, source_id from public.journey_history_events where game_slug = 'jogo-sem-review' order by created_at`)).rows;
check("10. primeira review escrita depois da Jornada grava review_created_at e 'review_created'",
  created.join() === "review_created" && firstReview.review_created_at !== null,
  JSON.stringify({ created, review_created_at: firstReview.review_created_at, gameEvents }));

const kept = (await allEvents()).filter((e) => eventsBefore.some((b) => b.id === e.id));
check("11. eventos que já existiam ficam intactos", JSON.stringify(kept) === JSON.stringify(eventsBefore) && eventsBefore.length > 0, `${eventsBefore.length} antes`);

const fns = (await db.query(`select p.oid::regprocedure::text fn, p.prosecdef, coalesce(array_to_string(p.proconfig, ','), '') cfg,
    has_function_privilege('anon', p.oid, 'execute') anon, has_function_privilege('authenticated', p.oid, 'execute') auth
  from pg_proc p where p.oid in ('public.trg_games_history()'::regprocedure, 'public.trg_games_history_prepare()'::regprocedure, 'public.review_without_first_journey(jsonb)'::regprocedure) order by 1`)).rows;
const byName = Object.fromEntries(fns.map((f) => [f.fn, f]));
check("12. gatilhos mantêm SECURITY DEFINER, search_path=public e sem execução para anon/authenticated",
  ["trg_games_history()", "trg_games_history_prepare()"].every((n) => byName[n]?.prosecdef === true && byName[n].cfg === "search_path=public" && !byName[n].anon && !byName[n].auth), JSON.stringify(fns));
const helper = byName["review_without_first_journey(jsonb)"];
check("13. função nova: search_path vazio e sem execução para anon/authenticated", helper?.cfg === 'search_path=""' && !helper.anon && !helper.auth, JSON.stringify(helper));

const replay = await err(db.query(read(MIGRATION)));
check("14. reaplicar a migração não muda nada (idempotente)", replay === null && (await reviewUpdates("jogo-rj")).length === 3, replay?.message);

// 3. Rollback e reaplicação.
const rbErr = await err(db.query(read(ROLLBACK)));
const helperGone = (await db.query(`select to_regprocedure('public.review_without_first_journey(jsonb)') is null gone`)).rows[0].gone;
const cur = await gameRow("jogo-rj");
await setReview("jogo-rj", { ...cur.review, __firstJourney: journey(["a1", "a2", "a3"]) });
check("15. rollback volta o comportamento anterior sem apagar eventos", rbErr === null && helperGone && (await reviewUpdates("jogo-rj")).length === 4, rbErr?.message);
const again = await err(db.query(read(MIGRATION)));
const cur2 = await gameRow("jogo-rj");
await setReview("jogo-rj", { ...cur2.review, __firstJourney: journey(["a1"]) });
check("16. reaplicar depois do rollback funciona", again === null && (await reviewUpdates("jogo-rj")).length === 4, again?.message);

// 4. Migração 20261207_review_vazia_nao_conta: lista vazia não conta como review.
const VAZIA_MIGRATION = "supabase/migrations/20261207_review_vazia_nao_conta.sql";
const VAZIA_ROLLBACK = "supabase/rollbacks/20261207_review_vazia_nao_conta_rollback.sql";
// O formulário do Admin grava a review vazia assim (como o Monster Hunter World em 07/12/2026).
const EMPTY_FORM = { nota: "", label: "", analysis: "", positivos: [], negativos: [], pontosPositivos: [], pontosNegativos: [], pros: [], cons: [] };
const meaningful = async (review) => (await db.query(`select public.is_meaningful_review($1::jsonb) m`, [review === undefined ? null : JSON.stringify(review)])).rows[0].m;

await db.query(read(VAZIA_ROLLBACK)); // estado de produção
check("17. antes: formulário vazio conta como review", (await meaningful(EMPTY_FORM)) === true);
const vaziaErr = await err(db.query(read(VAZIA_MIGRATION)));
check("18. migração 'review vazia' aplicada por postgres não superusuário", vaziaErr === null, vaziaErr?.message);

const cases = [
  ["formulário vazio", EMPTY_FORM, false],
  ["só a Jornada", { __firstJourney: journey(["x"]) }, false],
  ["lista com texto em branco", { positivos: ["", "  "] }, false],
  ["null", undefined, false],
  ["objeto vazio", {}, false],
  ["lista com um item", { ...EMPTY_FORM, pontosNegativos: ["Câmera ruim"] }, true],
  ["lista de objetos", { negativos: [{ texto: "x" }] }, true],
  ["nota", { ...EMPTY_FORM, nota: "8" }, true],
  ["texto", { texto: "Bom." }, true],
];
const got = [];
for (const [label, review, want] of cases) got.push([label, await meaningful(review), want]);
check("19. regra nova: vazio é false, conteúdo é true, nunca NULL", got.every(([, m, w]) => m === w), JSON.stringify(got.filter(([, m, w]) => m !== w)));

// Jogo em andamento com o formulário vazio e a Jornada (o caso do Monster Hunter World).
await asService(`insert into public.games (slug, title, review) values ('jogo-vazio', 'Vazio', $1::jsonb)`, [JSON.stringify({ ...EMPTY_FORM, __firstJourney: journey([]) })]);
const vazio0 = await gameRow("jogo-vazio");
await setReview("jogo-vazio", { ...vazio0.review, nota: "", __firstJourney: journey(["c1"]) });
const reviewEvents = async (slug) => (await db.query(`select event_type from public.journey_history_events where game_slug = $1 and event_type like 'review%' order by created_at`, [slug])).rows.map((r) => r.event_type);
check("20. formulário vazio + Jornada: sem data de review e sem eventos de review",
  vazio0.review_created_at === null && (await gameRow("jogo-vazio")).review_created_at === null && (await reviewEvents("jogo-vazio")).length === 0);
await setReview("jogo-vazio", { ...(await gameRow("jogo-vazio")).review, texto: "Review de verdade." });
const escrita = await gameRow("jogo-vazio");
check("21. review escrita depois: ganha data de criação e 'review_created', sem 'review_updated'",
  escrita.review_created_at !== null && (await reviewEvents("jogo-vazio")).join() === "review_created", JSON.stringify(await reviewEvents("jogo-vazio")));

const fn = (await db.query(`select coalesce(array_to_string(p.proconfig, ','), '') cfg, has_function_privilege('anon', p.oid, 'execute') anon
  from pg_proc p where p.oid = 'public.is_meaningful_review(jsonb)'::regprocedure`)).rows[0];
check("22. is_meaningful_review mantém search_path vazio", fn.cfg === 'search_path=""', JSON.stringify(fn));

const vaziaReplay = await err(db.query(read(VAZIA_MIGRATION)));
const vaziaRb = await err(db.query(read(VAZIA_ROLLBACK)));
const voltou = await meaningful(EMPTY_FORM);
const vaziaAgain = await err(db.query(read(VAZIA_MIGRATION)));
check("23. reaplicar, desfazer e aplicar de novo funcionam",
  vaziaReplay === null && vaziaRb === null && voltou === true && vaziaAgain === null && (await meaningful(EMPTY_FORM)) === false,
  [vaziaReplay, vaziaRb, vaziaAgain].filter(Boolean).map((e) => e.message).join(" | "));

await db.end();
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} verificações passaram`);
await admin.end();
process.exit(ok === results.length ? 0 : 1);
