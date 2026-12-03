// Замер скорости отдельных операций на заданной базе (без параллельной нагрузки):
// сколько длится один вызов generate_task / check_task и запросы админки,
// и не сканируют ли они большие таблицы целиком.
//
// Запуск:  node load-test/bench.mjs [--db dbstud_load] [--n 60] [--admin-n 3]
// Результат: таблица в консоли + load-test/results/bench-<db>-<время>.json
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { ROOT, LOAD_DB, client } from "./lib.mjs";

const arg = (name, def) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : def;
};
const DB = arg("db", LOAD_DB);
const N = Number(arg("n", "60")); // итераций на каждую студенческую операцию (делится на 3 типа)
const ADMIN_N = Number(arg("admin-n", "3")); // повторов для тяжёлых запросов админки
const STUDENT_TIMEOUT = "5s"; // как в API (README): SET LOCAL statement_timeout
const ADMIN_TIMEOUT = "300s";
const WATCHED = ["users", "student_task_variants", "student_task_attempts", "task_templates", "task_placeholders"];

const c = client(DB);
const stats = client(DB);
await c.connect();
await stats.connect();

// ------------------------------------------------------------------ утилиты
const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
function summarize(ms) {
  const s = [...ms].sort((a, b) => a - b);
  const avg = s.reduce((a, b) => a + b, 0) / s.length;
  return { n: s.length, avg, p50: pct(s, 50), p95: pct(s, 95), max: s[s.length - 1] };
}

async function tableStats() {
  // статистика текущего сеанса сбрасывается в общую при простое; форсируем
  await c.query("SELECT pg_stat_force_next_flush()");
  await c.query("SELECT 1");
  await new Promise((r) => setTimeout(r, 50));
  await stats.query("SELECT pg_stat_clear_snapshot()");
  const { rows } = await stats.query(
    `SELECT relname, seq_scan, seq_tup_read, coalesce(idx_scan, 0) AS idx_scan
     FROM pg_stat_user_tables WHERE schemaname = 'public' AND relname = ANY($1)`,
    [WATCHED],
  );
  return Object.fromEntries(rows.map((r) => [r.relname, r]));
}
function statsDelta(a, b) {
  const out = {};
  for (const t of WATCHED) {
    if (!a[t] || !b[t]) continue;
    const seq = Number(b[t].seq_scan) - Number(a[t].seq_scan);
    const rows = Number(b[t].seq_tup_read) - Number(a[t].seq_tup_read);
    if (seq > 0) out[t] = { seq_scan: seq, seq_rows: rows };
  }
  return out;
}

/** Один вызов в своей транзакции, как в API: BEGIN; SET LOCAL statement_timeout; запрос; COMMIT. */
async function timed(sql, params, timeout = STUDENT_TIMEOUT) {
  await c.query("BEGIN");
  await c.query(`SET LOCAL statement_timeout = '${timeout}'`);
  const t = performance.now();
  try {
    const r = await c.query(sql, params);
    const ms = performance.now() - t;
    await c.query("COMMIT");
    return { ms, rows: r.rows };
  } catch (e) {
    const ms = performance.now() - t;
    await c.query("ROLLBACK");
    return { ms, error: e.message };
  }
}

const results = [];
async function measure(name, group, fn, iterations) {
  const before = await tableStats();
  const ms = [];
  const statuses = {};
  for (let i = 0; i < iterations; i++) {
    const r = await fn(i);
    ms.push(r.ms);
    const st = r.error ? "exception: " + r.error.slice(0, 60) : (r.status ?? "ok");
    statuses[st] = (statuses[st] ?? 0) + 1;
  }
  const after = await tableStats();
  const row = { name, group, ...summarize(ms), statuses, seq_scans: statsDelta(before, after) };
  results.push(row);
  const f = (x) => x.toFixed(1).padStart(8);
  console.log(
    `${name.padEnd(34)} n=${String(row.n).padStart(3)} avg${f(row.avg)} p50${f(row.p50)} p95${f(row.p95)} max${f(row.max)} мс  ` +
      JSON.stringify(statuses) +
      (Object.keys(row.seq_scans).length ? "  SEQ SCAN: " + JSON.stringify(row.seq_scans) : ""),
  );
  return row;
}

// ------------------------------------------------------------------ подготовка выборок (не замеряется)
const { rows: dbInfo } = await c.query(`
  SELECT (SELECT count(*) FROM users)::bigint                 AS users,
         (SELECT count(*) FROM task_templates)::int           AS templates,
         (SELECT reltuples::bigint FROM pg_class WHERE oid = 'student_task_variants'::regclass) AS variants,
         (SELECT reltuples::bigint FROM pg_class WHERE oid = 'student_task_attempts'::regclass) AS attempts,
         pg_size_pretty(pg_database_size(current_database()))  AS size`);
