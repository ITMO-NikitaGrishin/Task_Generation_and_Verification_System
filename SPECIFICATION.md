# Спецификация: админка курса по базам данных (NIR)

## 1. Назначение

Веб-приложение для преподавателя/администратора курса по БД: управление шаблонами заданий и плейсхолдерами, просмотр сгенерированных вариантов для студентов, попыток сдачи и истории SQL-ответов из PostgreSQL.

Проект располагается в **корне репозитория** `NIR` (ранее папка `course-db-admin` перенесена наверх). Файл `connect.ipynb` удалён как устаревший.

Краткий README для запуска: **[README.md](./README.md)**.

---

## 2. Технологический стек

| Компонент | Версия / выбор |
|-----------|----------------|
| Next.js | 14 (App Router) |
| React | 18 |
| TypeScript | 5 |
| Стили | Tailwind CSS 3 |
| Драйвер БД | `pg` (node-postgres), пул в `lib/db.ts` |
| ORM | не используется, только параметризованный SQL |

Дополнительные UI-библиотеки не подключались.

---

## 3. Структура проекта

```
NIR/
├── app/
│   ├── layout.tsx              # корневой layout + <AppSidebar /> + main.admin-main
│   ├── page.tsx                # редирект на /templates
│   ├── globals.css             # Tailwind + утилиты admin-* (карточки, кнопки, формы)
│   ├── templates/              # задания (шаблоны), в т.ч. маршрут …/new
│   ├── placeholders/           # плейсхолдеры, в т.ч. …/new
│   ├── answers/                # ответы / варианты по всем заданиям
│   └── api/                    # Route Handlers
├── components/
│   └── AppSidebar.tsx          # клиентский сайдбар, активный пункт по pathname
├── lib/
│   ├── db.ts                   # Pool PostgreSQL + SSL для удалённых хостов
│   └── emptyToNull.ts          # пустые строки → NULL для API
├── public/
├── package.json
├── next.config.mjs
├── tailwind.config.ts
├── tsconfig.json
├── .env.local                  # не в git: DATABASE_URL
├── README.md
└── SPECIFICATION.md            # этот файл
```

---

## 4. Переменные окружения

| Переменная | Описание |
|------------|----------|
| `DATABASE_URL` | Строка подключения PostgreSQL, например `postgresql://user:pass@host:5432/dbname` |

Файл **`.env.local`** в корне проекта (образец — `.env.example`). Next.js подхватывает его при `dev` / `build`.

---

## 5. Подключение к базе (`lib/db.ts`)

- Создаётся один **`Pool`** из `pg` с `connectionString: process.env.DATABASE_URL`.
- Singleton через `globalThis` в режиме разработки, чтобы при HMR не плодить пулы.
- Для хостов **не** `localhost` / `127.0.0.1` / `::1` включается **`ssl: { rejectUnauthorized: false }`** — типично для учебных серверов с требованием TLS (иначе ошибка вида «SSL required»).

При отсутствии `DATABASE_URL` при первом обращении к пулу будет ошибка.

---

## 6. Модель данных (используемые таблицы)

Ожидаются таблицы (имена и смысл по коду приложения):

| Таблица | Назначение |
|---------|------------|
| `task_templates` | Шаблон задания: `title`, `body_template`, `solution_template`, `check_template` (DDL: проверочный запрос), `setup_template` (DDL: начальный SQL — исходные таблицы и данные) |
| `task_template_meta` | Мета: `template_id`, `difficulty` (1–5), `topic`, `tags` (`text[]`), `max_attempts`, `ddl_kind` — подтип DDL-задания: `tables` (создание таблиц и индексов) / `alter` (изменение таблиц) / `views` / `functions` (только классификация, на проверку не влияет; `NULL` для DML и VALUE) |
| `task_placeholders` | Плейсхолдеры: имя, тип источника (`table` / `list` / `sql`), `source_value`, `source_column`, `source_filter`, `unique_within_task` |
| `student_task_variants` | Конкретный вариант для студента: `student_id`, `template_id`, `variant` (JSONB), `body`, `solution`, `is_passed`, `created_at` |
| `users` | Студенты: `isu`, `name` |
| `student_task_attempts` | Попытки сдачи по паре **(student_id, template_id)** — см. раздел 10 |

