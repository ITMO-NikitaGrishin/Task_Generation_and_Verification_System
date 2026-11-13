"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  listToSourceValue,
  parseListText,
  sourceValueToListText,
} from "@/lib/placeholderList";

type Row = {
  id: string;
  placeholder_name: string;
  source_type: string;
  source_value: string;
  source_column: string | null;
  source_filter: string | null;
  unique_within_task: boolean;
};

function formatSaveError(j: {
  error?: string;
  detail?: string;
  code?: string;
}): string {
  return [j.error, j.detail, j.code].filter(Boolean).join(" · ");
}

export default function PlaceholderEditPage() {
  const params = useParams();
  const router = useRouter();
  const id = String(params.id ?? "");
  const isNew = id === "new";

  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!success) return;
    const t = setTimeout(() => setSuccess(null), 4000);
    return () => clearTimeout(t);
  }, [success]);

  const [placeholderName, setPlaceholderName] = useState("");
  const [sourceType, setSourceType] = useState("list");
  const [sourceValue, setSourceValue] = useState("");
  const [sourceColumn, setSourceColumn] = useState("id");
  const [sourceFilter, setSourceFilter] = useState("");
  const [uniqueWithinTask, setUniqueWithinTask] = useState(false);

  const load = useCallback(async () => {
    if (isNew) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/placeholders/${id}`);
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError((j as { error?: string }).error ?? "Не найдено");
        return;
      }
      const r = (await res.json()) as Row;
      setPlaceholderName(r.placeholder_name ?? "");
      setSourceType(r.source_type ?? "list");
      setSourceValue(
        r.source_type === "list"
          ? sourceValueToListText(r.source_value ?? "")
          : (r.source_value ?? ""),
      );
      setSourceColumn(r.source_column ?? "");
      setSourceFilter(r.source_filter ?? "");
      setUniqueWithinTask(Boolean(r.unique_within_task));
    } catch {
      setError("Ошибка сети");
    } finally {
      setLoading(false);
    }
  }, [id, isNew]);

  useEffect(() => {
    if (isNew) {
      setLoading(false);
      setError(null);
      setPlaceholderName("");
      setSourceType("list");
      setSourceValue("");
      setSourceColumn("id");
      setSourceFilter("");
      setUniqueWithinTask(false);
      return;
    }
    void load();
  }, [isNew, load]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    let storedValue = sourceValue;
    if (sourceType === "list") {
      const items = parseListText(sourceValue);
      if (items.length === 0) {
        setError("Список пуст — введите значения через запятую");
        return;
      }
      storedValue = listToSourceValue(items);
    }

    setSaving(true);
    const payload = {
      placeholder_name: placeholderName,
      source_type: sourceType,
      source_value: storedValue,
      source_column: sourceColumn,
      source_filter: sourceFilter.trim() === "" ? null : sourceFilter,
      unique_within_task: uniqueWithinTask,
    };
    try {
      if (isNew) {
        const res = await fetch("/api/placeholders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const j = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(
            formatSaveError(j as { error?: string; detail?: string; code?: string }) ||
              "Не удалось создать",
          );
          return;
        }
        const newId = (j as { id?: string }).id;
        if (newId) router.push(`/placeholders?created=${newId}`);
        else setError("Сервер не вернул id созданной записи");
        return;
      }

      const res = await fetch(`/api/placeholders/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(
          formatSaveError(j as { error?: string; detail?: string; code?: string }) ||
            "Ошибка сохранения",
        );
        return;
      }
      setSuccess("Сохранено");
    } catch {
      setError("Ошибка сети");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!confirm("Удалить плейсхолдер?")) return;
    const res = await fetch(`/api/placeholders/${id}`, { method: "DELETE" });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert((j as { error?: string }).error ?? "Не удалось удалить");
      return;
    }
    router.push("/placeholders");
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-2xl py-12 text-center text-sm text-slate-500">
        Загрузка…
      </div>
    );
  }

  if (!isNew && error && !placeholderName) {
    return (
      <div className="mx-auto max-w-2xl">
        <div className="admin-alert-error">{error}</div>
        <Link href="/placeholders" className="admin-link mt-5 inline-block text-sm">
          К списку
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl">
      <div className="mb-8">
        <h1 className="admin-page-title">
          {isNew ? "Новый плейсхолдер" : "Плейсхолдер"}
        </h1>
        <p className="admin-page-sub">
          {isNew
            ? "Заполните поля и нажмите «Создать» — запись в базе появится только после этого"
            : "Имя, тип источника и параметры подстановки"}
        </p>
      </div>

      {success && (
        <div className="admin-alert-success mb-5">{success}</div>
      )}
      {error && (
        <div className="admin-alert-error mb-5">{error}</div>
      )}

      <form onSubmit={handleSave} className="admin-form-shell">
        <label className="block">
          <span className="admin-label">Имя</span>
          <input
            className="admin-input"
            value={placeholderName}
            onChange={(e) => setPlaceholderName(e.target.value)}
            required
          />
        </label>

        <label className="block">
          <span className="admin-label">Тип источника</span>
          <select
            className="admin-input"
            value={sourceType}
            onChange={(e) => setSourceType(e.target.value)}
          >
            <option value="table">table</option>
            <option value="list">list</option>
            <option value="sql">sql</option>
          </select>
        </label>

        <label className="block">
          <span className="admin-label">
            {sourceType === "list" ? "Значения списка" : "Значение источника"}
          </span>
          <textarea
            className="admin-textarea min-h-[120px]"
            value={sourceValue}
            onChange={(e) => setSourceValue(e.target.value)}
            placeholder={
              sourceType === "list"
                ? "test_green, test_red, test_blue"
                : sourceType === "table"
                  ? "имя таблицы, например course"
                  : "SELECT ... — запрос, возвращающий одно значение"
            }
          />
          {sourceType === "list" && (
            <span className="mt-1.5 block text-xs text-slate-500">
              {(() => {
                const items = parseListText(sourceValue);
                return items.length === 0
                  ? "Через запятую или по одному значению на строку — кавычки не нужны"
                  : `${items.length} знач.: ${items.join(" · ")}`;
              })()}
            </span>
          )}
        </label>

        <label className="block">
          <span className="admin-label">Колонка</span>
          <input
            className="admin-input"
            value={sourceColumn}
            onChange={(e) => setSourceColumn(e.target.value)}
          />
        </label>

        <label className="block">
          <span className="admin-label">Фильтр</span>
          <input
            className="admin-input"
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
          />
        </label>

        <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/50 px-4 py-3">
          <input
            type="checkbox"
            checked={uniqueWithinTask}
            onChange={(e) => setUniqueWithinTask(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500/30"
          />
          <span className="text-sm font-medium text-slate-700">Уникален в рамках задания</span>
        </label>

        <div className="flex flex-wrap gap-3 border-t border-slate-100 pt-5">
          <button type="submit" disabled={saving} className="admin-btn-primary">
            {saving
              ? isNew
                ? "Создание…"
                : "Сохранение…"
              : isNew
                ? "Создать"
                : "Сохранить"}
          </button>
          {!isNew && (
            <button type="button" onClick={() => void handleDelete()} className="admin-btn-danger">
              Удалить
            </button>
          )}
          <Link href="/placeholders" className="admin-btn-ghost">
            {isNew ? "Назад" : "Назад к списку"}
          </Link>
        </div>
      </form>
    </div>
  );
}
