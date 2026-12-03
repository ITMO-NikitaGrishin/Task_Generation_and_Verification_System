// Тест на гонки: один студент отправляет несколько запросов одновременно
// (двойное нажатие кнопки, несколько вкладок). Проверяем, что результат такой же,
// как при последовательных нажатиях.
//
//   node load-test/race.mjs [--mode both|http|db] [--url http://localhost:3100] [--trials 100]
//
// Сценарии (каждое испытание — новый студент без заданий):
//   gen x2 / gen x5       одновременные generate: все ли получили сохранённый в БД вариант
//   wrong x2 (DML/DDL)    два неверных ответа: ожидаем две попытки fail № 1 и № 2
//   wrong x5 (DML/DDL)    пять неверных при лимите 3: ожидаем 3 fail и 2 «превышено»
//   pass x2 (DML/DDL)     два верных: ожидаем один pass и один «уже сдано»
// После каждого испытания сверяется состояние БД (попытки, is_passed).
//
// Результат: load-test/results/race-<время>.json
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { ROOT, LOAD_DB, urlForDb } from "./lib.mjs";

const arg = (name, def) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : def;
};
const MODES = arg("mode", "both") === "both" ? ["http", "db"] : [arg("mode", "both")];
const URL_BASE = arg("url", "http://localhost:3100");
const TRIALS = Number(arg("trials", "100"));

const admin = new pg.Pool({ connectionString: urlForDb(LOAD_DB), max: 3 });
const MAX_K = 5;
const conns = []; // отдельные подключения для режима db — по одному на «вкладку»
for (let i = 0; i < MAX_K; i++) {
  const c = new pg.Client({ connectionString: urlForDb(LOAD_DB) });
  await c.connect();
  conns.push(c);
}

// ------------------------------------------------------------------ данные
// Шаблоны с плейсхолдерами, где вариантов много — иначе разные генерации совпадут случайно
const { rows: genTpl } = await admin.query(`
  SELECT t.id FROM task_templates t
  WHERE t.task_type = 'DML' AND t.body_template ~ '\\{(student_id|classroom|course_title|course_id)\\}'
  ORDER BY t.id`);
const { rows: chkTpl } = await admin.query(`
  SELECT t.id, t.task_type, t.solution_template, m.max_attempts
  FROM task_templates t JOIN task_template_meta m ON m.template_id = t.id
  WHERE t.task_type IN ('DML', 'DDL') AND t.body_template !~ '\\{' AND m.max_attempts = 3
  ORDER BY t.id`);
const tplOf = (type) => chkTpl.filter((t) => t.task_type === type);

const needStudents = MODES.length * TRIALS * 8;
const { rows: stRows } = await admin.query(
  `SELECT u.isu, u.id FROM users u
   WHERE u.isu > 1000000 AND NOT EXISTS (SELECT 1 FROM student_task_variants v WHERE v.student_id = u.id)
   ORDER BY u.isu DESC LIMIT $1`,
  [needStudents],
);
let nextSt = 0;
const takeStudent = () => {
  if (nextSt >= stRows.length) throw new Error("Закончились свободные студенты");
  const r = stRows[nextSt++];
  return { isu: Number(r.isu), id: Number(r.id) };
};
const rnd = (arr) => arr[Math.floor(Math.random() * arr.length)];
const WRONG = { DML: "SELECT 1 AS x", DDL: "CREATE TABLE wrong_answer (x int)" };

