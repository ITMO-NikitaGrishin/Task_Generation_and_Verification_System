"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  CHECK_HINT,
  SETUP_HINT,
  DDL_KINDS,
  DDL_KIND_LABELS,
  parseDdlKind,
  type DdlKind,
  SOLUTION_HINTS,
  TASK_TYPES,
  TASK_TYPE_LABELS,
  parseTaskType,
  type TaskType,
} from "@/lib/taskTypes";

type Template = {
  id: string;
  title: string;
  body_template: string;
  solution_template: string;
  check_template: string | null;
  setup_template: string | null;
  task_type: string;
  ddl_kind: string | null;
  difficulty: number | null;
  topic: string | null;
  tags: string[] | null;
  max_attempts: number | null;
};

function parseTagsInput(s: string): string[] {
  return s
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

function formatSaveError(j: {
  error?: string;
  detail?: string;
  code?: string;
}): string {
  return [j.error, j.detail, j.code].filter(Boolean).join(" · ");
}

export default function TemplateEditPage() {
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

  const [title, setTitle] = useState("");
  const [bodyTemplate, setBodyTemplate] = useState("");
  const [solutionTemplate, setSolutionTemplate] = useState("");
  const [checkTemplate, setCheckTemplate] = useState("");
  const [setupTemplate, setSetupTemplate] = useState("");
  const [taskType, setTaskType] = useState<TaskType>("DML");
  const [ddlKind, setDdlKind] = useState<DdlKind>("tables");
  const [difficulty, setDifficulty] = useState(1);
  const [difficultyOptions, setDifficultyOptions] = useState<number[]>([]);
  const [topic, setTopic] = useState("");
  const [tagsInput, setTagsInput] = useState("");
  const [maxAttempts, setMaxAttempts] = useState(3);

  useEffect(() => {
    fetch("/api/templates/difficulties")
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data)) setDifficultyOptions(data as number[]);
      })
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    if (isNew) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/templates/${id}`);
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        setError((j as { error?: string }).error ?? "Не найдено");
        return;
      }
      const t = (await res.json()) as Template;
      setTitle(t.title ?? "");
      setBodyTemplate(t.body_template ?? "");
      setSolutionTemplate(t.solution_template ?? "");
      setCheckTemplate(t.check_template ?? "");
      setSetupTemplate(t.setup_template ?? "");
      setTaskType(parseTaskType(t.task_type));
      setDdlKind(parseDdlKind(t.ddl_kind));
      setDifficulty(Number(t.difficulty ?? 1));
      setTopic(t.topic ?? "");
      setTagsInput((t.tags ?? []).join(", "));
      setMaxAttempts(Number(t.max_attempts ?? 3));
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
      setTitle("");
      setBodyTemplate("");
      setSolutionTemplate("");
      setCheckTemplate("");
      setSetupTemplate("");
      setTaskType("DML");
      setDdlKind("tables");
      setDifficulty(1);
      setTopic("");
      setTagsInput("");
      setMaxAttempts(3);
      return;
    }
    void load();
  }, [isNew, load]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const payload = {
      title,
      body_template: bodyTemplate,
      solution_template: solutionTemplate,
      check_template: taskType === "DDL" ? checkTemplate : "",
      setup_template: taskType === "DDL" ? setupTemplate : "",
      task_type: taskType,
      ddl_kind: taskType === "DDL" ? ddlKind : null,
      difficulty,
      topic,
      tags: parseTagsInput(tagsInput),
      max_attempts: maxAttempts,
    };
    try {
      if (isNew) {
        const res = await fetch("/api/templates", {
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
        if (newId) router.push(`/templates?created=${newId}`);
        else setError("Сервер не вернул id созданной записи");
        return;
      }

      const res = await fetch(`/api/templates/${id}`, {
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
    if (!confirm("Удалить задание и все варианты студентов?")) return;
    const res = await fetch(`/api/templates/${id}`, { method: "DELETE" });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) {
      alert((j as { error?: string }).error ?? "Не удалось удалить");
      return;
    }
    router.push("/templates");
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl py-12 text-center text-sm text-slate-500">
        Загрузка…
      </div>
    );
  }

  if (!isNew && error && !title) {
    return (
      <div className="mx-auto max-w-4xl">
        <div className="admin-alert-error">{error}</div>
        <Link href="/templates" className="admin-link mt-5 inline-block text-sm">
          К списку
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="admin-page-title">
            {isNew ? "Новое задание" : "Редактирование задания"}
          </h1>
          <p className="admin-page-sub">
            {isNew
              ? "Заполните поля и нажмите «Создать» — запись появится в базе только после этого"
              : "Шаблоны условия и решения, метаданные"}
          </p>
        </div>
        {!isNew && (
          <Link href={`/templates/${id}/variants`} className="admin-link shrink-0 text-sm">
            Варианты студентов →
          </Link>
        )}
      </div>

      {success && (
        <div className="admin-alert-success mb-5">{success}</div>
      )}
      {error && (
        <div className="admin-alert-error mb-5">{error}</div>
      )}

      <form onSubmit={handleSave} className="admin-form-shell">
        <label className="block">
          <span className="admin-label">Название</span>
          <input
            className="admin-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
          />
        </label>

        <label className="block">
          <span className="admin-label">Шаблон условия</span>
          <textarea
            className="admin-textarea min-h-[200px]"
            value={bodyTemplate}
            onChange={(e) => setBodyTemplate(e.target.value)}
          />
        </label>

        {taskType === "DDL" && (
          <label className="block">
            <span className="admin-label">Начальный SQL</span>
            <textarea
              className="admin-textarea min-h-[120px]"
              value={setupTemplate}
              onChange={(e) => setSetupTemplate(e.target.value)}
              placeholder={"CREATE TABLE products (id int PRIMARY KEY, price numeric, qty int);\nINSERT INTO products VALUES (1, 100, 3), (2, 50, 10);"}
            />
            <span className="mt-1.5 block text-xs text-slate-500">{SETUP_HINT}</span>
          </label>
        )}

        <label className="block">
          <span className="admin-label">
            {taskType === "VALUE" ? "Правильный ответ" : "Шаблон решения"}
          </span>
          <textarea
            className={`admin-textarea ${taskType === "VALUE" ? "min-h-[80px]" : "min-h-[160px]"}`}
            value={solutionTemplate}
            onChange={(e) => setSolutionTemplate(e.target.value)}
            placeholder={
              taskType === "VALUE"
                ? "35   или   {color}   или   SELECT count(*) FROM students WHERE groupcode = '{grp}'"
                : undefined
            }
          />
          <span className="mt-1.5 block text-xs text-slate-500">{SOLUTION_HINTS[taskType]}</span>
        </label>

        {taskType === "DDL" && (
          <label className="block">
            <span className="admin-label">Проверочный запрос</span>
            <textarea
              className="admin-textarea min-h-[100px]"
              value={checkTemplate}
              onChange={(e) => setCheckTemplate(e.target.value)}
              placeholder="SELECT x, calc_discount(x) FROM (VALUES (100), (0), (-5)) t(x)"
            />
            <span className="mt-1.5 block text-xs text-slate-500">{CHECK_HINT}</span>
          </label>
        )}

        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block">
            <span className="admin-label">Тип задания</span>
            <select
              className="admin-input"
              value={taskType}
              onChange={(e) => setTaskType(parseTaskType(e.target.value))}
            >
              {TASK_TYPES.map((t) => (
                <option key={t} value={t}>
                  {TASK_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
            {taskType === "DDL" && (
              <select
                className="admin-input mt-2"
                aria-label="Подтип DDL-задания"
                value={ddlKind}
                onChange={(e) => setDdlKind(parseDdlKind(e.target.value))}
              >
                {DDL_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {DDL_KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            )}
          </label>

          <label className="block">
            <span className="admin-label">Сложность</span>
            <select
              className="admin-input"
              value={difficulty}
              onChange={(e) => setDifficulty(Number(e.target.value))}
            >
              {(difficultyOptions.includes(difficulty)
                ? difficultyOptions
                : [...difficultyOptions, difficulty].sort((a, b) => a - b)
              ).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>

          <label className="block">
            <span className="admin-label">Макс. попыток</span>
            <input
              type="number"
              min={1}
              className="admin-input"
              value={maxAttempts}
              onChange={(e) => setMaxAttempts(Number(e.target.value))}
            />
          </label>
        </div>

        <label className="block">
          <span className="admin-label">Тема</span>
          <input
            className="admin-input"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          />
        </label>

        <label className="block">
          <span className="admin-label">Теги (через запятую)</span>
          <input
            className="admin-input"
            value={tagsInput}
            onChange={(e) => setTagsInput(e.target.value)}
            placeholder="join, select, aggregation"
          />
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
          <Link href="/templates" className="admin-btn-ghost">
            {isNew ? "Назад" : "Назад к списку"}
          </Link>
        </div>
      </form>
    </div>
  );
}