console.log(`\nБаза ${DB}:`, dbInfo[0], "\n");

const { rows: tplByType } = await c.query(
  "SELECT task_type, array_agg(id ORDER BY id) AS ids FROM task_templates GROUP BY task_type",
);
const templatesOf = Object.fromEntries(tplByType.map((r) => [r.task_type, r.ids.map(Number)]));
const TYPES = ["DML", "DDL", "VALUE"].filter((t) => templatesOf[t]?.length);

const { rows: userRows } = await c.query(
  `SELECT isu FROM users TABLESAMPLE SYSTEM (${dbInfo[0].users > 100000 ? 0.2 : 100}) ORDER BY random() LIMIT $1`,
  [N * 4],
);
const userIsus = userRows.map((r) => Number(r.isu));
const rnd = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Пары (студент, шаблон) без варианта — для «первой генерации»
const freshPairs = [];
for (let i = 0; freshPairs.length < N && i < N * 50; i++) {
  const type = TYPES[freshPairs.length % TYPES.length];
  const isu = rnd(userIsus);
  const tid = rnd(templatesOf[type]);
  if (freshPairs.some((p) => p.isu === isu && p.tid === tid)) continue;
  const { rowCount } = await c.query(
    "SELECT 1 FROM student_task_variants v JOIN users u ON u.id = v.student_id WHERE u.isu = $1 AND v.template_id = $2",
    [isu, tid],
  );
  if (rowCount === 0) freshPairs.push({ isu, tid, type });
}

// Существующие варианты — для повторной генерации и админки
const { rows: existing } = await c.query(
  `SELECT v.id, u.isu, v.template_id FROM student_task_variants v TABLESAMPLE SYSTEM (${dbInfo[0].variants > 100000 ? 0.05 : 100})
   JOIN users u ON u.id = v.student_id ORDER BY random() LIMIT $1`,
  [N],
);

// Неверные ответы и ошибки по типам
const WRONG = { DML: "SELECT 1 AS x", DDL: "CREATE TABLE wrong_answer (x int)", VALUE: "-12345" };
const BROKEN = { DML: "SELEC * FROM students", DDL: "CREATE TABL oops (x int)", VALUE: "SELEC" };

// Верный ответ: эталон варианта (для VALUE — вычисленное значение)
async function correctAnswer(p) {
  const { rows } = await c.query(
    `SELECT v.solution FROM student_task_variants v JOIN users u ON u.id = v.student_id
     WHERE u.isu = $1 AND v.template_id = $2`,
    [p.isu, p.tid],
  );
  let sol = rows[0].solution;
  if (p.type === "VALUE" && /^\s*(select|with)\b/i.test(sol)) {
    const r = await c.query(`SELECT (SELECT value FROM json_each_text(row_to_json(q)) LIMIT 1) AS v FROM (${sol}) q LIMIT 1`);
    sol = r.rows[0].v;
  }
  return sol;
}

const checkStatus = (r) => (r.error ? r : { ...r, status: r.rows[0]?.status + (r.rows[0]?.status === "error" ? ": " + (r.rows[0].error_msg ?? "").slice(0, 40) : "") });

// ------------------------------------------------------------------ студенческие операции
console.log("— Студенческие функции (один вызов, таймаут " + STUDENT_TIMEOUT + ") —");

await measure("generate_task: новый вариант", "student", (i) =>
  timed("SELECT * FROM generate_task($1, $2)", [freshPairs[i].isu, freshPairs[i].tid]), freshPairs.length);

await measure("generate_task: уже выдан", "student", (i) =>
  timed("SELECT * FROM generate_task($1, $2)", [Number(existing[i % existing.length].isu), Number(existing[i % existing.length].template_id)]),
  Math.min(N, existing.length));

for (const type of TYPES) {
  const pairs = freshPairs.filter((p) => p.type === type);
  const answers = [];
  for (const p of pairs) answers.push(await correctAnswer(p));

  await measure(`check_task ${type}: ошибка в запросе`, "student", async (i) =>
    checkStatus(await timed("SELECT * FROM check_task($1, $2, $3)", [pairs[i].isu, pairs[i].tid, BROKEN[type]])), pairs.length);
  await measure(`check_task ${type}: неверно (fail)`, "student", async (i) =>
    checkStatus(await timed("SELECT * FROM check_task($1, $2, $3)", [pairs[i].isu, pairs[i].tid, WRONG[type]])), pairs.length);
  await measure(`check_task ${type}: верно (pass)`, "student", async (i) =>
    checkStatus(await timed("SELECT * FROM check_task($1, $2, $3)", [pairs[i].isu, pairs[i].tid, answers[i]])), pairs.length);
  await measure(`check_task ${type}: уже сдано`, "student", async (i) =>
    checkStatus(await timed("SELECT * FROM check_task($1, $2, $3)", [pairs[i].isu, pairs[i].tid, answers[i]])), pairs.length);
}

