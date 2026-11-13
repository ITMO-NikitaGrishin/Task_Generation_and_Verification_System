/**
 * Плейсхолдер с source_type = 'list' хранит в БД JSON-массив строк
 * (generate_task читает его через jsonb_array_elements_text).
 * В форме админки список вводится обычным текстом: «a, b, c» или по одному
 * значению на строку. Эти функции переводят текст в JSON и обратно.
 */

/** Текст из формы → элементы списка. Есть переносы строк — делим по ним, иначе по запятым. */
export function parseListText(text: string): string[] {
  const trimmed = text.trim();
  if (trimmed === "") return [];

  // Если вставили готовый JSON-массив — принимаем его как есть.
  if (trimmed.startsWith("[")) {
    try {
      const arr: unknown = JSON.parse(trimmed);
      if (Array.isArray(arr)) return arr.map((v) => String(v).trim()).filter(Boolean);
    } catch {
      // не JSON — разбираем как обычный текст
    }
  }

  const separator = /\r?\n/.test(trimmed) ? /\r?\n/ : ",";
  return trimmed
    .split(separator)
    .map((s) => s.trim().replace(/^["']|["']$/g, "").trim())
    .filter(Boolean);
}

/** Элементы списка → значение для source_value в БД. */
export function listToSourceValue(items: string[]): string {
  return JSON.stringify(items);
}

/** source_value из БД → текст для формы. Если не JSON-массив — возвращает как есть. */
export function sourceValueToListText(value: string): string {
  try {
    const arr: unknown = JSON.parse(value);
    if (!Array.isArray(arr)) return value;
    const items = arr.map(String);
    // Если в каком-то значении есть запятая, через запятую уже не разобрать — по строкам.
    return items.some((s) => s.includes(",")) ? items.join("\n") : items.join(", ");
  } catch {
    return value;
  }
}
