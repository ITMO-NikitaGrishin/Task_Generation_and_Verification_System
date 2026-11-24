"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { formatDate } from "@/lib/formatDate";

type VariantDetail = {
  id: string;
  student_id: string | null;
  template_id: string;
  body: string | null;
  solution: string | null;
  check_sql: string | null;
  setup_sql: string | null;
  variant: unknown;
  is_passed: boolean;
  created_at: string | null;
  student_name: string | null;
  student_isu: string | number | null;
  template_title: string | null;
};

export default function AnswerVariantDetailPage() {
  const params = useParams();
  const variantId = String(params.variantId ?? "");

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [variant, setVariant] = useState<VariantDetail | null>(null);
  const [attempts, setAttempts] = useState<Record<string, unknown>[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/answers/${variantId}/attempts`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError((j as { error?: string }).error ?? "Ошибка загрузки");
        setVariant(null);
        setAttempts([]);
        return;
      }
      const data = j as { variant: VariantDetail; attempts: Record<string, unknown>[] };
      setVariant(data.variant);
      setAttempts(data.attempts ?? []);
    } catch {
      setError("Сеть недоступна");
      setVariant(null);
      setAttempts([]);
    } finally {
      setLoading(false);
    }
  }, [variantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const attemptKeys = useMemo(() => {
    const s = new Set<string>();
    for (const a of attempts) {
      for (const k of Object.keys(a)) s.add(k);
    }
    return Array.from(s).sort((a, b) => {
      const order = (k: string) => {
        if (k === "id") return 0;
        if (k === "created_at") return 1;
        if (k === "variant_id") return 2;
        return 10;
      };
      return order(a) - order(b) || a.localeCompare(b);
    });
  }, [attempts]);

  if (loading) {
    return (
      <div className="mx-auto max-w-5xl py-12 text-center text-sm text-slate-500">
        Загрузка…
      </div>
    );
  }

  if (error && !variant) {
    return (
      <div className="mx-auto max-w-5xl">
        <div className="admin-alert-error">{error}</div>
        <Link href="/answers" className="admin-link mt-5 inline-block text-sm">
          К списку ответов
        </Link>
      </div>
    );
  }

  if (!variant) return null;

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="admin-page-title">Вариант #{variant.id}</h1>
          <p className="admin-page-sub">
            {variant.template_title ?? "Задание"} ·{" "}
            {variant.student_name ?? "Студент"}{" "}
            {variant.student_isu != null ? `(ИСУ ${variant.student_isu})` : ""}
          </p>
        </div>
        <Link href="/answers" className="admin-link shrink-0 text-sm">
          ← Все ответы
        </Link>
      </div>

      <div className="admin-form-shell mb-8 space-y-5">
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-slate-600">Выполнено:</span>
          <span
            className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
              variant.is_passed
                ? "bg-emerald-100 text-emerald-800 ring-1 ring-emerald-600/15"
                : "bg-amber-50 text-amber-900 ring-1 ring-amber-200/80"
            }`}
          >
            {variant.is_passed ? "Да" : "Нет"}
          </span>
          <span className="text-sm text-slate-500">
            Попыток:{" "}
            <strong className="text-slate-900">
              {attempts.filter((a) => a.attempt_num != null).length}
            </strong>
            {" · "}записей в истории (вместе с ошибками):{" "}
            <strong className="text-slate-900">{attempts.length}</strong>
          </span>
        </div>
        <div>
          <h2 className="admin-label mb-2 normal-case tracking-normal text-slate-500">
            Условие
          </h2>
          <pre className="whitespace-pre-wrap rounded-xl border border-slate-200/90 bg-slate-50/80 p-4 font-mono text-xs text-slate-800 shadow-inner">
            {variant.body ?? "—"}
          </pre>
        </div>
        <div>
          <h2 className="admin-label mb-2 normal-case tracking-normal text-slate-500">
            Эталон (из варианта)
          </h2>
          <pre className="whitespace-pre-wrap rounded-xl border border-slate-200/90 bg-slate-50/80 p-4 font-mono text-xs text-slate-800 shadow-inner">
            {variant.solution ?? "—"}
          </pre>
        </div>
        {variant.setup_sql && (
          <div>
            <h2 className="admin-label mb-2 normal-case tracking-normal text-slate-500">
              Начальный SQL (из варианта)
            </h2>
            <pre className="whitespace-pre-wrap rounded-xl border border-slate-200/90 bg-slate-50/80 p-4 font-mono text-xs text-slate-800 shadow-inner">
              {variant.setup_sql}
            </pre>
          </div>
        )}
        {variant.check_sql && (
          <div>
            <h2 className="admin-label mb-2 normal-case tracking-normal text-slate-500">
              Проверочный запрос (из варианта)
            </h2>
            <pre className="whitespace-pre-wrap rounded-xl border border-slate-200/90 bg-slate-50/80 p-4 font-mono text-xs text-slate-800 shadow-inner">
              {variant.check_sql}
            </pre>
          </div>
        )}
        <div>
          <h2 className="admin-label mb-2 normal-case tracking-normal text-slate-500">
            Вариант (JSON)
          </h2>
          <pre className="max-h-56 overflow-auto whitespace-pre-wrap rounded-xl border border-slate-200/90 bg-white p-4 font-mono text-xs text-slate-800 shadow-inner shadow-slate-900/5 ring-1 ring-slate-900/[0.03]">
            {JSON.stringify(variant.variant, null, 2)}
          </pre>
        </div>
      </div>

      <h2 className="mb-4 text-lg font-semibold tracking-tight text-slate-900">
        История попыток{" "}
        <span className="font-normal text-slate-500">
          (таблица student_task_attempts)
        </span>
      </h2>

      {attempts.length === 0 ? (
        <p className="rounded-2xl border border-slate-200/90 bg-white/95 px-5 py-6 text-sm text-slate-600 shadow-sm ring-1 ring-slate-900/[0.03]">
          Попыток по паре (студент, шаблон задания) пока нет — записи в{" "}
          <code className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs">
            student_task_attempts
          </code>{" "}
          с тем же{" "}
          <code className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs">
            student_id
          </code>{" "}
          и{" "}
          <code className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs">
            template_id
          </code>
          , что у этого варианта.
        </p>
      ) : (
        <div className="admin-card overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="admin-table-head">
              <tr>
                {attemptKeys.map((k) => (
                  <th key={k} className="px-4 py-3 first:pl-5 last:pr-5">
                    {k}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {attempts.map((row, idx) => (
                <tr
                  key={String(row.id ?? idx)}
                  className="border-b border-slate-100/90 align-top last:border-0"
                >
                  {attemptKeys.map((k) => (
                    <td key={k} className="max-w-xs px-4 py-3 first:pl-5 last:pr-5">
                      <Cell value={row[k]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Cell({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return <span className="text-slate-400">—</span>;
  }
  if (typeof value === "object") {
    return (
      <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-xl border border-slate-200/90 bg-white p-2 font-mono text-[11px] text-slate-800 shadow-inner">
        {JSON.stringify(value, null, 2)}
      </pre>
    );
  }
  if (typeof value === "boolean") {
    return <span>{value ? "true" : "false"}</span>;
  }
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(s)) {
    return <span className="break-words text-slate-700">{formatDate(s)}</span>;
  }
  if (s.length > 200) {
    return (
      <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-slate-800">
        {s}
      </pre>
    );
  }
  return <span className="break-words text-slate-700">{s}</span>;
}
