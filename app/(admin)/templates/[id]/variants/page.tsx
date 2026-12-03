"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { formatDate } from "@/lib/formatDate";

type Filter = "all" | "passed" | "failed";

type VariantRow = {
  id: string;
  student_id: string | null;
  template_id: string;
  variant: unknown;
  body: string | null;
  solution: string | null;
  is_passed: boolean;
  created_at: string | null;
  student_name: string | null;
  student_isu: string | number | null;
};

export default function TemplateVariantsPage() {
  const params = useParams();
  const router = useRouter();
  const id = String(params.id ?? "");
  const [filter, setFilter] = useState<Filter>("all");
  const [rows, setRows] = useState<VariantRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (id === "new") return;
    setLoading(true);
    setError(null);
    try {
      const q = filter === "all" ? "" : `?filter=${filter}`;
      const res = await fetch(`/api/templates/${id}/variants${q}`);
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
  }, [id, filter]);

  useEffect(() => {
    if (id === "new") {
      setLoading(false);
      router.replace("/templates/new");
      return;
    }
    void load();
  }, [id, load, router]);

  return (
    <div className="mx-auto max-w-7xl">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="admin-page-title">Варианты студентов</h1>
          <p className="admin-page-sub">Шаблон #{id}</p>
        </div>
        <Link href={`/templates/${id}`} className="admin-link shrink-0 text-sm">
          ← К заданию
        </Link>
      </div>

      <div className="mb-5 flex flex-wrap gap-2">
        {(
          [
            ["all", "Все"],
            ["passed", "Сдали"],
            ["failed", "Не сдали"],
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
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="admin-table-head">
            <tr>
              <th className="px-3 py-3">Студент</th>
              <th className="px-3 py-3">ИСУ</th>
              <th className="px-3 py-3">Тело</th>
              <th className="px-3 py-3">Вариант (JSON)</th>
              <th className="px-3 py-3">Решение</th>
              <th className="px-3 py-3">Статус</th>
              <th className="px-3 py-3">Создано</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-500">
                  Загрузка…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-5 py-12 text-center text-sm text-slate-500">
                  Нет записей
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="border-b border-slate-100/90 align-top last:border-0">
                  <td className="px-5 py-3.5 font-medium text-slate-900">
                    {r.student_name ?? "—"}
                  </td>
                  <td className="px-3 py-3.5 text-slate-600 tabular-nums">
                    {r.student_isu != null ? String(r.student_isu) : "—"}
                  </td>
                  <td className="max-w-xs px-3 py-3.5">
                    <pre className="whitespace-pre-wrap break-words font-mono text-xs text-slate-700">
                      {r.body ?? "—"}
                    </pre>
                  </td>
                  <td className="max-w-md px-3 py-3.5">
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-slate-200/90 bg-white p-2.5 font-mono text-xs text-slate-800 shadow-inner shadow-slate-900/5 ring-1 ring-slate-900/[0.03]">
                      {JSON.stringify(r.variant, null, 2)}
                    </pre>
                  </td>
                  <td className="max-w-xs px-3 py-3.5">
                    <pre className="whitespace-pre-wrap break-words font-mono text-xs text-slate-700">
                      {r.solution ?? "—"}
                    </pre>
                  </td>
                  <td className="px-3 py-3.5">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        r.is_passed
                          ? "bg-emerald-100 text-emerald-800 ring-1 ring-emerald-600/15"
                          : "bg-red-50 text-red-800 ring-1 ring-red-200/80"
                      }`}
                    >
                      {r.is_passed ? "Сдал" : "Не сдал"}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-5 py-3.5 text-xs text-slate-500">
                    {r.created_at
                      ? formatDate(r.created_at)
                      : "—"}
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
