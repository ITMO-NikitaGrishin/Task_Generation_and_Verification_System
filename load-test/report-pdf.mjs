// Собирает PDF-отчёт о нагрузочном тестировании из load-test/results/*.json.
// HTML с графиками в SVG печатается в PDF через headless Chrome/Edge (без сторонних пакетов).
//
//   node load-test/report-pdf.mjs [--out docs/Нагрузочное_тестирование.pdf]
//
// Какие прогоны входят в отчёт — в RUNS / BENCH / RACE ниже.
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "./lib.mjs";

const arg = (name, def) => {
  const i = process.argv.indexOf("--" + name);
  return i > 0 ? process.argv[i + 1] : def;
};
const OUT = path.resolve(ROOT, arg("out", "docs/Нагрузочное_тестирование.pdf"));
const RES = path.join(ROOT, "load-test", "results");
const j = (f) => JSON.parse(readFileSync(path.join(RES, f), "utf8"));

// ------------------------------------------------------------------ состав отчёта
const BENCH = { small: "bench-dbstud_small-2026-12-01T08-06-15.json", large: "bench-dbstud_load-2026-12-01T08-22-43.json" };
const RUNS = [
  { id: "realistic", label: "API, пул 10, пауза ~3 с (реальный сценарий)", file: "load-http-2026-12-01T08-38-54.json", color: "#2563eb", dash: "6 4" },
  { id: "http10", label: "API, пул 10, без пауз", file: "load-http-2026-12-01T09-08-44.json", color: "#ea580c" },
  { id: "http50", label: "API, пул 50, без пауз", file: "load-http-2026-12-01T09-12-02.json", color: "#9333ea" },
  { id: "db50", label: "Напрямую в БД, пул 50, без пауз", file: "load-db-pool50-2026-12-01T09-14-24.json", color: "#059669" },
];
const RUN_FIXED = "load-db-pool50-2026-12-01T09-19-50.json";
const RACE = { before: "race-2026-12-01T09-17-45.json", after: "race-2026-12-01T09-18-44.json" };
const VOLUMES = {
  small: { users: 304, templates: 44, size: "13 МБ" },
  large: { users: 1000004, templates: 1000, size: "11 ГБ", variants: 9936791, attempts: 21747806 }, // точные значения после setup.mjs
};

// ------------------------------------------------------------------ данные
const bench = Object.fromEntries(Object.entries(BENCH).map(([k, f]) => [k, j(f)]));
const runs = RUNS.map((r) => ({ ...r, data: j(r.file) }));
const fixed = j(RUN_FIXED);
const race = { before: j(RACE.before), after: j(RACE.after) };
const machine = runs[0].data.machine;

const nf = (d = 1) => new Intl.NumberFormat("ru-RU", { maximumFractionDigits: d, minimumFractionDigits: 0 });
const n0 = (v) => (v == null ? "—" : nf(0).format(v));
const n1 = (v) => (v == null ? "—" : nf(1).format(v));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const maxRps = (run) => Math.max(...run.data.stages.map((s) => s.rps));
const stage = (run, vus) => run.data.stages.find((s) => s.vus === vus);

const real = runs.find((r) => r.id === "realistic");
const real1000 = stage(real, 1000);
const ceilHttp = Math.max(maxRps(runs[1]), maxRps(runs[2]));
const ceilDb = maxRps(runs[3]);
const ceilDbFixed = Math.max(...fixed.stages.map((s) => s.rps));
const headroom = ceilHttp / real1000.rps;

