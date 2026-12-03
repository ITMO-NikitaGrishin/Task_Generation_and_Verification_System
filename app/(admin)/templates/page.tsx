"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useCreatedFlash } from "@/lib/useCreatedFlash";
import {
  DDL_KINDS,
  DDL_KIND_LABELS,
  TASK_TYPES,
  TASK_TYPE_BADGE,
  parseDdlKind,
  parseTaskType,
} from "@/lib/taskTypes";

type Row = {
  id: string;
  title: string;
  task_type: string;
  ddl_kind: string | null;
  difficulty: number | null;
  topic: string | null;
  max_attempts: number | null;
  variants_count: number;
  students_passed: number;
};

type SortKey =
  | "title"
  | "task_type"
  | "difficulty"
  | "topic"
  | "max_attempts"
  | "variants_count"
  | "students_passed";

type SortDir = "asc" | "desc";

function sortTemplates(rows: Row[], key: SortKey, dir: SortDir): Row[] {
  const mul = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    let cmp = 0;
    switch (key) {
      case "title":
        cmp = (a.title ?? "").localeCompare(b.title ?? "", "ru", {
          sensitivity: "base",
        });
        break;
      case "task_type":
        cmp =
          (a.task_type ?? "").localeCompare(b.task_type ?? "") ||
          (a.ddl_kind ?? "").localeCompare(b.ddl_kind ?? "");
        break;
      case "topic":
        cmp = (a.topic ?? "").localeCompare(b.topic ?? "", "ru", {
          sensitivity: "base",
        });
        break;
      case "difficulty":
      case "max_attempts":
      case "variants_count":
      case "students_passed": {
        const na =
          a[key] === null || a[key] === undefined
            ? Number.POSITIVE_INFINITY
            : Number(a[key]);
        const nb =
          b[key] === null || b[key] === undefined
            ? Number.POSITIVE_INFINITY
            : Number(b[key]);
        cmp = na - nb;
        break;
      }
      default:
        cmp = 0;
    }
    if (cmp !== 0) return cmp * mul;
    return Number(a.id) - Number(b.id);
  });
}

