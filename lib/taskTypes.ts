/** Типы заданий — должны совпадать с CHECK (task_type IN (...)) в task_templates. */
export const TASK_TYPES = ["DML", "DDL", "VALUE"] as const;
export type TaskType = (typeof TASK_TYPES)[number];

export function parseTaskType(v: unknown): TaskType {
  return TASK_TYPES.includes(v as TaskType) ? (v as TaskType) : "DML";
}

export const TASK_TYPE_LABELS: Record<TaskType, string> = {
  DML: "DML — запрос SELECT",
  DDL: "DDL — создание таблиц, представлений, функций",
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
  DDL:
    "Эталонный DDL: CREATE TABLE / VIEW / FUNCTION и т.д. (можно несколько команд). " +
    "Сравниваются структура таблиц, представления (столбцы и результат) и сигнатуры функций.",
  VALUE:
    "Студент вводит только ответ (например, 7), без SQL. Здесь укажите ОДНО из двух: сам ответ (7 или {color}) — " +
    "или запрос, который его вычислит (SELECT count(*) FROM students WHERE groupcode = '{grp}'), если ответ у каждого варианта свой. " +
    "Запрос студент не видит. Регистр и пробелы не важны, 7 = 7.0 = 7,0.",
};

/** Подсказка к полю «Проверочный запрос» (только DDL). */
export const CHECK_HINT =
  "Необязательно. Один SELECT, который выполняется после решения студента и после эталона; " +
  "результаты сравниваются (порядок строк не важен). Нужен для функций: " +
  "SELECT x, calc_discount(x) FROM (VALUES (100), (0), (-5)) t(x). Плейсхолдеры {name} подставляются. " +
  "Если функция студента падает на этих данных — неверное решение.";

/** Подтипы DDL-заданий — должны совпадать с CHECK (ddl_kind IN (...)) в task_template_meta.
 *  Только классификация: на проверку не влияют. */
export const DDL_KINDS = ["tables", "alter", "views", "functions"] as const;
export type DdlKind = (typeof DDL_KINDS)[number];

export function parseDdlKind(v: unknown): DdlKind {
  return DDL_KINDS.includes(v as DdlKind) ? (v as DdlKind) : "tables";
}

export const DDL_KIND_LABELS: Record<DdlKind, string> = {
  tables: "Создание таблиц и индексов",
  alter: "Изменение таблиц",
  views: "Представления",
  functions: "Функции",
};

/** Подсказка к полю «Начальный SQL» (только DDL). */
export const SETUP_HINT =
  "Необязательно. Исходные таблицы и данные, которые уже «есть» у студента: CREATE TABLE + INSERT. " +
  "Выполняется до решения студента и до эталона, студент его не присылает. Нужен для заданий на изменение " +
  "таблиц (ALTER TABLE, INSERT, UPDATE). Если поле заполнено, сравниваются ещё и данные всех таблиц " +
  "(порядок строк и столбцов не важен). Плейсхолдеры {name} подставляются.";
