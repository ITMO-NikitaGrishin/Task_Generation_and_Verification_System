"use client";

/**
 * Страница студента — пример сайта, который работает с БД только через студенческий API:
 *   GET  /api/student/templates?isu=…   список заданий и прогресс студента
 *   POST /api/student/generate          выдать вариант (generate_task)
 *   POST /api/student/check             проверить ответ (check_task)
 * Справа — журнал обмена с API: что ушло, что пришло и какую функцию БД вызвал сервер.
 * Своему сайту достаточно делать те же HTTP-запросы (см. README, «Студенческий API»).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { TASK_TYPE_BADGE, parseTaskType } from "@/lib/taskTypes";

type Template = {
  id: number;
  title: string;
  task_type: string;
  topic: string | null;
  difficulty: number | null;
  max_attempts: number | null;
  status: "new" | "issued" | "passed";
  attempts_used: number;
};
type CheckResult = { status: "pass" | "fail" | "error"; error_msg: string | null };
type LogEntry = {
  id: number;
  at: string;
  /** Что это за запрос и зачем страница его отправила — по-русски. */
  title: string;
  method: "GET" | "POST";
  url: string;
  reqBody?: unknown;
  status?: number;
  ms?: number;
  pool?: number;
  db?: number;
  resBody?: unknown;
  sql: string;
};

/** Какую SQL выполняет API на каждом маршруте — для наглядности в журнале. */
const SQL_OF: Record<string, string> = {
  templates:
    "SELECT id, isu, name FROM users WHERE isu = $1;\nSELECT … FROM task_templates\n  LEFT JOIN student_task_variants …  -- выдано / сдано\n  LEFT JOIN LATERAL (count попыток) …",
  generate: "SELECT task_body, task_variant FROM generate_task($1 /*isu*/, $2 /*templateId*/);",
  check: "SELECT status, error_msg FROM check_task($1 /*isu*/, $2 /*templateId*/, $3 /*query*/);",
};
const TX = "BEGIN; SET LOCAL statement_timeout = '5s'; … ; COMMIT;";

/** Справка по методам API — показывается вверху журнала. */
const API_HELP = [
  {
    method: "GET",
    url: "/api/student/templates?isu=…",
    what: "Список заданий и прогресс студента: выдано ли, сдано ли, сколько попыток. Условия и эталоны не отдаёт.",
  },
  {
    method: "POST",
    url: "/api/student/generate",
    what: "Выдать студенту вариант задания (generate_task). Повторный вызов возвращает тот же вариант.",
  },
  {
    method: "POST",
    url: "/api/student/check",
    what: "Проверить ответ (check_task): pass — сдано, fail — неверно (попытка), error — ошибка в запросе (не попытка).",
  },
];

const STATUS_LABEL = { new: "не начато", issued: "выдано", passed: "сдано" } as const;
const STATUS_STYLE = {
  new: "bg-slate-100 text-slate-600",
  issued: "bg-amber-100 text-amber-800",
  passed: "bg-emerald-100 text-emerald-800",
} as const;
const ANSWER_HINT: Record<string, string> = {
  DML: "SELECT … — результат сравнивается с эталоном",
  DDL: "CREATE TABLE … / CREATE VIEW … / CREATE FUNCTION … — можно несколько команд",
  VALUE: "Только ответ, например 42",
};