export default function TemplatesPage() {
  const router = useRouter();
  const created = useCreatedFlash((id) => `Задание #${id} создано`);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const [searchTitle, setSearchTitle] = useState("");
  const [filterDifficulty, setFilterDifficulty] = useState("");
  const [filterTaskType, setFilterTaskType] = useState("");
  const [filterTopic, setFilterTopic] = useState("");

  const difficultyOptions = useMemo(
    () =>
      Array.from(new Set(rows.map((r) => r.difficulty).filter((d): d is number => d !== null))).sort(
        (a, b) => a - b,
      ),
    [rows],
  );

  const topicOptions = useMemo(
    () =>
      Array.from(
        new Set(rows.map((r) => r.topic).filter((t): t is string => t !== null && t !== "")),
      ).sort((a, b) => a.localeCompare(b, "ru", { sensitivity: "base" })),
    [rows],
  );

  const filteredRows = useMemo(() => {
    return rows.filter((r) => {
      if (searchTitle && !r.title.toLowerCase().includes(searchTitle.toLowerCase())) return false;
      if (filterDifficulty && String(r.difficulty) !== filterDifficulty) return false;
      if (filterTaskType) {
        // значение фильтра: "DML" / "VALUE" / "DDL" (все DDL) / "DDL:<подтип>"
        const [type, kind] = filterTaskType.split(":");
        if (r.task_type !== type) return false;
        if (kind && r.ddl_kind !== kind) return false;
      }
      if (filterTopic && r.topic !== filterTopic) return false;
      return true;
    });
  }, [rows, searchTitle, filterDifficulty, filterTaskType, filterTopic]);

  const sortedRows = useMemo(() => {
    if (sortKey === null) return filteredRows;
    return sortTemplates(filteredRows, sortKey, sortDir);
  }, [filteredRows, sortKey, sortDir]);

  function toggleSort(key: SortKey) {
    if (sortKey !== key) {
      setSortKey(key);
      setSortDir("asc");
      return;
    }
    if (sortDir === "asc") {
      setSortDir("desc");
    } else {
      setSortKey(null);
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/templates");
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError((j as { error?: string }).error ?? "Ошибка загрузки");
        return;
      }
      setRows(await res.json());
    } catch {
      setError("Сеть недоступна");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto max-w-6xl">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="admin-page-title">Шаблоны заданий</h1>
          <p className="admin-page-sub">Редактирование шаблонов и просмотр статистики по вариантам</p>
        </div>
        <button
          type="button"
          onClick={() => router.push("/templates/new")}
          className="admin-btn-primary shrink-0"
        >
          + Создать задание
        </button>
      </div>

      {created && (
        <div className="admin-alert-success mb-5">{created}</div>
      )}

      {error && (
        <div className="admin-alert-error mb-5">{error}</div>
      )}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <input
          className="admin-input"
          placeholder="Поиск по названию…"
          value={searchTitle}
          onChange={(e) => setSearchTitle(e.target.value)}
        />
        <select
          className="admin-input"
          value={filterDifficulty}
          onChange={(e) => setFilterDifficulty(e.target.value)}
        >
          <option value="">Все уровни сложности</option>
          {difficultyOptions.map((d) => (
            <option key={d} value={String(d)}>
              {d}
            </option>
          ))}
        </select>
        <select
          className="admin-input"
          value={filterTaskType}
          onChange={(e) => setFilterTaskType(e.target.value)}
        >
          <option value="">Все типы</option>
          {TASK_TYPES.flatMap((t) => [
            <option key={t} value={t}>
              {t === "DDL" ? "DDL — все" : t}
            </option>,
            ...(t === "DDL"
              ? DDL_KINDS.map((k) => (
                  <option key={`DDL:${k}`} value={`DDL:${k}`}>
                    {`DDL — ${DDL_KIND_LABELS[k]}`}
                  </option>
                ))
              : []),
          ])}
        </select>
        <select
          className="admin-input"
          value={filterTopic}
          onChange={(e) => setFilterTopic(e.target.value)}
        >
          <option value="">Все темы</option>
          {topicOptions.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      <div className="admin-card">
        <table className="w-full text-left text-sm">
          <thead className="admin-table-head">
            <tr>
              {(
                [
                  ["title", "Название"],
                  ["task_type", "Тип"],
                  ["difficulty", "Сложность"],
                  ["topic", "Тема"],
                  ["max_attempts", "Попыток"],
                  ["variants_count", "Вариантов"],
                  ["students_passed", "Сдали"],
                ] as const
              ).map(([key, label]) => {
                const active = sortKey !== null && sortKey === key;
                const titleHint =
                  sortKey !== key
                    ? "По возрастанию"
                    : sortDir === "asc"
                      ? "По убыванию"
                      : "Сбросить сортировку";
                return (
                  <th key={key} scope="col" className="px-3 py-3 align-bottom first:pl-5 last:pr-5">
                    <button
                      type="button"
                      onClick={() => toggleSort(key)}
                      title={titleHint}
                      className={`flex w-full items-center justify-between gap-1 rounded-lg px-2 py-1.5 text-left font-semibold transition-colors ${
                        active
                          ? "bg-emerald-50/80 text-emerald-800 ring-1 ring-emerald-600/15"
                          : "text-slate-600 hover:bg-slate-100/90 hover:text-slate-800"
                      }`}
                    >
                      <span>{label}</span>
                      <span className="w-4 shrink-0 text-center font-mono text-[11px] normal-case tabular-nums">
                        {active ? (sortDir === "asc" ? "↑" : "↓") : ""}
                      </span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-500">
                  Загрузка…
                </td>
              </tr>
            ) : sortedRows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-500">
                  {rows.length === 0 ? "Пока нет заданий" : "Ничего не найдено"}
                </td>
              </tr>
            ) : (
              sortedRows.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => router.push(`/templates/${r.id}`)}
                  className="cursor-pointer border-b border-slate-100/90 transition last:border-0 hover:bg-gradient-to-r hover:from-emerald-50/50 hover:to-transparent"
                >
                  <td className="px-5 py-3.5 font-medium text-slate-900 first:rounded-bl-2xl">
                    {r.title}
                  </td>
                  <td className="px-4 py-3.5 tabular-nums">
                    <span className={`inline-block rounded px-1.5 py-0.5 text-xs font-semibold ${TASK_TYPE_BADGE[parseTaskType(r.task_type)]}`}>
                      {r.task_type}
                    </span>
                    {r.task_type === "DDL" && r.ddl_kind && (
                      <span className="ml-1.5 text-xs text-slate-500">
                        {DDL_KIND_LABELS[parseDdlKind(r.ddl_kind)]}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3.5 text-slate-600 tabular-nums">
                    {r.difficulty ?? "—"}
                  </td>
                  <td className="px-4 py-3.5 text-slate-600">{r.topic ?? "—"}</td>
                  <td className="px-4 py-3.5 text-slate-600 tabular-nums">
                    {r.max_attempts ?? "—"}
                  </td>
                  <td className="px-4 py-3.5 text-slate-600 tabular-nums">{r.variants_count}</td>
                  <td className="px-5 py-3.5 text-slate-600 tabular-nums">{r.students_passed}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