// ------------------------------------------------------------------ вызовы
async function callHttp(op, payload) {
  const res = await fetch(`${URL_BASE}/api/student/${op}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  return res.ok ? { ok: true, data } : { ok: false, err: `HTTP ${res.status}: ${data.error ?? ""}` };
}
async function callDb(c, op, payload) {
  try {
    await c.query("BEGIN");
    await c.query("SET LOCAL statement_timeout = '5s'");
    const { rows } =
      op === "generate"
        ? await c.query("SELECT task_body AS body, task_variant AS variant FROM generate_task($1, $2)", [payload.isu, payload.templateId])
        : await c.query("SELECT status, error_msg FROM check_task($1, $2, $3)", [payload.isu, payload.templateId, payload.query]);
    await c.query("COMMIT");
    return { ok: true, data: rows[0] };
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    return { ok: false, err: `${e.code ?? ""} ${e.message}` };
  }
}
/** k одинаковых запросов одновременно. В режиме db — с разных подключений. */
function burst(mode, k, op, payload) {
  return Promise.all(
    Array.from({ length: k }, (_, i) => (mode === "http" ? callHttp(op, payload) : callDb(conns[i], op, payload))),
  );
}
const one = (op, payload) => callDb(conns[0], op, payload);

function outcomeLabel(r) {
  if (!r.ok) return "ОШИБКА: " + r.err.replace(/\s+/g, " ").slice(0, 90);
  if (r.data.status === "error") return "error: " + (r.data.error_msg ?? "").slice(0, 60);
  return r.data.status ?? "ok";
}
async function attemptsOf(st, tid) {
  const { rows } = await admin.query(
    `SELECT a.attempt_num, a.status, v.is_passed
     FROM student_task_variants v
     LEFT JOIN student_task_attempts a ON a.student_id = v.student_id AND a.template_id = v.template_id
     WHERE v.student_id = $1 AND v.template_id = $2 ORDER BY a.id`,
    [st.id, tid],
  );
  return rows;
}
async function correctAnswer(st, tid) {
  const { rows } = await admin.query("SELECT solution FROM student_task_variants WHERE student_id = $1 AND template_id = $2", [st.id, tid]);
  return rows[0].solution;
}

// ------------------------------------------------------------------ сценарии: возвращают { outcomes[], problem|null }
const scenarios = {
  async "gen x2"(mode) {
    return genScenario(mode, 2);
  },
  async "gen x5"(mode) {
    return genScenario(mode, 5);
  },
  "wrong x2 DML": (mode) => wrongScenario(mode, "DML", 2),
  "wrong x2 DDL": (mode) => wrongScenario(mode, "DDL", 2),
  "wrong x5 DML": (mode) => wrongScenario(mode, "DML", 5),
  "wrong x5 DDL": (mode) => wrongScenario(mode, "DDL", 5),
  "pass x2 DML": (mode) => passScenario(mode, "DML"),
  "pass x2 DDL": (mode) => passScenario(mode, "DDL"),
};

async function genScenario(mode, k) {
  const st = takeStudent();
  const tid = Number(rnd(genTpl).id);
  const res = await burst(mode, k, "generate", { isu: st.isu, templateId: tid });
  const { rows } = await admin.query("SELECT body FROM student_task_variants WHERE student_id = $1 AND template_id = $2", [st.id, tid]);
  const stored = rows[0]?.body;
  const outcomes = res.map((r) => (!r.ok ? outcomeLabel(r) : r.data.body === stored ? "сохранённый вариант" : "ДРУГОЙ вариант, не сохранён"));
  const bad = outcomes.filter((o) => o !== "сохранённый вариант").length;
  return { outcomes, problem: bad ? `${bad} из ${k} получили не тот вариант / ошибку` : null };
}

async function wrongScenario(mode, type, k) {
  const st = takeStudent();
  const t = rnd(tplOf(type));
  const tid = Number(t.id);
  await one("generate", { isu: st.isu, templateId: tid });
  const res = await burst(mode, k, "check", { isu: st.isu, templateId: tid, query: WRONG[type] });
  const outcomes = res.map(outcomeLabel);
  const att = await attemptsOf(st, tid);
  const nums = att.filter((a) => a.attempt_num != null).map((a) => a.attempt_num).sort();
  const expectFail = Math.min(k, t.max_attempts);
  const fails = outcomes.filter((o) => o === "fail").length;
  const problems = [];
  if (fails !== expectFail) problems.push(`засчитано ${fails} из ${k} (ожидалось ${expectFail})`);
  if (outcomes.some((o) => o.startsWith("ОШИБКА"))) problems.push("запрос завершился ошибкой сервера");
  if (nums.length !== new Set(nums).size || nums.some((n, i) => n !== i + 1)) problems.push(`номера попыток в БД: ${nums.join(",")}`);
  if (nums.length > t.max_attempts) problems.push(`превышен лимит: ${nums.length} попыток`);
  return { outcomes, problem: problems.join("; ") || null };
}

async function passScenario(mode, type) {
  const st = takeStudent();
  const tid = Number(rnd(tplOf(type)).id);
  await one("generate", { isu: st.isu, templateId: tid });
  const answer = await correctAnswer(st, tid);
  const res = await burst(mode, 2, "check", { isu: st.isu, templateId: tid, query: answer });
  const outcomes = res.map(outcomeLabel);
  const att = await attemptsOf(st, tid);
  const passes = outcomes.filter((o) => o === "pass").length;
  const problems = [];
  if (passes !== 1) problems.push(`pass получили ${passes} из 2`);
  if (outcomes.some((o) => o.startsWith("ОШИБКА"))) problems.push("запрос завершился ошибкой сервера");
  if (!att[0]?.is_passed) problems.push("задание не отмечено сданным");
  if (att.filter((a) => a.status === "pass").length !== 1) problems.push(`записей pass в БД: ${att.filter((a) => a.status === "pass").length}`);
  return { outcomes, problem: problems.join("; ") || null };
}

// ------------------------------------------------------------------ прогон
const report = [];
for (const mode of MODES) {
  console.log(`\n=== Режим ${mode === "http" ? "HTTP API (" + URL_BASE + ")" : "напрямую в БД, отдельные подключения"}, ${TRIALS} испытаний на сценарий ===`);
  for (const [name, fn] of Object.entries(scenarios)) {
    const outcomeCounts = {};
    const problemCounts = {};
    let bad = 0;
    for (let i = 0; i < TRIALS; i++) {
      const r = await fn(mode);
      const key = [...r.outcomes].sort().join(" | ");
      outcomeCounts[key] = (outcomeCounts[key] ?? 0) + 1;
      if (r.problem) {
        bad++;
        problemCounts[r.problem] = (problemCounts[r.problem] ?? 0) + 1;
      }
    }
    report.push({ mode, scenario: name, trials: TRIALS, bad, outcomes: outcomeCounts, problems: problemCounts });
    console.log(`${name.padEnd(14)} проблемных испытаний: ${String(bad).padStart(3)} / ${TRIALS}`);
    for (const [k, v] of Object.entries(outcomeCounts).sort((a, b) => b[1] - a[1])) console.log(`    ${String(v).padStart(3)} × ${k}`);
    for (const [k, v] of Object.entries(problemCounts).sort((a, b) => b[1] - a[1])) console.log(`    !!! ${String(v).padStart(3)} × ${k}`);
  }
}

const outDir = path.join(ROOT, "load-test", "results");
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const label = arg("label", "");
const file = path.join(outDir, `race-${stamp}.json`);
writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), label, trials: TRIALS, report }, null, 2));
console.log("\nСохранено:", path.relative(ROOT, file));
for (const c of conns) await c.end();
await admin.end();