export default function StudentPage() {
  const [isuInput, setIsuInput] = useState("100");
  const [student, setStudent] = useState<{ isu: number; name: string } | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [body, setBody] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [result, setResult] = useState<CheckResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<null | "login" | "generate" | "check">(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const nextId = useRef(1);

  /** Запрос к API с записью в журнал. */
  const api = useCallback(async (title: string, method: "GET" | "POST", url: string, sqlKey: string, reqBody?: unknown) => {
    const id = nextId.current++;
    const entry: LogEntry = { id, at: new Date().toLocaleTimeString("ru-RU"), title, method, url, reqBody, sql: SQL_OF[sqlKey] };
    setLog((l) => [entry, ...l].slice(0, 30));
    const t0 = performance.now();
    let status = 0;
    let data: unknown = null;
    let timing: Record<string, number> = {};
    try {
      const res = await fetch(url, {
        method,
        headers: reqBody ? { "content-type": "application/json" } : undefined,
        body: reqBody ? JSON.stringify(reqBody) : undefined,
      });
      status = res.status;
      // Server-Timing: pool;dur=0.05, db;dur=3.20 — ожидание пула и работа БД на сервере
      const re = /(\w+);dur=([\d.]+)/g;
      const st = res.headers.get("server-timing") ?? "";
      for (let m = re.exec(st); m; m = re.exec(st)) timing[m[1]] = Number(m[2]);
      data = await res.json().catch(() => null);
    } catch (e) {
      data = { error: "Нет связи с сервером: " + (e as Error).message };
      timing = {};
    }
    const ms = performance.now() - t0;
    setLog((l) => l.map((x) => (x.id === id ? { ...x, status, ms, pool: timing.pool, db: timing.db, resBody: data } : x)));
    return { ok: status >= 200 && status < 300, status, data: data as Record<string, unknown> };
  }, []);

  const loadTemplates = useCallback(
    async (isu: string, why: string) => {
      const r = await api(why, "GET", `/api/student/templates?isu=${encodeURIComponent(isu)}`, "templates");
      if (!r.ok) {
        setError(String(r.data?.error ?? "Ошибка " + r.status));
        return false;
      }
      setStudent(r.data.student as { isu: number; name: string });
      setTemplates(r.data.templates as Template[]);
      return true;
    },
    [api],
  );

  async function login(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy("login");
    setError(null);
    setSelectedId(null);
    setBody(null);
    setResult(null);
    const ok = await loadTemplates(isuInput.trim(), "Вход: загрузить задания студента");
    if (!ok) {
      setStudent(null);
      setTemplates([]);
    }
    setBusy(null);
  }

  // Вход при открытии страницы. Флаг — чтобы в режиме разработки (React StrictMode
  // запускает эффект дважды) в журнале не было лишнего запроса.
  const autoLogin = useRef(false);
  useEffect(() => {
    if (autoLogin.current) return;
    autoLogin.current = true;
    login();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selected = templates.find((t) => t.id === selectedId) ?? null;

  async function generate(t: Template) {
    if (!student) return;
    setBusy("generate");
    setError(null);
    const r = await api(
      t.status === "new" ? "Выдать задание" : "Открыть выданное задание (вернётся тот же вариант)",
      "POST",
      "/api/student/generate",
      "generate",
      { isu: student.isu, templateId: t.id },
    );
    if (r.ok) {
      setBody(String(r.data.body));
      if (t.status === "new") await loadTemplates(String(student.isu), "Обновить статусы: задание выдано");
    } else setError(String(r.data?.error ?? "Ошибка " + r.status));
    setBusy(null);
  }

  async function select(t: Template) {
    setSelectedId(t.id);
    setBody(null);
    setAnswer("");
    setResult(null);
    setError(null);
    // уже выданное задание: повторный generate возвращает тот же вариант
    if (t.status !== "new") await generate(t);
  }

  async function check() {
    if (!student || !selected) return;
    setBusy("check");
    setError(null);
    setResult(null);
    const r = await api("Проверить ответ", "POST", "/api/student/check", "check", {
      isu: student.isu,
      templateId: selected.id,
      query: answer,
    });
    if (r.ok) {
      setResult(r.data as unknown as CheckResult);
      await loadTemplates(String(student.isu), "Обновить статусы и попытки после проверки");
    } else setError(String(r.data?.error ?? "Ошибка " + r.status));
    setBusy(null);
  }

  const attemptsLeft = selected?.max_attempts != null ? selected.max_attempts - selected.attempts_used : null;

  return (
    <div className="mx-auto max-w-[1500px] px-4 py-6 lg:px-8">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Задания по базам данных</h1>
          <p className="mt-1 text-sm text-slate-500">
            Пример студенческого сайта: всё общение с БД идёт через HTTP API — журнал запросов справа.
          </p>
        </div>
        <form onSubmit={login} className="flex items-end gap-2">
          <label className="text-sm">
            <span className="mb-1 block text-xs font-medium text-slate-500">ИСУ студента</span>
            <input
              id="isu"
              value={isuInput}
              onChange={(e) => setIsuInput(e.target.value)}
              inputMode="numeric"
              className="w-36 rounded-lg border border-slate-300 bg-white px-3 py-2 text-base outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
            />
          </label>
          <button
            type="submit"
            disabled={busy !== null}
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
          >
            Войти
          </button>
        </form>
      </header>

      <div className="grid gap-5 lg:grid-cols-[300px_minmax(0,1fr)_420px]">
        {/* Список заданий */}
        <section className="min-w-0 rounded-2xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 px-4 py-3">
            <div className="text-sm font-semibold text-slate-900">{student ? student.name : "Студент не выбран"}</div>
            <div className="text-xs text-slate-500">
              {student
                ? `ИСУ ${student.isu} · сдано ${templates.filter((t) => t.status === "passed").length} из ${templates.length}`
                : "Введите ИСУ (в тестовых данных — 100…103)"}
            </div>
          </div>
          <ul className="max-h-[70vh] overflow-auto p-2">
            {templates.map((t) => (
              <li key={t.id}>
                <button
                  onClick={() => select(t)}
                  disabled={busy !== null}
                  className={`w-full rounded-lg px-3 py-2 text-left transition-colors disabled:cursor-wait ${
                    t.id === selectedId ? "bg-emerald-50 ring-1 ring-emerald-500/30" : "hover:bg-slate-50"
                  }`}
                >
                  <div className="text-sm leading-snug text-slate-800">{t.title}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className={`rounded px-1.5 py-0.5 font-medium ${TASK_TYPE_BADGE[parseTaskType(t.task_type)]}`}>{t.task_type}</span>
                    <span className={`rounded px-1.5 py-0.5 ${STATUS_STYLE[t.status]}`}>{STATUS_LABEL[t.status]}</span>
                    {t.attempts_used > 0 && (
                      <span className="text-slate-500">
                        попыток {t.attempts_used}/{t.max_attempts ?? "∞"}
                      </span>
                    )}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </section>

        {/* Задание */}
        <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-5">
          {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
          {!selected ? (
            <div className="py-16 text-center text-sm text-slate-500">Выберите задание в списке слева.</div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className={`rounded px-1.5 py-0.5 font-medium ${TASK_TYPE_BADGE[parseTaskType(selected.task_type)]}`}>{selected.task_type}</span>
                {selected.topic && <span>{selected.topic}</span>}
                {selected.difficulty != null && <span>· сложность {selected.difficulty}</span>}
                {attemptsLeft != null && <span>· осталось попыток: {Math.max(0, attemptsLeft)}</span>}
              </div>
              <h2 className="mt-2 text-xl font-semibold text-slate-900">{selected.title}</h2>

              {body === null ? (
                <div className="mt-6">
                  {selected.status === "new" ? (
                    <>
                      <p className="mb-3 text-sm text-slate-600">
                        Задание ещё не выдано. Система сгенерирует ваш персональный вариант — его условие не изменится при повторном открытии.
                      </p>
                      <button
                        onClick={() => generate(selected)}
                        disabled={busy !== null}
                        className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {busy === "generate" ? "Генерация…" : "Получить задание"}
                      </button>
                    </>
                  ) : (
                    <p className="text-sm text-slate-500">Загрузка условия…</p>
                  )}
                </div>
              ) : (
                <>
                  <div className="mt-4 whitespace-pre-wrap rounded-xl bg-slate-50 px-4 py-3 text-[15px] leading-relaxed text-slate-800">{body}</div>

                  <label htmlFor="answer" className="mb-1 mt-5 block text-sm font-medium text-slate-700">
                    Ваш ответ
                  </label>
                  <textarea
                    id="answer"
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    rows={selected.task_type === "VALUE" ? 2 : 8}
                    placeholder={ANSWER_HINT[selected.task_type] ?? ""}
                    disabled={selected.status === "passed"}
                    spellCheck={false}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm outline-none focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 disabled:bg-slate-50"
                  />
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <button
                      onClick={check}
                      disabled={busy !== null || !answer.trim() || selected.status === "passed"}
                      className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {busy === "check" ? "Проверка…" : "Отправить на проверку"}
                    </button>
                    {selected.status === "passed" && !result && <span className="text-sm text-emerald-700">Задание уже сдано.</span>}
                  </div>

                  {result && (
                    <div
                      className={`mt-4 rounded-xl px-4 py-3 text-sm ${
                        result.status === "pass"
                          ? "bg-emerald-50 text-emerald-900"
                          : result.status === "fail"
                            ? "bg-amber-50 text-amber-900"
                            : "bg-red-50 text-red-900"
                      }`}
                    >
                      <b>{result.status === "pass" ? "Верно — задание сдано." : result.status === "fail" ? "Неверно." : "Ошибка."}</b>{" "}
                      {result.error_msg}
                      {result.status === "error" && (
                        <div className="mt-1 text-xs opacity-80">Ошибки в запросе не считаются попыткой.</div>
                      )}
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </section>

        {/* Журнал API */}
        <section className="min-w-0 rounded-2xl border border-slate-200 bg-slate-900 text-slate-100">
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <div>
              <div className="text-sm font-semibold">Обмен с API</div>
              <div className="text-[11px] text-slate-400">Браузер → Next.js API → функция PostgreSQL</div>
            </div>
            <button onClick={() => setLog([])} className="rounded px-2 py-1 text-xs text-slate-400 hover:bg-white/10 hover:text-white">
              Очистить
            </button>
          </div>
          <details className="border-b border-white/10 px-4 py-2 text-xs">
            <summary className="cursor-pointer text-slate-300 hover:text-white">Какие методы есть в API</summary>
            <ul className="mt-2 space-y-2 pb-1">
              {API_HELP.map((h) => (
                <li key={h.url}>
                  <span className="font-mono font-semibold text-sky-300">{h.method}</span>{" "}
                  <span className="font-mono">{h.url}</span>
                  <div className="mt-0.5 text-slate-400">{h.what}</div>
                </li>
              ))}
            </ul>
            <div className="pb-1 text-slate-500">Новые запросы — сверху. Нажмите на запрос, чтобы увидеть JSON и SQL.</div>
          </details>
          <div className="max-h-[75vh] space-y-2 overflow-auto p-3">
            {log.length === 0 && <div className="py-8 text-center text-xs text-slate-500">Запросов пока нет.</div>}
            {log.map((e) => (
              <details key={e.id} className="rounded-lg bg-white/5 text-xs">
                <summary className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-2">
                  <span className="w-full text-[12px] font-medium text-white">{e.title}</span>
                  <span className="font-mono font-semibold text-sky-300">{e.method}</span>
                  <span className="min-w-0 flex-1 truncate font-mono text-slate-300">{e.url}</span>
                  <span
                    className={`rounded px-1.5 font-mono ${
                      e.status == null ? "bg-slate-600" : e.status < 300 ? "bg-emerald-700" : e.status < 500 ? "bg-amber-700" : "bg-red-700"
                    }`}
                  >
                    {e.status ?? "…"}
                  </span>
                  {e.ms != null && <span className="font-mono text-slate-400">{Math.round(e.ms)} мс</span>}
                </summary>
                <div className="space-y-2 border-t border-white/10 px-3 py-2">
                  <div className="text-slate-400">{e.at}</div>
                  {e.reqBody !== undefined && <Block title="Запрос (JSON)">{JSON.stringify(e.reqBody, null, 2)}</Block>}
                  <Block title="SQL на сервере">{`${TX}\n${e.sql}`}</Block>
                  {e.resBody !== undefined && <Block title="Ответ (JSON)">{JSON.stringify(e.resBody, null, 2)}</Block>}
                  {e.db != null && (
                    <div className="text-slate-400">
                      Server-Timing: ожидание пула {e.pool?.toFixed(1)} мс · работа БД {e.db.toFixed(1)} мс
                    </div>
                  )}
                  <CopyCurl entry={e} />
                </div>
              </details>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

function Block({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <div className="mb-0.5 text-[10px] font-medium text-slate-400">{title}</div>
      <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded bg-black/30 px-2 py-1.5 font-mono text-[11px] leading-relaxed text-slate-200">
        {children}
      </pre>
    </div>
  );
}

/** Тот же запрос командой curl — чтобы повторить его из терминала или своего бэкенда. */
function CopyCurl({ entry }: { entry: LogEntry }) {
  const [copied, setCopied] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const cmd =
    entry.method === "GET"
      ? `curl "${origin}${entry.url}"`
      : `curl -X POST "${origin}${entry.url}" -H "content-type: application/json" -d '${JSON.stringify(entry.reqBody).replace(/'/g, "'\\''")}'`;
  return (
    <button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(cmd);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          /* буфер обмена недоступен — команду можно выделить вручную */
        }
      }}
      title={cmd}
      className="rounded border border-white/15 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-white/10"
    >
      {copied ? "Скопировано" : "Скопировать как curl"}
    </button>
  );
}
