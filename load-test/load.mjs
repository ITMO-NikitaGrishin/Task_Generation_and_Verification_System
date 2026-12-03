// Параллельная нагрузка: N виртуальных студентов одновременно получают и сдают задания.
//
//   node load-test/load.mjs --mode http --url http://localhost:3100          — через студенческий API (сайт → API → БД)
//   node load-test/load.mjs --mode db --pool 50                              — напрямую в БД через пул (только база)
//
// Параметры:
//   --stages 10,50,100,250,500,1000   число одновременных студентов на ступенях (растёт, студенты не уходят)
//   --stage-sec 60                    длительность ступени, с
//   --warmup-sec 5                    начало ступени, не входящее в задержки (студенты ещё подключаются)
//   --think-ms 3000                   средняя пауза между действиями студента (0 — жмут без пауз)
//   --label ""                        подпись прогона в файле результата
//
// Сценарий одного студента (по кругу, каждый раз новое задание):
//   открыть задание (generate) → с вероятностью 40% запрос с синтаксической ошибкой →
//   неверный ответ (fail) → верный ответ (pass).
// Тип задания: DML 70%, DDL 20%, VALUE 10%.
//
// Результат: load-test/results/load-<mode>-<время>.json (сводка по ступеням)
//            и рядом .ops.json — журнал всех операций (в git не попадает)
import os from "node:os";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import { ROOT, LOAD_DB, urlForDb, client } from "./lib.mjs";

const arg = (name, def) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : def;
};
const MODE = arg("mode", "http");
const URL_BASE = arg("url", "http://localhost:3100");
const POOL = Number(arg("pool", "10"));
const STAGES = arg("stages", "10,50,100,250,500,1000").split(",").map(Number);
const STAGE_SEC = Number(arg("stage-sec", "60"));
const WARMUP_SEC = Number(arg("warmup-sec", "5"));
const THINK_MS = Number(arg("think-ms", "3000"));
const LABEL = arg("label", "");
const TIMEOUT = "5s";
const TYPE_WEIGHTS = { DML: 0.7, DDL: 0.2, VALUE: 0.1 };
const MAX_VUS = Math.max(...STAGES);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (arr) => arr[Math.floor(Math.random() * arr.length)];
const think = () => (THINK_MS > 0 ? sleep(THINK_MS * (0.5 + Math.random())) : Promise.resolve());

// ------------------------------------------------------------------ подготовка
const oracle = new pg.Pool({ connectionString: urlForDb(LOAD_DB), max: 3 }); // вычисление верных VALUE-ответов
const { rows: tpl } = await oracle.query("SELECT id, task_type, solution_template FROM task_templates");
const byType = {};
for (const t of tpl) (byType[t.task_type] ??= []).push({ id: Number(t.id), type: t.task_type, sol: t.solution_template });

// Студенты без единого задания. Запас сверх числа одновременных: без пауз студент быстро
// проходит весь каталог, и его место занимает следующий «чистый» студент.
const STUDENT_RESERVE = MAX_VUS + (THINK_MS === 0 ? 5000 : 500);
console.log(`Подбор ${STUDENT_RESERVE} студентов без заданий…`);
const { rows: studentRows } = await oracle.query(
  `SELECT u.isu FROM users u
   WHERE u.isu > 1000000 AND NOT EXISTS (SELECT 1 FROM student_task_variants v WHERE v.student_id = u.id)
   ORDER BY u.isu LIMIT $1`,
  [STUDENT_RESERVE],
);
if (studentRows.length < MAX_VUS) throw new Error(`Нашлось только ${studentRows.length} свободных студентов`);
const students = studentRows.map((r) => Number(r.isu));
let nextStudent = 0;
const takeStudent = () => {
  if (nextStudent >= students.length) throw new Error("Закончились свободные студенты — увеличьте запас");
  return students[nextStudent++];
};

/** Шаблон, который этот студент ещё не открывал; null — каталог пройден. */
function pickTemplate(used) {
  if (used.size >= tpl.length * 0.9) return null;
  for (;;) {
    const x = Math.random();
    const type = x < TYPE_WEIGHTS.DML ? "DML" : x < TYPE_WEIGHTS.DML + TYPE_WEIGHTS.DDL ? "DDL" : "VALUE";
    const t = rnd(byType[type] ?? byType.DML);
    if (!used.has(t.id)) {
      used.add(t.id);
      return t;
    }
  }
}