// ------------------------------------------------------------------ админка (SQL из app/api/*/route.ts)
console.log("\n— Запросы админки (EXPLAIN ANALYZE, таймаут " + ADMIN_TIMEOUT + ") —");
const ADMIN = {
  "GET /api/templates": [
    `SELECT t.id, t.title, t.task_type, m.ddl_kind, m.difficulty, m.topic, m.max_attempts,
            COUNT(stv.id)::text AS variants_count,
            COUNT(DISTINCT CASE WHEN stv.is_passed THEN stv.student_id END)::text AS students_passed
     FROM task_templates t
     LEFT JOIN task_template_meta m ON m.template_id = t.id
     LEFT JOIN student_task_variants stv ON stv.template_id = t.id
     GROUP BY t.id, t.title, m.ddl_kind, m.difficulty, m.topic, m.max_attempts
     ORDER BY t.id ASC`,
    () => [],
  ],
  "GET /api/answers?filter=all": [
    `SELECT stv.id, stv.student_id, stv.template_id, stv.body, stv.is_passed, stv.created_at, stv.variant,
            u.name AS student_name, u.isu AS student_isu, t.title AS template_title,
            COALESCE((SELECT COUNT(sta.attempt_num)::int FROM student_task_attempts sta
                      WHERE sta.student_id = stv.student_id AND sta.template_id = stv.template_id), 0) AS attempts_total
     FROM student_task_variants stv
     LEFT JOIN users u ON u.id = stv.student_id
     LEFT JOIN task_templates t ON t.id = stv.template_id
     ORDER BY stv.created_at DESC NULLS LAST, stv.id DESC`,
    () => [],
  ],
  "GET /api/templates/[id]/variants": [
    `SELECT stv.id, stv.student_id, stv.template_id, stv.variant, stv.body, stv.solution, stv.is_passed, stv.created_at,
            u.name AS student_name, u.isu AS student_isu
     FROM student_task_variants stv
     LEFT JOIN users u ON u.id = stv.student_id
     WHERE stv.template_id = $1
     ORDER BY stv.created_at DESC NULLS LAST, stv.id DESC`,
    () => [rnd(templatesOf.DML)],
  ],
  "GET /api/answers/[variantId]/attempts": [
    `SELECT id, student_id, template_id, attempt_num, query, status, error_msg, created_at
     FROM student_task_attempts
     WHERE student_id = (SELECT student_id FROM student_task_variants WHERE id = $1)
       AND template_id = (SELECT template_id FROM student_task_variants WHERE id = $1)
     ORDER BY id ASC`,
    () => [Number(rnd(existing).id)],
  ],
  "GET /api/placeholders": [`SELECT * FROM task_placeholders ORDER BY id`, () => []],
};

for (const [name, [sql, params]] of Object.entries(ADMIN)) {
  let rowsOut = 0;
  const row = await measure(name, "admin", async () => {
    const r = await timed(`EXPLAIN (ANALYZE, FORMAT JSON) ${sql}`, params(), ADMIN_TIMEOUT);
    if (r.error) return r;
    const plan = r.rows[0]["QUERY PLAN"][0];
    rowsOut = plan.Plan["Actual Rows"];
    return { ms: plan["Planning Time"] + plan["Execution Time"] };
  }, name.includes("[") ? N / 3 : ADMIN_N);
  row.rows_returned = rowsOut;
  console.log(`${"".padEnd(34)} строк в ответе: ${rowsOut.toLocaleString("ru")}`);
}

// ------------------------------------------------------------------ сохранение
const { rows: funcs } = await stats.query(
  `SELECT funcname, calls, round(total_time::numeric, 1) AS total_ms, round((self_time / nullif(calls, 0))::numeric, 2) AS self_avg_ms
   FROM pg_stat_user_functions ORDER BY total_time DESC LIMIT 10`,
);
console.log("\npg_stat_user_functions (накопительно по базе):");
console.table(funcs);

const outDir = path.join(ROOT, "load-test", "results");
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const file = path.join(outDir, `bench-${DB}-${stamp}.json`);
writeFileSync(file, JSON.stringify({ db: DB, at: new Date().toISOString(), info: dbInfo[0], results, functions: funcs }, null, 2));
console.log("Сохранено:", path.relative(ROOT, file));

await c.end();
await stats.end();
