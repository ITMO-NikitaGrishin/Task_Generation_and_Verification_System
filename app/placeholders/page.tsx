"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useCreatedFlash } from "@/lib/useCreatedFlash";
import { sourceValueToListText } from "@/lib/placeholderList";

type Row = {
  id: string;
  placeholder_name: string;
  source_type: string;
  source_value: string | null;
  unique_within_task: boolean;
};

type SortKey =
  | "placeholder_name"
  | "source_type"
  | "source_value"
  | "unique_within_task";

type SortDir = "asc" | "desc";

function sortPlaceholders(rows: Row[], key: SortKey, dir: SortDir): Row[] {
  const mul = dir === "asc" ? 1 : -1;
  return [...rows].sort((a, b) => {
    let cmp = 0;
    switch (key) {
      case "placeholder_name":
        cmp = (a.placeholder_name ?? "").localeCompare(
          b.placeholder_name ?? "",
          "ru",
          { sensitivity: "base" },
        );
        break;
      case "source_type":
        cmp = (a.source_type ?? "").localeCompare(b.source_type ?? "", "ru", {
          sensitivity: "base",
        });
        break;
      case "source_value":
        cmp = (a.source_value ?? "").localeCompare(b.source_value ?? "", "ru", {
          sensitivity: "base",
        });
        break;
      case "unique_within_task": {
        const na = a.unique_within_task ? 1 : 0;
        const nb = b.unique_within_task ? 1 : 0;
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

export default function PlaceholdersPage() {
  const router = useRouter();
  const created = useCreatedFlash((id) => `Плейсхолдер #${id} создан`);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");

  const [searchName, setSearchName] = useState("");
  const [filterSourceType, setFilterSourceType] = useState("");

  const sourceTypeOptions = useMemo(
    () => Array.from(new Set(rows.map((r) => r.source_type).filter(Boolean))).sort(),
    [rows],
  );

  const filteredRows = useMemo(
    () =>
      rows.filter((r) => {
        if (searchName && !r.placeholder_name.toLowerCase().includes(searchName.toLowerCase()))
          return false;
        if (filterSourceType && r.source_type !== filterSourceType) return false;
        return true;
      }),
    [rows, searchName, filterSourceType],
  );

  const sortedRows = useMemo(() => {
    if (sortKey === null) return filteredRows;
    return sortPlaceholders(filteredRows, sortKey, sortDir);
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
      const res = await fetch("/api/placeholders");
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
          <h1 className="admin-page-title">Плейсхолдеры</h1>
          <p className="admin-page-sub">Источники данных для подстановки в шаблоны заданий</p>
        </div>
        <button
          type="button"
          onClick={() => router.push("/placeholders/new")}
          className="admin-btn-primary shrink-0"
        >
          + Создать
        </button>
      </div>

      {created && (
        <div className="admin-alert-success mb-5">{created}</div>
      )}

      {error && (
        <div className="admin-alert-error mb-5">{error}</div>
      )}

      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <input
          className="admin-input"
          placeholder="Поиск по названию…"
          value={searchName}
          onChange={(e) => setSearchName(e.target.value)}
        />
        <select
          className="admin-input"
          value={filterSourceType}
          onChange={(e) => setFilterSourceType(e.target.value)}
        >
          <option value="">Все типы источника</option>
          {sourceTypeOptions.map((t) => (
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
                  ["placeholder_name", "Имя"],
                  ["source_type", "Тип источника"],
                  ["source_value", "Значение источника"],
                  ["unique_within_task", "Уник. в задании"],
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
                <td colSpan={4} className="px-5 py-12 text-center text-sm text-slate-500">
                  Загрузка…
                </td>
              </tr>
            ) : sortedRows.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-5 py-12 text-center text-sm text-slate-500">
                  {rows.length === 0 ? "Пусто" : "Ничего не найдено"}
                </td>
              </tr>
            ) : (
              sortedRows.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => router.push(`/placeholders/${r.id}`)}
                  className="cursor-pointer border-b border-slate-100/90 transition last:border-0 hover:bg-gradient-to-r hover:from-emerald-50/50 hover:to-transparent"
                >
                  <td className="px-5 py-3.5 font-medium text-slate-900">{r.placeholder_name}</td>
                  <td className="px-4 py-3.5 text-slate-600">{r.source_type}</td>
                  <td className="max-w-md truncate px-4 py-3.5 font-mono text-xs text-slate-500">
                    {r.source_type === "list"
                      ? sourceValueToListText(r.source_value ?? "")
                      : (r.source_value ?? "")}
                  </td>
                  <td className="px-5 py-3.5 text-slate-600">
                    {r.unique_within_task ? "Да" : "Нет"}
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