/** Верный ответ: эталон шаблона с подставленными значениями варианта (для VALUE-запроса — его результат). */
async function correctAnswer(t, variant) {
  let sol = t.sol;
  for (const [k, v] of Object.entries(variant ?? {})) sol = sol.replaceAll(`{${k}}`, String(v));
  if (t.type === "VALUE" && /^\s*(select|with)\b/i.test(sol)) {
    const r = await oracle.query(`SELECT (SELECT value FROM json_each_text(row_to_json(q)) LIMIT 1) AS v FROM (${sol}) q LIMIT 1`);
    sol = r.rows[0].v;
  }
  return sol;
}
const WRONG = { DML: "SELECT 1 AS x", DDL: "CREATE TABLE wrong_answer (x int)", VALUE: "-12345" };
const BROKEN = { DML: "SELEC * FROM students", DDL: "CREATE TABL oops (x int)", VALUE: "SELEC" };
const EXPECT_BROKEN = { DML: "error", DDL: "error", VALUE: "fail" };

// ------------------------------------------------------------------ транспорт: HTTP или напрямую в БД
let dbPool;
if (MODE === "db") dbPool = new pg.Pool({ connectionString: urlForDb(LOAD_DB), max: POOL });

function parseServerTiming(h) {
  const out = {};
  for (const m of (h ?? "").matchAll(/(\w+);dur=([\d.]+)/g)) out[m[1]] = Number(m[2]);
  return out;
}

