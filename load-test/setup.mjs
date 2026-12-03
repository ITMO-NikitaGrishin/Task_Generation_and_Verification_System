// Готовит базу для замеров на больших таблицах и нагрузочного теста:
//   1) пересоздаёт LOAD_DB (по умолчанию dbstud_load) как копию рабочей базы из DATABASE_URL
//      (схема, функции, шаблоны, плейсхолдеры, учебные таблицы, роль nir_checker уже в кластере);
//   2) включает статистику по функциям (track_functions = all);
//   3) seed.sql: новые VALUE/DDL-шаблоны, каталог до SEED_TEMPLATES шаблонов, пул настоящих вариантов;
//   4) массово заливает студентов, их варианты и историю попыток.
//
// Запуск:  node load-test/setup.mjs
// Параметры (переменные окружения):
//   LOAD_DB            имя базы-копии                       (dbstud_load)
//   SEED_USERS         число студентов                      (1000000)
//   SEED_TEMPLATES     число шаблонов в каталоге            (1000)
//   SEED_AVG_TASKS     среднее число заданий на студента    (10)
//   SEED_PASS_SHARE    доля сданных заданий                 (0.65)
//   SEED_WORKERS       параллельных подключений при заливке (4)
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { ROOT, LOAD_DB, SOURCE_DB_URL, client, env, pgTool, sourceDbName, urlForDb } from "./lib.mjs";

const USERS = Number(env("SEED_USERS", "1000000"));
const TEMPLATES = Number(env("SEED_TEMPLATES", "1000"));
const AVG_TASKS = Number(env("SEED_AVG_TASKS", "10"));
const PASS_SHARE = Number(env("SEED_PASS_SHARE", "0.65"));
const WORKERS = Number(env("SEED_WORKERS", "4"));
const USER_BATCH = 20000; // студентов в одной пачке вариантов/попыток
const ISU_BASE = 1000000; // ИСУ сгенерированных студентов: 1000001, 1000002, ...

if (LOAD_DB === sourceDbName()) {
  throw new Error(`LOAD_DB совпадает с рабочей базой (${LOAD_DB}) — отказываюсь её пересоздавать`);
}

const t0 = Date.now();
const log = (msg) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(7)}s] ${msg}`);

// ---------------------------------------------------------------- 1. Пересоздаём базу
{
  const c = client("postgres");
  await c.connect();
  await c.query(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()",
    [LOAD_DB],
  );
  await c.query(`DROP DATABASE IF EXISTS "${LOAD_DB}"`);
  await c.query(`CREATE DATABASE "${LOAD_DB}"`);
  await c.query(`ALTER DATABASE "${LOAD_DB}" SET track_functions = 'all'`);
  await c.end();
  log(`база ${LOAD_DB} создана`);
}

// ---------------------------------------------------------------- 2. Копия рабочей базы: pg_dump | psql
await new Promise((resolve, reject) => {
  const dump = spawn(pgTool("pg_dump"), ["--dbname", SOURCE_DB_URL], { stdio: ["ignore", "pipe", "pipe"] });
  const restore = spawn(pgTool("psql"), ["--dbname", urlForDb(LOAD_DB), "-q", "-v", "ON_ERROR_STOP=1"], {
    stdio: ["pipe", "ignore", "pipe"],
  });
  let errText = "";
  dump.stderr.on("data", (d) => (errText += d));
  restore.stderr.on("data", (d) => (errText += d));
  dump.stdout.pipe(restore.stdin);
  let done = 0;
  const finish = (name) => (code) => {
    if (code !== 0) reject(new Error(`${name} завершился с кодом ${code}\n${errText}`));
    else if (++done === 2) resolve();
  };
  dump.on("close", finish("pg_dump"));
  restore.on("close", finish("psql"));
});
log(`скопирована база ${sourceDbName()} → ${LOAD_DB}`);

// ---------------------------------------------------------------- 3. Справочники и пул вариантов
const main = client();
await main.connect();
main.on("notice", (n) => log("  " + n.message));
await main.query("SELECT set_config('seed.templates', $1, false)", [String(TEMPLATES)]);
await main.query(readFileSync(path.join(ROOT, "load-test", "seed.sql"), "utf8"));
const {
  rows: [{ tpl_count }],
} = await main.query("SELECT count(*)::int AS tpl_count FROM load_test.template_list");
log(`seed.sql выполнен, шаблонов с пулом вариантов: ${tpl_count}`);

// ---------------------------------------------------------------- 4. Студенты
const SURNAMES = ["Иванов", "Смирнов", "Кузнецов", "Попов", "Васильев", "Петров", "Соколов", "Михайлов", "Новиков", "Фёдоров",
  "Морозов", "Волков", "Алексеев", "Лебедев", "Семёнов", "Егоров", "Павлов", "Козлов", "Степанов", "Николаев",
  "Орлов", "Андреев", "Макаров", "Никитин", "Захаров", "Зайцев", "Соловьёв", "Борисов", "Яковлев", "Григорьев"];
const NAMES = ["Александр", "Дмитрий", "Максим", "Сергей", "Андрей", "Алексей", "Артём", "Илья", "Кирилл", "Михаил",
  "Никита", "Матвей", "Роман", "Егор", "Арсений", "Иван", "Денис", "Евгений", "Даниил", "Тимофей",
  "Анна", "Мария", "Елена", "Дарья", "Алина", "Ирина", "Екатерина", "Арина", "Полина", "Ольга"];

for (let from = 1; from <= USERS; from += 200000) {
  const to = Math.min(USERS, from + 199999);
  await main.query(
    `INSERT INTO users (isu, name)
     SELECT $1::bigint + g,
            ($3::text[])[1 + (g * 7) % array_length($3::text[], 1)] || ' ' ||
            ($4::text[])[1 + (g * 13) % array_length($4::text[], 1)]
     FROM generate_series($2::int, $5::int) g`,
    [ISU_BASE, from, SURNAMES, NAMES, to],
  );
  log(`студенты: ${to.toLocaleString("ru")} / ${USERS.toLocaleString("ru")}`);
}
const {
  rows: [range],
} = await main.query("SELECT min(id)::bigint AS lo, max(id)::bigint AS hi FROM users WHERE isu > $1", [ISU_BASE]);

// ---------------------------------------------------------------- 5. Варианты и попытки — пачками в несколько потоков
const VARIANTS_SQL = `
INSERT INTO student_task_variants (student_id, template_id, variant, body, solution, check_sql, setup_sql, is_passed, created_at)
SELECT u.id, p.template_id, p.variant, p.body, p.solution, p.check_sql, p.setup_sql,
       random() < $4, now() - random() * interval '120 days'
