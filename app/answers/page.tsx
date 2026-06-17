"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatDate } from "@/lib/formatDate";

type Filter = "all" | "passed" | "failed";

type Row = {
  id: string;
  student_id: string | null;
  template_id: string;
  body: string | null;
  is_passed: boolean;
  created_at: string | null;
  variant: unknown;
  student_name: string | null;
  student_isu: string | number | null;
  template_title: string | null;
  attempts_total: number;
};

export default function AnswersPage() {
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchName, setSearchName] = useState("");
  const [searchIsu, setSearchIsu] = useState("");

  const displayRows = useMemo(
    () =>
      rows.filter((r) => {
        if (searchName && !(r.student_name ?? "").toLowerCase().includes(searchName.toLowerCase()))
          return false;
        if (searchIsu && !String(r.student_isu ?? "").includes(searchIsu.trim()))
          return false;
        return true;
      }),
    [rows, searchName, searchIsu],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = filter === "all" ? "" : `?filter=${filter}`;
      const res = await fetch(`/api/answers${q}`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError((j as { error?: string }).error ?? "Ошибка загрузки");
        return;
      }
      setRows(j as Row[]);
    } catch {
      setError("Сеть недоступна");
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="admin-page-title">Ответы на задания</h1>
          <p className="admin-page-sub">
            Все сгенерированные варианты и статус выполнения
          </p>
        </div>
        <Link href="/templates" className="admin-link shrink-0 text-sm">
          ← К шаблонам
        </Link>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <input
          className="admin-input"
          placeholder="Поиск по имени студента…"
          value={searchName}
          onChange={(e) => setSearchName(e.target.value)}
        />
        <input
          className="admin-input"
          placeholder="Поиск по номеру ИСУ…"
          value={searchIsu}
          onChange={(e) => setSearchIsu(e.target.value)}
        />
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        {(
          [
            ["all", "Все"],
            ["passed", "Выполнили"],
            ["failed", "Ещё нет"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={filter === key ? "admin-filter-pill-active" : "admin-filter-pill"}
          >
            {label}
          </button>
        ))}
      </div>

      {error && (
        <div className="admin-alert-error mb-5">{error}</div>
      )}

      <div className="admin-card overflow-x-auto">
        <table className="w-full min-w-[880px] text-left text-sm">
          <thead className="admin-table-head">
            <tr>
              <th className="px-3 py-3">Студент</th>
              <th className="px-3 py-3">ИСУ</th>
              <th className="px-3 py-3">Задание</th>
              <th className="px-3 py-3">Условие</th>
              <th className="px-3 py-3">Выполнено</th>
              <th className="px-3 py-3">Попыток всего</th>
              <th className="px-3 py-3">Создано</th>
              <th className="px-3 py-3"> </th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={8} className="px-5 py-12 text-center text-sm text-slate-500">
                  Загрузка…
                </td>
              </tr>
            ) : displayRows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-5 py-12 text-center text-sm text-slate-500">
                  {rows.length === 0 ? "Нет записей" : "Ничего не найдено"}
                </td>
              </tr>
            ) : (
              displayRows.map((r) => (
                <tr
                  key={r.id}
                  className="cursor-pointer border-b border-slate-100/90 align-top transition last:border-0 hover:bg-gradient-to-r hover:from-emerald-50/40 hover:to-transparent"
                  onClick={() => router.push(`/answers/${r.id}`)}
                >
                  <td className="px-5 py-3.5 font-medium text-slate-900">
                    {r.student_name ?? "—"}
                  </td>
                  <td className="px-3 py-3.5 text-slate-600 tabular-nums">
                    {r.student_isu != null ? String(r.student_isu) : "—"}
                  </td>
                  <td className="max-w-[180px] px-3 py-3.5 text-slate-800">
                    <span className="line-clamp-2" title={r.template_title ?? ""}>
                      {r.template_title ?? "—"}
                    </span>
                  </td>
                  <td className="max-w-xs px-3 py-3.5">
                    <pre className="line-clamp-3 whitespace-pre-wrap break-words font-mono text-xs text-slate-600">
                      {r.body ?? "—"}
                    </pre>
                  </td>
                  <td className="px-3 py-3.5">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        r.is_passed
                          ? "bg-emerald-100 text-emerald-800 ring-1 ring-emerald-600/15"
                          : "bg-amber-50 text-amber-900 ring-1 ring-amber-200/80"
                      }`}
                    >
                      {r.is_passed ? "Да" : "Нет"}
                    </span>
                  </td>
                  <td className="px-3 py-3.5 tabular-nums text-slate-600">
                    {r.attempts_total ?? 0}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3.5 text-xs text-slate-500">
                    {formatDate(r.created_at)}
                  </td>
                  <td className="px-5 py-3.5">
                    <Link
                      href={`/answers/${r.id}`}
                      onClick={(e) => e.stopPropagation()}
                      className="admin-link text-sm"
                    >
                      История
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