/** Один вызов. Возвращает { ok, data, kind, poolMs, dbMs }. kind — класс ошибки для статистики. */
async function call(op, payload) {
  if (MODE === "http") {
    try {
      const res = await fetch(`${URL_BASE}/api/student/${op}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      const st = parseServerTiming(res.headers.get("server-timing"));
      if (!res.ok) return { ok: false, kind: `http_${res.status}: ${String(data.error ?? "").slice(0, 50)}`, poolMs: st.pool, dbMs: st.db };
      return { ok: true, data, poolMs: st.pool, dbMs: st.db };
    } catch (e) {
      return { ok: false, kind: "net: " + (e.cause?.code ?? e.message).slice(0, 50) };
    }
  }
  // db
  const t0 = performance.now();
  let c;
  try {
    c = await dbPool.connect();
  } catch (e) {
    return { ok: false, kind: "pool: " + e.message.slice(0, 50) };
  }
  const t1 = performance.now();
  try {
    await c.query("BEGIN");
    await c.query(`SET LOCAL statement_timeout = '${TIMEOUT}'`);
    const sql =
      op === "generate"
        ? "SELECT task_body AS body, task_variant AS variant FROM generate_task($1, $2)"
        : "SELECT status, error_msg FROM check_task($1, $2, $3)";
    const params = op === "generate" ? [payload.isu, payload.templateId] : [payload.isu, payload.templateId, payload.query];
    const { rows } = await c.query(sql, params);
    await c.query("COMMIT");
    return { ok: true, data: rows[0], poolMs: t1 - t0, dbMs: performance.now() - t1 };
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    return { ok: false, kind: "db: " + e.message.slice(0, 50), poolMs: t1 - t0, dbMs: performance.now() - t1 };
  } finally {
    c.release();
  }
}

// ------------------------------------------------------------------ учёт
const T0 = performance.now();
const now = () => (performance.now() - T0) / 1000;
let stageIdx = 0;
let running = true;
let inFlight = 0;
const ops = []; // { t, stage, op, ms, poolMs, dbMs, outcome, unexpected }

async function step(op, label, payload, expect) {
  inFlight++;
  const start = now();
  const stage = stageIdx;
  const t = performance.now();
  const r = await call(op, payload);
  const ms = performance.now() - t;
  inFlight--;
  let outcome;
  if (!r.ok) outcome = r.kind;
  else if (op === "generate") outcome = "ok";
  else outcome = r.data.status === "error" ? "error: " + (r.data.error_msg ?? "").slice(0, 40) : r.data.status;
  const unexpected = r.ok && expect && r.data.status !== expect;
  ops.push({ t: start, stage, op: label, ms, poolMs: r.poolMs, dbMs: r.dbMs, outcome, unexpected });
  return r;
}

async function virtualStudent() {
  let isu = takeStudent();
  let used = new Set();
  // разносим первые действия, чтобы новые студенты не стартовали в одну миллисекунду
  await sleep(Math.random() * Math.min(THINK_MS || 0, 3000));
  while (running) {
    let t = pickTemplate(used);
    if (!t) {
      // каталог пройден — место занимает следующий студент без заданий
      isu = takeStudent();
      used = new Set();
      t = pickTemplate(used);
    }
    const g = await step("generate", "generate", { isu, templateId: t.id });
    if (!g.ok || !running) {
      // ошибка: студент повторяет не раньше чем через 200 мс (и без вечного цикла при отказах)
      await sleep(Math.max(200, THINK_MS) * (0.5 + Math.random()));
      continue;
    }
    await think();
    if (!running) break;
    if (Math.random() < 0.4) {
      await step("check", `check_${t.type}`, { isu, templateId: t.id, query: BROKEN[t.type] }, EXPECT_BROKEN[t.type]);
      await think();
      if (!running) break;
    }
    await step("check", `check_${t.type}`, { isu, templateId: t.id, query: WRONG[t.type] }, "fail");
    await think();
    if (!running) break;
    const answer = await correctAnswer(t, g.data.variant);
    await step("check", `check_${t.type}`, { isu, templateId: t.id, query: answer }, "pass");
    await think();
  }
}

// ------------------------------------------------------------------ мониторинг БД и машины (раз в секунду)
const mon = client();
await mon.connect();
const timeline = [];
let prevCpu = os.cpus();
const monTimer = setInterval(async () => {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  cpus.forEach((c, i) => {
    const p = prevCpu[i].times;
    const d = Object.fromEntries(Object.keys(c.times).map((k) => [k, c.times[k] - p[k]]));
    idle += d.idle;
    total += Object.values(d).reduce((a, b) => a + b, 0);
  });
  prevCpu = cpus;
  try {
    const { rows } = await mon.query(
      `SELECT count(*)::int AS conns,
              count(*) FILTER (WHERE state = 'active')::int AS active,
              count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS lock_waits,
              count(*) FILTER (WHERE state LIKE 'idle in transaction%')::int AS idle_in_tx
       FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`,
    );
    timeline.push({
      t: now(),
      stage: stageIdx,
      vus: STAGES[stageIdx],
      inFlight,
      cpu: total ? 100 * (1 - idle / total) : 0,
      memUsedGb: (os.totalmem() - os.freemem()) / 2 ** 30,
      ...rows[0],
    });
  } catch {
    /* мониторинг не должен ронять тест */
  }
}, 1000);

// ------------------------------------------------------------------ прогон по ступеням
const { rows: dbStatBefore } = await mon.query(
  "SELECT xact_commit, xact_rollback, deadlocks FROM pg_stat_database WHERE datname = current_database()",
);
console.log(
  `Режим ${MODE}${MODE === "db" ? ` (пул ${POOL})` : ` (${URL_BASE})`}, ступени ${STAGES.join(" → ")}, ` +
    `по ${STAGE_SEC} с, пауза студента ~${THINK_MS} мс\n`,
);

const vus = [];
const stageWindows = [];
for (stageIdx = 0; stageIdx < STAGES.length; stageIdx++) {
  const start = now();
  while (vus.length < STAGES[stageIdx]) vus.push(virtualStudent());
  await sleep(STAGE_SEC * 1000);
  stageWindows.push({ start, end: now() });
  printStage(stageIdx);
}
stageIdx = STAGES.length - 1;
running = false;
console.log("\nОстановка: ждём завершения начатых действий…");
await Promise.race([Promise.all(vus), sleep(30000)]);
clearInterval(monTimer);

// ------------------------------------------------------------------ сводка
function pctl(sorted, p) {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : null;
}
function lat(list) {
  const s = list.map((o) => o.ms).sort((a, b) => a - b);
  const pw = list.map((o) => o.poolMs).filter((x) => x != null).sort((a, b) => a - b);
  return {
    n: s.length,
    avg: s.length ? s.reduce((a, b) => a + b, 0) / s.length : null,
    p50: pctl(s, 50),
    p95: pctl(s, 95),
    p99: pctl(s, 99),
    max: s[s.length - 1] ?? null,
    poolWaitP95: pctl(pw, 95),
  };
}
function stageSummary(i) {
  const w = stageWindows[i];
  const inStage = ops.filter((o) => o.stage === i);
  const measured = inStage.filter((o) => o.t >= w.start + WARMUP_SEC);
  const seconds = w.end - w.start;
  const outcomes = {};
  for (const o of inStage) outcomes[o.outcome] = (outcomes[o.outcome] ?? 0) + 1;
  const errors = inStage.filter((o) => !["ok", "pass", "fail"].includes(o.outcome) && !o.outcome.startsWith("error: ошибка синтаксиса") && !o.outcome.startsWith("error: Запрос завершился"));
  const tl = timeline.filter((x) => x.stage === i);
  const byOp = {};
  for (const op of [...new Set(measured.map((o) => o.op))].sort()) byOp[op] = lat(measured.filter((o) => o.op === op));
  return {
    vus: STAGES[i],
    seconds,
    ops: inStage.length,
    rps: inStage.length / seconds,
    all: lat(measured),
    byOp,
    errorRate: inStage.length ? errors.length / inStage.length : 0,
    unexpected: inStage.filter((o) => o.unexpected).length,
    outcomes,
    db: {
      connsMax: Math.max(0, ...tl.map((x) => x.conns)),
      activeAvg: tl.length ? tl.reduce((a, x) => a + x.active, 0) / tl.length : 0,
      activeMax: Math.max(0, ...tl.map((x) => x.active)),
      lockWaitsMax: Math.max(0, ...tl.map((x) => x.lock_waits)),
      cpuAvg: tl.length ? tl.reduce((a, x) => a + x.cpu, 0) / tl.length : 0,
      cpuMax: Math.max(0, ...tl.map((x) => x.cpu)),
    },
  };
}
function printStage(i) {
  const s = stageSummary(i);
  const f = (x) => (x == null ? "    -" : x.toFixed(0).padStart(5));
  const g = s.byOp.generate ?? {};
  const cd = s.byOp.check_DML ?? {};
  const cdd = s.byOp.check_DDL ?? {};
  console.log(
    `студентов ${String(s.vus).padStart(5)} | ${s.rps.toFixed(0).padStart(4)} оп/с | ` +
      `p50/p95 мс: все ${f(s.all.p50)}/${f(s.all.p95)}  gen ${f(g.p50)}/${f(g.p95)}  DML ${f(cd.p50)}/${f(cd.p95)}  DDL ${f(cdd.p50)}/${f(cdd.p95)} | ` +
      `ожид. пула p95 ${f(s.all.poolWaitP95)} | ошибок ${(100 * s.errorRate).toFixed(1)}% | ` +
      `БД акт. ${s.db.activeMax} lock ${s.db.lockWaitsMax} | CPU ${s.db.cpuAvg.toFixed(0)}%`,
  );
  const bad = Object.entries(s.outcomes).filter(([k]) => !["ok", "pass", "fail"].includes(k) && !k.startsWith("error: ошибка синтаксиса"));
  if (bad.length) console.log("          ", Object.fromEntries(bad));
  if (s.unexpected) console.log(`           неожиданных результатов (не тот pass/fail): ${s.unexpected}`);
}

const { rows: dbStatAfter } = await mon.query(
  "SELECT xact_commit, xact_rollback, deadlocks FROM pg_stat_database WHERE datname = current_database()",
);
const summary = STAGES.map((_, i) => stageSummary(i));
const outDir = path.join(ROOT, "load-test", "results");
mkdirSync(outDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const file = path.join(outDir, `load-${MODE}${MODE === "db" ? "-pool" + POOL : ""}-${stamp}.json`);
writeFileSync(
  file,
  JSON.stringify(
    {
      label: LABEL,
      at: new Date().toISOString(),
      config: { mode: MODE, url: URL_BASE, pool: MODE === "db" ? POOL : process.env.PG_POOL_MAX ?? "см. сервер", stages: STAGES, stageSec: STAGE_SEC, warmupSec: WARMUP_SEC, thinkMs: THINK_MS, db: LOAD_DB },
      machine: { cpu: os.cpus()[0].model, threads: os.cpus().length, ramGb: os.totalmem() / 2 ** 30 },
      deadlocks: Number(dbStatAfter[0].deadlocks) - Number(dbStatBefore[0].deadlocks),
      stages: summary,
      timeline,
    },
  ),
);
// Журнал всех операций — отдельно: миллионы строк, в git не попадает (.gitignore)
writeFileSync(
  file.replace(/\.json$/, ".ops.json"),
  JSON.stringify(ops.map((o) => [Number(o.t.toFixed(3)), o.stage, o.op, Number(o.ms.toFixed(2)), o.outcome])),
);
console.log("Сохранено:", path.relative(ROOT, file), "(+ журнал операций .ops.json)");
await mon.end();
await oracle.end();
if (dbPool) await dbPool.end();