FROM users u
CROSS JOIN LATERAL (
    SELECT DISTINCT 1 + floor(random() * $3)::int AS n
    FROM generate_series(1, floor(random() * ($5 * 2 + 1))::int + (u.id * 0)::int)
) pick
JOIN load_test.template_list tl ON tl.n = pick.n
JOIN load_test.variant_pool p   ON p.template_id = tl.template_id AND p.k = 1 + ((u.id + pick.n) % 5)::int
WHERE u.id BETWEEN $1 AND $2`;

// Сданное задание: 0–2 неверные попытки, затем верная. Несданное: 0–3 неверные.
// Ошибки (синтаксис, запрещённые команды) — attempt_num = NULL, в лимит не входят.
const ATTEMPTS_SQL = `
WITH v AS MATERIALIZED (
    SELECT student_id, template_id, is_passed, solution, created_at,
           CASE WHEN is_passed THEN floor(random() * 3) ELSE floor(random() * 4) END::int AS fails,
           floor(random() * random() * 3)::int AS errors
    FROM student_task_variants
    WHERE student_id BETWEEN $1 AND $2
)
INSERT INTO student_task_attempts (student_id, template_id, attempt_num, query, status, error_msg, created_at)
SELECT student_id, template_id, g, 'SELECT * FROM students', 'fail', 'Что-то не так, проверь ещё раз',
       created_at + g * interval '7 min'
FROM v, generate_series(1, v.fails) g
UNION ALL
SELECT student_id, template_id, fails + 1, coalesce(solution, ''), 'pass', NULL,
       created_at + (fails + 1) * interval '7 min'
FROM v WHERE is_passed
UNION ALL
SELECT student_id, template_id, NULL, 'SELEC * FROM students', 'error',
       'ошибка синтаксиса (примерное положение: "SELEC")', created_at + g * interval '3 min'
FROM v, generate_series(1, v.errors) g`;

const batches = [];
for (let lo = Number(range.lo); lo <= Number(range.hi); lo += USER_BATCH) {
  batches.push([lo, Math.min(Number(range.hi), lo + USER_BATCH - 1)]);
}
let doneBatches = 0;
let totalVariants = 0;
let totalAttempts = 0;

async function worker() {
  const c = client();
  await c.connect();
  await c.query("SET synchronous_commit = off");
  for (let b = batches.shift(); b; b = batches.shift()) {
    const v = await c.query(VARIANTS_SQL, [b[0], b[1], tpl_count, PASS_SHARE, AVG_TASKS]);
    const a = await c.query(ATTEMPTS_SQL, [b[0], b[1]]);
    totalVariants += v.rowCount;
    totalAttempts += a.rowCount;
    doneBatches++;
    if (doneBatches % 5 === 0 || batches.length === 0) {
      log(
        `пачек ${doneBatches}: вариантов ${totalVariants.toLocaleString("ru")}, попыток ${totalAttempts.toLocaleString("ru")}`,
      );
    }
  }
  await c.end();
}
const totalBatches = batches.length;
log(`заливка вариантов и попыток: ${totalBatches} пачек по ${USER_BATCH} студентов, потоков ${WORKERS}`);
await Promise.all(Array.from({ length: WORKERS }, worker));

// ---------------------------------------------------------------- 6. Статистика и итог
log("VACUUM ANALYZE…");
await main.query("VACUUM ANALYZE");

const { rows: counts } = await main.query(`
  SELECT 'студентов (users)' AS what, count(*)::bigint AS n FROM users
  UNION ALL SELECT 'шаблонов ' || task_type, count(*) FROM task_templates GROUP BY task_type
  UNION ALL SELECT 'плейсхолдеров', count(*) FROM task_placeholders
  UNION ALL SELECT 'вариантов', count(*) FROM student_task_variants
  UNION ALL SELECT '  из них сдано', count(*) FROM student_task_variants WHERE is_passed
  UNION ALL SELECT 'попыток ' || status, count(*) FROM student_task_attempts GROUP BY status`);
console.table(counts);

const { rows: sizes } = await main.query(`
  SELECT relname AS "таблица",
         pg_size_pretty(pg_relation_size(c.oid))                                   AS "данные",
         pg_size_pretty(pg_indexes_size(c.oid))                                    AS "индексы",
         pg_size_pretty(pg_total_relation_size(c.oid))                             AS "всего"
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r'
  ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 6`);
console.table(sizes);
const {
  rows: [db],
} = await main.query("SELECT pg_size_pretty(pg_database_size(current_database())) AS size");
log(`размер базы ${LOAD_DB}: ${db.size}`);
await main.end();
log("готово");
