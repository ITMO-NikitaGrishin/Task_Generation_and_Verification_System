/** Типы заданий — должны совпадать с CHECK (task_type IN (...)) в task_templates. */
export const TASK_TYPES = ["DML", "DDL", "VALUE"] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export function parseTaskType(v: unknown): TaskType {
  return TASK_TYPES.includes(v as TaskType) ? (v as TaskType) : "DML";
}

export const TASK_TYPE_LABELS: Record<TaskType, string> = {
  DML: "DML — запрос SELECT",
  DDL: "DDL — создание таблицы",
  VALUE: "VALUE — ответ значением",
};

export const TASK_TYPE_BADGE: Record<TaskType, string> = {
  DML: "bg-sky-100 text-sky-700",
  DDL: "bg-violet-100 text-violet-700",
  VALUE: "bg-amber-100 text-amber-700",
};

/** Подсказка к полю «Шаблон решения» в зависимости от типа. */
export const SOLUTION_HINTS: Record<TaskType, string> = {
  DML: "Эталонный SELECT-запрос. Результат запроса студента сравнивается с его результатом.",
  DDL: "Эталонный CREATE TABLE. Структура таблицы студента сравнивается с эталонной.",
  VALUE:
    "Студент вводит только ответ (например, 7), без SQL. Здесь укажите ОДНО из двух: сам ответ (7 или {color}) — " +
    "или запрос, который его вычислит (SELECT count(*) FROM students WHERE groupcode = '{grp}'), если ответ у каждого варианта свой. " +
    "Запрос студент не видит. Регистр и пробелы не важны, 7 = 7.0 = 7,0.",
};