Связь попыток с вариантом в UI: по **тому же** `student_id` и `template_id`, что у строки `student_task_variants` (не по отдельному `variant_id` в таблице попыток).

---

## 7. Навигация и страницы (UI)

Общий **`app/layout.tsx`**: компонент **`components/AppSidebar.tsx`** (клиентский) — боковая панель со ссылками и подсветкой активного раздела:

- **Задания** → `/templates`
- **Плейсхолдеры** → `/placeholders`
- **Ответы на задания** → `/answers`

Контент в `<main class="admin-main">`; стили секций — классы **`admin-*`** в `app/globals.css`.

Корень **`/`** → `redirect("/templates")`.

### 7.1. Задания (`/templates`)

- Таблица: название, сложность, тема, макс. попыток, число вариантов, число **уникальных студентов** со сданным вариантом (`is_passed`).
- Сортировка по столбцам: цикл **без сортировки → по возрастанию → по убыванию → сброс** (клики по заголовку).
- Кнопка **«Создать задание»** **не** создаёт строку в БД: открывается форма **`/templates/new`**. Запись появляется только после нажатия **«Создать»** на этой странице (тогда уходит `POST /api/templates` и выполняется переход на `/templates/[id]`).

### 7.2. Карточка шаблона (`/templates/[id]`, `[id]` ≠ `new`)

- Поля: title, body_template, solution_template, setup_template и check_template (только для DDL — «Начальный SQL» и «Проверочный запрос»), difficulty, topic, теги (строка через запятую → массив на клиенте), max_attempts, подтип DDL (выпадающий список под типом задания, только для DDL).
- В списке шаблонов подтип показывается рядом с типом; фильтр по типу включает пункты «DDL — все» и «DDL — <подтип>».
- **Сохранить** → `PUT`; **Удалить** (с подтверждением) → `DELETE`.
- Ссылка на варианты студентов по этому шаблону.

### 7.3. Новое задание (`/templates/new`)

- Тот же UI, что у карточки редактирования, но заголовок «Новое задание»; **нет** ссылки на варианты и **нет** кнопки «Удалить».
- Кнопки: **«Создать»** (POST) и **«Назад»** (к списку без записи в БД).
- Запрос **`GET /api/templates/new`** не выполняется: в коде `id === "new"` — режим создания без загрузки существующей записи.

### 7.4. Варианты по шаблону (`/templates/[id]/variants`)

- Фильтр: все / сдали / не сдали.
- Таблица: студент, ИСУ, body, JSON варианта (светлое оформление), solution, статус, дата.
- Обращение к **`/templates/new/variants`** перенаправляет на **`/templates/new`** (вариантов у ещё не созданного шаблона нет).

### 7.5. Плейсхолдеры (`/placeholders`, `/placeholders/[id]`)

- Список с сортировкой (тот же трёхшаговый цикл).
- Кнопка **«Создать»** на списке открывает **`/placeholders/new`** без записи в БД; строка создаётся только по кнопке **«Создать»** на форме (**`POST /api/placeholders`**) с последующим переходом на `/placeholders/[id]`.
- Редактирование существующей записи: **`/placeholders/[id]`** — сохранение (`PUT`), удаление (`DELETE`).
- На **`/placeholders/new`**: только **«Создать»** и **«Назад»**, без «Удалить»; **`GET /api/placeholders/new`** не вызывается (режим `id === "new"`).

### 7.6. Ответы на задания (`/answers`, `/answers/[variantId]`)

- **`/answers`**: все строки `student_task_variants` с именем студента, ИСУ, названием шаблона, условием (`body`), флагом **выполнено** (`is_passed`), числом попыток **`attempts_total`** (см. API; записи с `status = 'error'` попытками не считаются), датой создания, ссылкой «История».
- Фильтр: все / выполнили / ещё нет.
- **`/answers/[variantId]`**: сводка по варианту + таблица попыток из `student_task_attempts` для той же пары `(student_id, template_id)`, порядок по `id` (хронологически); у записей с ошибкой `attempt_num` пустой.

