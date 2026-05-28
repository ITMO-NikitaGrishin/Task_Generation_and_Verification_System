/** Пустая строка или только пробелы → `null` для записи в PostgreSQL. */
export function nullIfEmpty(
  value: string | undefined | null,
): string | null {
  if (value === undefined || value === null) return null;
  const t = String(value).trim();
  return t.length === 0 ? null : t;
}

/** Пустой массив тегов (после trim) → `NULL` для колонки `text[]`. */
export function nullIfEmptyTags(tags: unknown): string[] | null {
  if (!Array.isArray(tags)) return null;
  const cleaned = tags.map((t) => String(t).trim()).filter(Boolean);
  return cleaned.length === 0 ? null : cleaned;
}