// ------------------------------------------------------------------ график: линии по ступеням, x — логарифмическая шкала
function lineChart({ field, title, unit, width = 760, height = 280 }) {
  const m = { l: 58, r: 16, t: 14, b: 36 };
  const series = runs.map((r) => ({ ...r, pts: r.data.stages.map((s) => ({ x: s.vus, y: field(s) })) }));
  const ymaxRaw = Math.max(...series.flatMap((s) => s.pts.map((p) => p.y)));
  const step = niceStep(ymaxRaw / 5);
  const ymax = Math.ceil((ymaxRaw * 1.05) / step) * step;
  const X = (v) => m.l + ((Math.log10(v) - 1) / 2) * (width - m.l - m.r);
  const Y = (v) => height - m.b - (v / ymax) * (height - m.t - m.b);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="100%" role="img" aria-label="${esc(title)}">`;
  for (let v = 0; v <= ymax + 1e-9; v += step) {
    s += `<line x1="${m.l}" x2="${width - m.r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#e5e7eb"/>`;
    s += `<text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end" class="t">${n0(v)}</text>`;
  }
  for (const v of [10, 50, 100, 250, 500, 1000]) {
    s += `<line x1="${X(v)}" x2="${X(v)}" y1="${height - m.b}" y2="${height - m.b + 4}" stroke="#9ca3af"/>`;
    s += `<text x="${X(v)}" y="${height - m.b + 17}" text-anchor="middle" class="t">${v}</text>`;
  }
  s += `<text x="${(m.l + width - m.r) / 2}" y="${height - 3}" text-anchor="middle" class="t">одновременных студентов (логарифмическая шкала)</text>`;
  s += `<text x="12" y="${m.t + (height - m.t - m.b) / 2}" text-anchor="middle" class="t" transform="rotate(-90 12 ${m.t + (height - m.t - m.b) / 2})">${esc(unit)}</text>`;
  for (const se of series) {
    const d = se.pts.map((p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join("");
    s += `<path d="${d}" fill="none" stroke="${se.color}" stroke-width="2.2"${se.dash ? ` stroke-dasharray="${se.dash}"` : ""}/>`;
    for (const p of se.pts) s += `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="3" fill="${se.color}"/>`;
  }
  return s + "</svg>";
}
function niceStep(raw) {
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((k) => k * p).find((v) => v >= raw);
}
const legend = () =>
  `<div class="legend">${runs
    .map((r) => `<span><i style="border-top:3px ${r.dash ? "dashed" : "solid"} ${r.color}"></i>${esc(r.label)}</span>`)
    .join("")}</div>`;

// ------------------------------------------------------------------ таблицы
function benchTable(group) {
  const names = bench.small.results.filter((r) => r.group === group).map((r) => r.name);
  const get = (k, name) => bench[k].results.find((r) => r.name === name);
  const rows = names
    .map((name) => {
      const s = get("small", name), l = get("large", name);
      const hot = group === "admin" && l && s && l.avg / s.avg > 100;
      return `<tr${hot ? ' class="hot"' : ""}><td>${esc(name)}</td><td class="n">${n1(s?.avg)}</td><td class="n">${n1(s?.p95)}</td><td class="n">${n1(l?.avg)}</td><td class="n">${n1(l?.p95)}</td>${
        group === "admin" ? `<td class="n">${n0(l?.rows_returned)}</td>` : ""
      }</tr>`;
    })
    .join("");
  return `<table><thead><tr><th rowspan="2">Операция</th><th colspan="2" class="c">Малая база, мс</th><th colspan="2" class="c">Большая база, мс</th>${
    group === "admin" ? '<th rowspan="2" class="n">Строк в ответе<br>(большая)</th>' : ""
  }</tr><tr><th class="n">среднее</th><th class="n">p95</th><th class="n">среднее</th><th class="n">p95</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function stagesTable(run, cols) {
  const head = cols.map((c) => `<th class="n">${c[0]}</th>`).join("");
  const body = run.data.stages.map((s) => `<tr>${cols.map((c) => `<td class="n">${c[1](s)}</td>`).join("")}</tr>`).join("");
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}
const COLS_REAL = [
  ["Студентов", (s) => n0(s.vus)],
  ["Операций/с", (s) => n0(s.rps)],
  ["p50, мс", (s) => n1(s.all.p50)],
  ["p95, мс", (s) => n1(s.all.p95)],
  ["p99, мс", (s) => n1(s.all.p99)],
  ["DDL p95, мс", (s) => n1(s.byOp.check_DDL?.p95)],
  ["Ошибок", (s) => n1(100 * s.errorRate) + "%"],
  ["Активно в БД", (s) => n0(s.db.activeMax)],
  ["CPU", (s) => n0(s.db.cpuAvg) + "%"],
];
const COLS_STRESS = [
  ["Студентов", (s) => n0(s.vus)],
  ["Операций/с", (s) => n0(s.rps)],
  ["p50, мс", (s) => n1(s.all.p50)],
  ["p95, мс", (s) => n1(s.all.p95)],
  ["Ожидание пула p95, мс", (s) => n1(s.all.poolWaitP95)],
  ["Ошибок", (s) => n1(100 * s.errorRate) + "%"],
  ["Активно в БД", (s) => n0(s.db.activeMax)],
  ["CPU", (s) => n0(s.db.cpuAvg) + "%"],
];

const RACE_TEXT = {
  "gen x2": "Открыть задание, 2 запроса одновременно",
  "gen x5": "Открыть задание, 5 запросов одновременно",
  "wrong x2 DML": "Неверный ответ ×2, DML",
  "wrong x2 DDL": "Неверный ответ ×2, DDL",
  "wrong x5 DML": "Неверный ответ ×5 при лимите 3, DML",
  "wrong x5 DDL": "Неверный ответ ×5 при лимите 3, DDL",
  "pass x2 DML": "Верный ответ ×2, DML",
  "pass x2 DDL": "Верный ответ ×2, DDL",
};
function raceTable() {
  const get = (phase, mode, sc) => race[phase].report.find((r) => r.mode === mode && r.scenario === sc);
  const body = Object.keys(RACE_TEXT)
    .map((sc) => {
      const cell = (phase, mode) => {
        const r = get(phase, mode, sc);
        return `<td class="n${phase === "before" && r.bad ? " bad" : ""}${phase === "after" && !r.bad ? " ok" : ""}">${r.bad} из ${r.trials}</td>`;
      };
      return `<tr><td>${RACE_TEXT[sc]}</td>${cell("before", "http")}${cell("after", "http")}${cell("before", "db")}${cell("after", "db")}</tr>`;
    })
    .join("");
  return `<table><thead><tr><th rowspan="2">Сценарий</th><th colspan="2" class="c">Через API</th><th colspan="2" class="c">Напрямую в БД</th></tr>
  <tr><th class="n">до</th><th class="n">после</th><th class="n">до</th><th class="n">после</th></tr></thead><tbody>${body}</tbody></table>`;
}
const raceOutcome = (phase, sc) => {
  const r = race[phase].report.find((x) => x.mode === "http" && x.scenario === sc);
  return Object.entries(r.outcomes).sort((a, b) => b[1] - a[1])[0][0];
};

// ------------------------------------------------------------------ документ
const sb = bench.small.info, lb = bench.large.info;
const genBefore = race.before.report.find((r) => r.mode === "http" && r.scenario === "gen x2");
const html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Нагрузочное тестирование</title>
<style>
@page { size: A4; margin: 18mm 17mm 18mm 17mm; }
* { box-sizing: border-box; }
body { font-family: "Segoe UI", Calibri, Arial, sans-serif; font-size: 10.5pt; line-height: 1.45; color: #111827; margin: 0; }
h1 { font-size: 21pt; line-height: 1.15; margin: 0 0 4pt; font-weight: 600; }
.sub { color: #4b5563; margin-bottom: 14pt; }
h2 { font-size: 14pt; margin: 18pt 0 6pt; font-weight: 600; break-after: avoid; border-bottom: 1px solid #d1d5db; padding-bottom: 3pt; }
h3 { font-size: 11.5pt; margin: 12pt 0 4pt; font-weight: 600; break-after: avoid; }
p { margin: 0 0 7pt; }
ul, ol { margin: 0 0 8pt; padding-left: 18pt; }
li { margin-bottom: 3pt; }
code { font-family: Consolas, "Courier New", monospace; font-size: 9.3pt; background: #f3f4f6; padding: 0 3px; border-radius: 3px; }
pre { font-family: Consolas, "Courier New", monospace; font-size: 8.8pt; background: #f3f4f6; padding: 7pt 9pt; border-radius: 4px; white-space: pre-wrap; margin: 0 0 8pt; break-inside: avoid; }
table { border-collapse: collapse; width: 100%; margin: 4pt 0 10pt; font-size: 9.3pt; break-inside: avoid; }
th { text-align: left; font-weight: 600; color: #374151; background: #f3f4f6; padding: 4pt 6pt; border: 1px solid #d1d5db; vertical-align: bottom; }
td { padding: 3.5pt 6pt; border: 1px solid #e5e7eb; vertical-align: top; }
.n { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.c { text-align: center; }
tr.hot td { background: #fef2f2; }
td.bad { color: #b91c1c; font-weight: 600; }
td.ok { color: #047857; }
.summary { background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 6px; padding: 9pt 12pt; margin: 0 0 10pt; }
.summary ul { margin: 0; }
.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8pt; margin: 10pt 0 12pt; }
.kpi { border: 1px solid #d1d5db; border-radius: 6px; padding: 7pt 9pt; }
.kpi b { display: block; font-size: 17pt; font-weight: 600; line-height: 1.1; }
.kpi span { font-size: 8.5pt; color: #4b5563; }
.fig { break-inside: avoid; margin: 6pt 0 10pt; }
.fig .cap { font-size: 9pt; color: #4b5563; margin-top: 2pt; }
.legend { display: flex; flex-wrap: wrap; gap: 4pt 14pt; font-size: 8.8pt; color: #374151; margin: 2pt 0 4pt; }
.legend i { display: inline-block; width: 20px; margin-right: 5px; vertical-align: middle; }
svg .t { font-family: "Segoe UI", Calibri, Arial, sans-serif; font-size: 11px; fill: #4b5563; }
.note { font-size: 9pt; color: #4b5563; }
.break { break-before: page; }
</style></head><body>

<h1>Нагрузочное тестирование системы генерации и проверки заданий</h1>
<div class="sub">НИР «Веб-система для курса по базам данных» · замеры 1 декабря 2026 г. · стенд: ${esc(machine.cpu.trim())}, ${machine.threads} потоков, ${n0(machine.ramGb)} ГБ ОЗУ, PostgreSQL 18.7</div>

<div class="summary"><b>Итог.</b>
<ul>
<li>При <b>1000</b> одновременных студентов (пауза ~3 с между действиями) система обрабатывает <b>${n0(real1000.rps)} операций/с</b>, 95% ответов быстрее <b>${n1(real1000.all.p95)} мс</b>, ошибок нет.</li>
<li>Объём данных (1 млн студентов, ~10 млн вариантов, ~22 млн попыток) на скорость <code>generate_task</code> и <code>check_task</code> не влияет: все запросы идут по индексам.</li>
<li>Потолок одного сервера API — ~${n0(ceilHttp)} операций/с (ограничивает однопоточный Node.js), самой базы — ~${n0(ceilDb)} операций/с (ограничивает процессор). Реальный сценарий использует примерно 1/${n0(headroom)} потолка API.</li>
<li>Найдены и исправлены две гонки при одновременных запросах одного студента; после исправления 0 проблемных испытаний из 1600, производительность не изменилась.</li>
<li>Узкое место вне студенческого контура — две страницы админки: на большой базе список ответов выполняется ~3 минуты, список шаблонов ~38 с.</li>
</ul></div>

<div class="kpis">
<div class="kpi"><b>${n0(real1000.rps)}</b><span>операций/с при 1000 студентах</span></div>
<div class="kpi"><b>${n1(real1000.all.p95)} мс</b><span>p95 ответа при 1000 студентах</span></div>
<div class="kpi"><b>${n0(ceilHttp)}</b><span>потолок API, операций/с</span></div>
<div class="kpi"><b>${n0(ceilDb)}</b><span>потолок БД, операций/с</span></div>
</div>

<h2>1. Цель и вопросы</h2>
<p>Проверить, выдержит ли система пиковую нагрузку, когда порядка тысячи студентов одновременно получают задания и отправляют решения. Конкретные вопросы:</p>
<ol>
<li>Замедляются ли функции генерации и проверки, когда в таблицах миллионы строк?</li>
<li>Сколько одновременных студентов выдерживает связка «сайт → API → PostgreSQL» и что ограничивает её первым?</li>
<li>Корректно ли работает система, если один студент отправляет несколько запросов одновременно (двойное нажатие, несколько вкладок)?</li>
</ol>

<h2>2. Стенд и методика</h2>
<h3>Архитектура под нагрузкой</h3>
<p>Студент работает через сайт, сайт вызывает API, API — функции БД. Для теста в приложение добавлен студенческий API, повторяющий будущий API сайта:</p>
<ul>
<li><code>POST /api/student/generate {isu, templateId}</code> → <code>generate_task</code>;</li>
<li><code>POST /api/student/check {isu, templateId, query}</code> → <code>check_task</code>.</li>
</ul>
<p>Каждый вызов выполняется в своей транзакции: <code>BEGIN; SET LOCAL statement_timeout = '5s'; SELECT …; COMMIT</code>. Подключения берутся из пула node-postgres; размер пула задаётся переменной <code>PG_POOL_MAX</code>. Сервер — production-сборка Next.js 14 (<code>next start</code>), один процесс.</p>

<h3>Данные</h3>
<p>Тесты шли на копиях рабочей базы <code>dbstud</code> (схема, функции, шаблоны, роль-песочница <code>nir_checker</code>); рабочая база не изменялась. Каталог дополнен 11 шаблонами (3 VALUE и 8 DDL всех подтипов: таблицы, изменение таблиц с начальным SQL, представления, функции с проверочным запросом) и копиями до нужного числа шаблонов. История вариантов собрана из пула, сгенерированного самой <code>generate_task</code>, поэтому проверка по ней работает так же, как в реальной системе.</p>
<table><thead><tr><th>База</th><th class="n">Студентов</th><th class="n">Шаблонов</th><th class="n">Вариантов</th><th class="n">Попыток</th><th class="n">Размер</th></tr></thead><tbody>
<tr><td>Малая, <code>dbstud_small</code></td><td class="n">${n0(VOLUMES.small.users)}</td><td class="n">${n0(VOLUMES.small.templates)}</td><td class="n">${n0(+sb.variants)}</td><td class="n">${n0(+sb.attempts)}</td><td class="n">${VOLUMES.small.size}</td></tr>
<tr><td>Большая, <code>dbstud_load</code></td><td class="n">${n0(VOLUMES.large.users)}</td><td class="n">${n0(VOLUMES.large.templates)}</td><td class="n">${n0(VOLUMES.large.variants)}</td><td class="n">${n0(VOLUMES.large.attempts)}</td><td class="n">${VOLUMES.large.size}</td></tr>
</tbody></table>

<h3>Инструменты и метрики</h3>
<ul>
<li><code>load-test/setup.mjs</code> — создание и наполнение копии базы;</li>
<li><code>load-test/bench.mjs</code> — одиночные вызовы по очереди; время и число полных сканирований таблиц (<code>pg_stat_user_tables</code>);</li>
<li><code>load-test/load.mjs</code> — параллельная нагрузка ступенями 10 → 50 → 100 → 250 → 500 → 1000 студентов; через API (HTTP) или напрямую в БД;</li>
<li><code>load-test/race.mjs</code> — одновременные запросы одного студента, по 100 испытаний на сценарий.</li>
</ul>
<p>Метрики: пропускная способность (операций/с); задержка с точки зрения студента — медиана (p50), 95-й и 99-й перцентили; время ожидания подключения из пула; доля ошибок; со стороны БД раз в секунду — активные запросы, ожидания блокировок, загрузка CPU. Первые 5 с каждой ступени в задержки не входят. Ошибкой считается всё, кроме ответов pass/fail и ошибок в SQL самого студента.</p>
<p>Сценарий виртуального студента: открыть задание → с вероятностью 40% отправить запрос с синтаксической ошибкой → неверный ответ → верный ответ, затем следующее задание. Типы заданий: DML 70%, DDL 20%, VALUE 10%. Каждый виртуальный студент — отдельный студент без заданий в базе.</p>

<h2 class="break">3. Этап 1. Влияние объёма данных</h2>
<p>Одни и те же вызовы по одному на малой и на большой базе. Студенческие функции работают одинаково быстро: внутри <code>generate_task</code> и <code>check_task</code> все обращения к большим таблицам идут по индексам (поиск студента по ИСУ, варианта по паре студент–шаблон, номера попытки по уникальному индексу), полных сканирований больших таблиц не зафиксировано. Разница между базами в пределах разброса замера.</p>
${benchTable("student")}
<p>Запросы админки ведут себя иначе: две страницы читают таблицы целиком.</p>
${benchTable("admin")}
<ul>
<li><b>Список ответов</b> (<code>/api/answers</code>) отдаёт все варианты без постраничного вывода и для каждого считает попытки подзапросом: ~3 минуты только в БД; передать 10 млн строк в браузер сервер не сможет.</li>
<li><b>Список шаблонов</b> (<code>/api/templates</code>) для счётчиков «вариантов» и «сдавших» каждый раз полностью читает <code>student_task_variants</code>.</li>
</ul>
<p>Вывод: на студентов объём данных не влияет; админке нужны постраничный вывод и предрасчёт или индекс для счётчиков.</p>

<h2>4. Этап 2. Параллельная нагрузка</h2>
<h3>Реальный сценарий</h3>
<p>Пауза между действиями студента 1,5–4,5 с, пул API — 10 подключений, ступени по 60 с, тестовая база — большая.</p>
${stagesTable(real, COLS_REAL)}
<p>Даже при 1000 студентах в базе одновременно активны не больше ${n0(real1000.db.activeMax)} запросов: каждый выполняется за единицы миллисекунд, ожидания подключения из пула нет, загрузка CPU ~${n0(real1000.db.cpuAvg)}%.</p>

<h3>Стресс: студенты без пауз</h3>
<p>Чтобы найти потолок, студенты отправляют следующий запрос сразу после ответа на предыдущий. Сравниваются три конфигурации: через API с пулом 10 и 50 и напрямую в БД с пулом 50.</p>
<div class="fig">${legend()}${lineChart({ field: (s) => s.rps, title: "Операций в секунду", unit: "операций/с" })}<div class="cap">Рис. 1. Пропускная способность в зависимости от числа одновременных студентов.</div></div>
<div class="fig">${lineChart({ field: (s) => s.all.p95, title: "Время ответа p95", unit: "p95, мс" })}<div class="cap">Рис. 2. Время ответа p95 (ожидание в очереди + работа функции).</div></div>

<h3 class="break">Через API, пул 10</h3>
${stagesTable(runs[1], COLS_STRESS)}
<h3>Через API, пул 50</h3>
${stagesTable(runs[2], COLS_STRESS)}
<h3>Напрямую в БД, пул 50</h3>
${stagesTable(runs[3], COLS_STRESS)}

<h3>Интерпретация</h3>
<ul>
<li><b>Через API потолок ~${n0(ceilHttp)} операций/с и не зависит от размера пула.</b> С пулом 50 в базе активны лишь 11–15 запросов, CPU ~45%: запросы ждут не подключения к БД, а очереди к единственному потоку Node.js, в котором работает сервер приложения. Время «ожидания пула» в таблицах включает эту очередь.</li>
<li><b>Напрямую база выдаёт ~${n0(ceilDb)} операций/с</b> — в 2,2 раза больше; при этом заняты все 50 подключений и ~95% CPU. Дальше рост числа студентов только увеличивает задержки; сильнее всего растёт время DDL-проверок (p95 с ~30 до ~230–600 мс), так как они самые тяжёлые.</li>
<li><b>При перегрузке ошибок нет.</b> Ни на одной ступени не было отказов, таймаутов, ожиданий блокировок и deadlock-ов — система деградирует плавно, увеличивая время ответа (до ~0,6 с при 1000 студентах без пауз).</li>
<li><b>Запас для реального сценария — примерно ${n0(headroom)}-кратный</b> по потолку одного процесса API.</li>
</ul>

<h2>5. Этап 3. Одновременные запросы одного студента</h2>
<p>Каждое испытание — новый студент без заданий; запросы отправляются одновременно через API (как двойное нажатие на сайте) и напрямую в БД с разных подключений (худший случай). В таблице — число испытаний из 100, в которых результат отличается от последовательных нажатий.</p>
${raceTable()}
<h3>Найденные ошибки</h3>
<ol>
<li><b>Двойное открытие задания.</b> Оба вызова <code>generate_task</code> генерировали вариант; сохранялся первый (<code>ON CONFLICT DO NOTHING</code>), но второй возвращал свой. В ${genBefore.bad} из 100 испытаний студент получал условие, которого нет в базе, и его верное решение проверялось бы по чужому эталону.</li>
<li><b>Одновременные проверки.</b> Обе проверки считали один и тот же номер попытки (<code>MAX(attempt_num) + 1</code>), вторая падала на уникальном ключе <code>uq_student_attempt</code> — студент получал «Ошибка БД» (HTTP 500), попытка не записывалась. Целостность данных не нарушалась: лимит попыток не превышался, дублей не было.</li>
</ol>
<h3>Исправления</h3>
<p><code>sql/02_generate_task.sql</code> — возвращать вариант, сохранённый в базе. Второй вызов ждёт COMMIT первого на уникальном индексе, а следующий SELECT (новый снимок в READ COMMITTED) видит его вариант:</p>
<pre>INSERT INTO student_task_variants (...) VALUES (...)
ON CONFLICT (student_id, template_id) DO NOTHING;

RETURN QUERY
SELECT body, variant
FROM student_task_variants
WHERE student_id = v_user_id AND template_id = p_template_id;</pre>
<p><code>sql/03_check_task.sql</code> — блокировать строку варианта, чтобы проверки одного студента по одному заданию шли по очереди. Другие студенты и задания не ждут:</p>
<pre>SELECT stv.solution, stv.is_passed, tt.task_type, ...
FROM student_task_variants stv
JOIN task_templates tt ON tt.id = stv.template_id
WHERE stv.student_id = v_user_id AND stv.template_id = p_template_id
FOR UPDATE OF stv;</pre>
<p>После исправления все сценарии дают ожидаемый результат: каждый получает сохранённый вариант; из двух неверных ответов засчитываются оба; из пяти при лимите 3 — три, остальные получают «${esc(raceOutcome("after", "wrong x5 DML").split(" | ")[0].replace(/^error: /, ""))}»; из двух верных — «pass» и «Задание уже сдано». Повторный стресс-тест напрямую в БД: ${n0(ceilDbFixed)} операций/с против ${n0(ceilDb)} до исправления — в пределах разброса.</p>

<h2>6. Выводы и рекомендации</h2>
<ol>
<li>Студенческий контур (генерация и проверка) готов к пику в ~1000 одновременных студентов с большим запасом; объём данных на него не влияет.</li>
<li>Первым ограничивает сервер приложения. Для роста — запустить несколько процессов API (Node.js cluster / PM2 / несколько экземпляров за балансировщиком): база выдерживает примерно вдвое больше одного процесса. Увеличивать пул подключений одного процесса бессмысленно.</li>
<li>При нескольких экземплярах API следить за суммой их пулов относительно <code>max_connections = 100</code> PostgreSQL; при необходимости поставить PgBouncer.</li>
<li>Исправления гонок применить к рабочей базе (раздел 8).</li>
<li>Доработать админку: постраничный вывод в списке ответов и вариантах шаблона, подсчёт попыток без подзапроса на каждую строку, счётчики в списке шаблонов без полного чтения таблицы.</li>
</ol>

<h2>7. Ограничения</h2>
<ul>
<li>Генератор нагрузки, сервер API и PostgreSQL работали на одной машине и делили процессор; абсолютные значения потолка занижены, на отдельном сервере БД они будут выше.</li>
<li>Тестировалась локальная база без сетевой задержки; на удалённом сервере к каждому вызову добавится время сети (несколько обращений на транзакцию).</li>
<li>Сценарий студента синтетический: ответы — эталон, заведомо неверный запрос или запрос с синтаксической ошибкой; «тяжёлые» запросы студентов (например, декартово произведение) ограничиваются таймаутом 5 с и отдельно не нагружались.</li>
<li>Одиночные замеры (этап 1) — 10–30 вызовов на операцию; разница в доли миллисекунды между базами находится в пределах разброса.</li>
</ul>

<h2>8. Что применить к рабочей базе</h2>
<p>Изменены только две функции; схема таблиц и данные не меняются. Оба файла идемпотентны (<code>CREATE OR REPLACE</code>, миграции с <code>IF NOT EXISTS</code>):</p>
<pre>psql -d dbstud -U postgres -v ON_ERROR_STOP=1 -f sql/02_generate_task.sql -f sql/03_check_task.sql</pre>
<p class="note">Проверка после применения: <code>SELECT pg_get_functiondef('check_task'::regproc) LIKE '%FOR UPDATE OF stv%';</code> — должно вернуть <code>true</code>.</p>
<p class="note">Служебная схема <code>load_test</code>, тестовые студенты и шаблоны есть только в копиях <code>dbstud_load</code> и <code>dbstud_small</code> и в рабочую базу не переносятся.</p>

<h3>Как повторить замеры</h3>
<pre>node load-test/setup.mjs                                  # копия dbstud → dbstud_load, 1 млн студентов
node load-test/bench.mjs --db dbstud_load                 # этап 1
DATABASE_URL=…/dbstud_load PG_POOL_MAX=10 npx next start -p 3100
node load-test/load.mjs --mode http                       # реальный сценарий
node load-test/load.mjs --mode http --think-ms 0 --stage-sec 30   # стресс
node load-test/load.mjs --mode db --pool 50 --think-ms 0 --stage-sec 20
node load-test/race.mjs --trials 100                      # этап 3
node load-test/report-pdf.mjs                             # этот документ</pre>
</body></html>`;

// ------------------------------------------------------------------ печать в PDF
const tmp = mkdtempSync(path.join(os.tmpdir(), "nir-report-"));
const htmlPath = path.join(tmp, "report.html");
writeFileSync(htmlPath, html);
const browsers = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);
const browser = browsers.find((b) => existsSync(b));
if (!browser) throw new Error("Не найден Chrome/Edge — укажите путь в CHROME_PATH");
execFileSync(
  browser,
  ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--user-data-dir=${path.join(tmp, "profile")}`, `--print-to-pdf=${OUT}`, pathToFileURL(htmlPath).href],
  { stdio: "ignore" },
);
console.log("PDF:", path.relative(ROOT, OUT));
console.log("HTML (для проверки):", htmlPath);