---

## 8. HTTP API (`app/api/`)

Все запросы к БД — **только с плейсхолдерами** `$1`, `$2`, …

### 8.1. Шаблоны

| Метод | Путь | Действие |
|-------|------|----------|
| GET | `/api/templates` | Список шаблонов с метой и агрегатами по вариантам |
| POST | `/api/templates` | Создание шаблона + строки в `task_template_meta` |
| GET | `/api/templates/[id]` | Один шаблон с метой |
| PUT | `/api/templates/[id]` | Обновление; при отсутствии меты — INSERT |
| DELETE | `/api/templates/[id]` | Удаление вариантов студентов, меты, шаблона |
| GET | `/api/templates/[id]/variants?filter=all\|passed\|failed` | Варианты по шаблону |

**Пустые текстовые поля** в POST/PUT шаблонов и плейсхолдеров через `lib/emptyToNull.ts` в большинстве случаев сохраняются как **SQL NULL** (после `trim()`).

Исключение под **NOT NULL** в `task_templates`: поля **`body_template`** и **`solution_template`**, если после нормализации получился `NULL`, в INSERT/UPDATE подставляются как **пустая строка `''`**; для **`tags`** в мета-таблице при пустом списке подставляется **`[]`**.

При ошибках БД ответ **500** может содержать поля **`detail`** и **`code`** (PostgreSQL) — на клиенте их можно показать вместе с `error`.

### 8.2. Плейсхолдеры

| Метод | Путь | Действие |
|-------|------|----------|
| GET | `/api/placeholders` | Список |
| POST | `/api/placeholders` | Создание |
| GET/PUT/DELETE | `/api/placeholders/[id]` | Чтение / обновление / удаление |

### 8.3. Ответы (агрегированный обзор)

| Метод | Путь | Действие |
|-------|------|----------|
| GET | `/api/answers?filter=all\|passed\|failed` | Все варианты с `attempts_total` = COUNT(`attempt_num`) по `(student_id, template_id)` — без записей-ошибок |
| GET | `/api/answers/[variantId]/attempts` | `{ variant, attempts[] }` — попытки по `student_id` + `template_id` из найденного варианта |

---

## 9. Таблица `student_task_attempts` (фактическая схема под код)

Приложение ориентируется на такую структуру:

```sql
CREATE TABLE student_task_attempts (
    id          BIGSERIAL PRIMARY KEY,
    student_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    template_id BIGINT NOT NULL REFERENCES task_templates(id) ON DELETE RESTRICT,
    attempt_num SMALLINT,          -- NULL для status = 'error'
    query       TEXT NOT NULL,
    status      TEXT NOT NULL CHECK (status IN ('pass', 'fail', 'error')),
    error_msg   TEXT,
    created_at  TIMESTAMP NOT NULL DEFAULT now(),
    CONSTRAINT uq_student_attempt
        UNIQUE (student_id, template_id, attempt_num)
);
```

- **Подсчёт «Попыток всего»** в списке ответов: `COUNT(attempt_num)` (ошибки не считаются) по `student_id` и `template_id`, совпадающим с вариантом.
- **История** на странице варианта: те же фильтры, сортировка `ORDER BY id ASC` (у записей с ошибкой `attempt_num` пустой).
- Если у нескольких вариантов один и тот же студент и шаблон, история попыток **общая** (ограничение модели данных).

---

## 10. Сборка и запуск

```bash
cd NIR
npm install
# скопировать .env.example в .env.local и задать DATABASE_URL
npm run setup-db # создать базу и выполнить sql/01…04
npm run dev      # http://localhost:3000
npm run build
npm run start    # production после build
```

---

## 11. Известные замечания

- Если после переноса проекта в корень осталась пустая папка **`course-db-admin`** (часто из‑за блокировки каталога **`.next`** запущенным `npm run dev`), остановите dev-сервер и удалите эту папку вручную.
- Имя пакета в `package.json`: **`nir-db-admin`**.

---

*Документ обновлён под текущую кодовую базу (маршруты `/templates/new`, `/placeholders/new`, сайдбар, стили `admin-*`).*
