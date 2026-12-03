-- Наполнение копии базы для нагрузочного теста (часть 1: справочники).
-- Выполняется из load-test/setup.mjs; массовые данные (пользователи, варианты, попытки)
-- заливаются там же пачками. Параметры:  seed.templates — сколько всего шаблонов сделать.
--
-- Служебные объекты теста лежат в схеме load_test, чтобы не смешиваться с public.

CREATE SCHEMA IF NOT EXISTS load_test;

-- =====================================================
-- 1. Плейсхолдеры для новых шаблонов
-- =====================================================
INSERT INTO task_placeholders (placeholder_name, source_type, source_value, source_column, source_filter, unique_within_task) VALUES
    ('group_code', 'table', 'students', 'groupcode', 'groupcode IS NOT NULL', false),
    ('acc_id',     'list',  '["1","2","3","4","5"]',       'id', NULL, false),
    ('min_price',  'list',  '["100","200","300","500"]',   'id', NULL, false),
    ('threshold',  'list',  '["1000","2000","3000"]',      'id', NULL, false);

-- =====================================================
-- 2. Новые шаблоны: VALUE и DDL всех подтипов
--    (в рабочей базе их почти нет, а это самые тяжёлые ветки check_task)
-- =====================================================
WITH t AS (
    INSERT INTO task_templates (title, task_type, body_template, solution_template, setup_template, check_template)
    VALUES
    -- VALUE
    ('Количество студентов в группе', 'VALUE',
     $b$Сколько студентов учится в группе {group_code}? В ответе укажите только число.$b$,
     $b$SELECT count(*) FROM students WHERE groupcode = '{group_code}'$b$, NULL, NULL),

    ('Количество экзаменов в аудитории', 'VALUE',
     $b$Сколько экзаменов по расписанию проходит в аудитории {classroom}? В ответе укажите только число.$b$,
     $b$SELECT count(*) FROM exam_sheet WHERE classroom = {classroom}$b$, NULL, NULL),

    ('Средний балл по курсу', 'VALUE',
     $b$Какой средний балл получили студенты на экзамене по курсу '{course_title}'? Округлите до двух знаков после запятой. Если оценок по курсу нет, ответ — 0.$b$,
     $b$SELECT COALESCE(round(avg(r.grade), 2), 0) FROM course c LEFT JOIN exam_sheet s ON s.courseid = c.courseid LEFT JOIN exam_result r ON r.examsheetid = s.examsheetid WHERE c.coursetitle = '{course_title}'$b$,
     NULL, NULL),

    -- DDL: таблицы
    ('Создание таблицы library_book', 'DDL',
     $b$Создайте таблицу library_book:
- book_id — целое число INTEGER, первичный ключ
- isbn — CHAR(13), обязательное и уникальное
- title — VARCHAR(200), обязательное
- publish_year — SMALLINT, больше 1450
- copies — INTEGER, обязательное, по умолчанию 1$b$,
     $b$CREATE TABLE library_book (
    book_id      INTEGER PRIMARY KEY,
    isbn         CHAR(13) NOT NULL UNIQUE,
    title        VARCHAR(200) NOT NULL,
    publish_year SMALLINT CHECK (publish_year > 1450),
    copies       INTEGER NOT NULL DEFAULT 1
)$b$, NULL, NULL),

    ('Таблицы отделов и сотрудников', 'DDL',
     $b$Создайте таблицы department (dept_id INTEGER — первичный ключ, dept_name VARCHAR(100) — обязательное, уникальное) и employee (emp_id INTEGER — первичный ключ, full_name VARCHAR(150) — обязательное, dept_id INTEGER — обязательное, внешний ключ на department с каскадным удалением, salary NUMERIC(12,2) — больше нуля). Создайте индекс idx_employee_dept по employee(dept_id).$b$,
     $b$CREATE TABLE department (
    dept_id   INTEGER PRIMARY KEY,
    dept_name VARCHAR(100) NOT NULL UNIQUE
);
CREATE TABLE employee (
    emp_id    INTEGER PRIMARY KEY,
    full_name VARCHAR(150) NOT NULL,
    dept_id   INTEGER NOT NULL REFERENCES department(dept_id) ON DELETE CASCADE,
    salary    NUMERIC(12,2) CHECK (salary > 0)
);
CREATE INDEX idx_employee_dept ON employee(dept_id)$b$, NULL, NULL),

    -- DDL: изменение таблиц (с начальным SQL)
    ('Статус банковского счёта', 'DDL',
     $b$В базе есть таблица account (id, owner, balance). Добавьте в неё обязательный столбец status типа TEXT со значением по умолчанию 'active', затем заблокируйте счёт с id = {acc_id}: установите ему status = 'blocked'.$b$,
     $b$ALTER TABLE account ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
UPDATE account SET status = 'blocked' WHERE id = {acc_id}$b$,
     $b$CREATE TABLE account (id INTEGER PRIMARY KEY, owner TEXT NOT NULL, balance NUMERIC(12,2) NOT NULL);
INSERT INTO account VALUES (1, 'Иванов', 1500), (2, 'Петров', 0), (3, 'Сидорова', 320.5), (4, 'Кузнецов', 78000), (5, 'Смирнова', 12.75)$b$,
     NULL),

    ('Чистка каталога товаров', 'DDL',
     $b$В таблице product (id, name, cost) переименуйте столбец cost в price, удалите товары дешевле {min_price} и добавьте ограничение product_price_check, запрещающее цену меньше {min_price}.$b$,
     $b$ALTER TABLE product RENAME COLUMN cost TO price;
DELETE FROM product WHERE price < {min_price};
ALTER TABLE product ADD CONSTRAINT product_price_check CHECK (price >= {min_price})$b$,
     $b$CREATE TABLE product (id INTEGER PRIMARY KEY, name TEXT NOT NULL, cost NUMERIC(10,2) NOT NULL);
INSERT INTO product VALUES (1, 'Карандаш', 50), (2, 'Тетрадь', 120), (3, 'Ручка', 180), (4, 'Линейка', 250),
    (5, 'Пенал', 340), (6, 'Рюкзак', 900), (7, 'Ластик', 30), (8, 'Альбом', 410)$b$,
     NULL),

    -- DDL: представления
    ('Представление студентов группы', 'DDL',
     $b$Создайте представление group_students со столбцами studentid и studentname — студенты группы {group_code}.$b$,
     $b$CREATE VIEW group_students AS
SELECT studentid, studentname FROM students WHERE groupcode = '{group_code}'$b$, NULL, NULL),

    ('Представление со средним баллом по курсам', 'DDL',
     $b$Создайте представление course_avg (courseid, coursetitle, avg_grade): средний балл по каждому курсу, по которому есть оценки, округлённый до двух знаков.$b$,
     $b$CREATE VIEW course_avg AS
SELECT c.courseid, c.coursetitle, round(avg(r.grade), 2) AS avg_grade
FROM course c
JOIN exam_sheet s  ON s.courseid = c.courseid
JOIN exam_result r ON r.examsheetid = s.examsheetid
GROUP BY c.courseid, c.coursetitle$b$, NULL, NULL),

    -- DDL: функции (с проверочным запросом)
    ('Функция расчёта скидки', 'DDL',
     $b$Напишите функцию calc_discount(price NUMERIC) RETURNS NUMERIC: если цена не меньше {threshold}, вернуть цену со скидкой 10%, иначе — цену без изменений. Для отрицательной цены вернуть 0.$b$,
     $b$CREATE FUNCTION calc_discount(price NUMERIC) RETURNS NUMERIC AS $f$
    SELECT CASE WHEN price < 0 THEN 0
                WHEN price >= {threshold} THEN price * 0.9
                ELSE price END
$f$ LANGUAGE sql$b$,
     NULL,
     $b$SELECT x, calc_discount(x) FROM (VALUES (-5), (0), (999), (1000), (2500), (10000)) t(x)$b$),

    ('Функция среднего балла студента', 'DDL',
     $b$Напишите функцию student_avg(p_student_id BIGINT) RETURNS NUMERIC — средний балл студента по таблице exam_result, округлённый до двух знаков (NULL, если оценок нет).$b$,
     $b$CREATE FUNCTION student_avg(p_student_id BIGINT) RETURNS NUMERIC AS $f$
    SELECT round(avg(grade), 2) FROM exam_result WHERE studentid = p_student_id
$f$ LANGUAGE sql$b$,
     NULL,
     $b$SELECT studentid, student_avg(studentid) FROM students$b$)
    RETURNING id, title
)
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts, ddl_kind)
SELECT t.id, m.difficulty, m.topic, m.tags, 3, m.ddl_kind
FROM t
JOIN (VALUES
    ('Количество студентов в группе',             1, 'Ответ значением',            ARRAY['VALUE','COUNT'],            NULL),
    ('Количество экзаменов в аудитории',          1, 'Ответ значением',            ARRAY['VALUE','COUNT'],            NULL),
    ('Средний балл по курсу',                     2, 'Ответ значением',            ARRAY['VALUE','AVG','JOIN'],       NULL),
    ('Создание таблицы library_book',             2, 'DDL — создание таблиц',      ARRAY['CREATE TABLE','constraints'], 'tables'),
    ('Таблицы отделов и сотрудников',             3, 'DDL — создание таблиц',      ARRAY['CREATE TABLE','FOREIGN KEY','INDEX'], 'tables'),
    ('Статус банковского счёта',                  2, 'DDL — изменение таблиц',     ARRAY['ALTER TABLE','UPDATE'],     'alter'),
    ('Чистка каталога товаров',                   3, 'DDL — изменение таблиц',     ARRAY['ALTER TABLE','DELETE','CHECK'], 'alter'),
    ('Представление студентов группы',            2, 'DDL — представления',        ARRAY['CREATE VIEW'],              'views'),
    ('Представление со средним баллом по курсам', 3, 'DDL — представления',        ARRAY['CREATE VIEW','GROUP BY'],   'views'),
    ('Функция расчёта скидки',                    3, 'DDL — функции',              ARRAY['CREATE FUNCTION','CASE'],   'functions'),
    ('Функция среднего балла студента',           3, 'DDL — функции',              ARRAY['CREATE FUNCTION','AVG'],    'functions')
) AS m(title, difficulty, topic, tags, ddl_kind) ON m.title = t.title;

-- =====================================================
-- 3. Каталог до seed.templates шаблонов: копии существующих с номером варианта.
--    На скорость generate_task/check_task влияет не текст, а объём справочников.
-- =====================================================
DO $$
DECLARE
    v_target int := current_setting('seed.templates')::int;
    v_base   int;
BEGIN
    SELECT count(*) INTO v_base FROM task_templates;
    IF v_target <= v_base THEN
        RETURN;
    END IF;

    CREATE TEMP TABLE tpl_src ON COMMIT DROP AS
    SELECT b.id AS src_id, b.title || ' — вариант ' || k AS new_title, row_number() OVER (ORDER BY k, b.id) AS rn
    FROM task_templates b
    CROSS JOIN generate_series(2, 1 + ceil((v_target - v_base)::numeric / v_base)::int) k;

    DELETE FROM tpl_src WHERE rn > v_target - v_base;

    INSERT INTO task_templates (title, body_template, solution_template, task_type, check_template, setup_template)
    SELECT s.new_title, b.body_template, b.solution_template, b.task_type, b.check_template, b.setup_template
    FROM tpl_src s JOIN task_templates b ON b.id = s.src_id
    ORDER BY s.rn;

    INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts, ddl_kind)
    SELECT t.id, m.difficulty, m.topic, m.tags, m.max_attempts, m.ddl_kind
    FROM tpl_src s
    JOIN task_templates t       ON t.title = s.new_title
    JOIN task_template_meta m   ON m.template_id = s.src_id;

    RAISE NOTICE 'шаблонов: было %, стало %', v_base, (SELECT count(*) FROM task_templates);
END $$;

-- =====================================================
-- 4. Пул настоящих вариантов: generate_task × 5 на каждый шаблон.
--    Из пула массово собирается история студентов, поэтому тексты, эталоны,
--    начальный и проверочный SQL в истории такие же, как выдаёт сама система.
-- =====================================================
CREATE TABLE load_test.variant_pool (
    template_id bigint NOT NULL,
    k           int    NOT NULL,
    variant     jsonb  NOT NULL,
    body        text   NOT NULL,
    solution    text,
    check_sql   text,
    setup_sql   text,
    PRIMARY KEY (template_id, k)
);

DO $$
DECLARE
    t      record;
    k      int;
    v_fail int := 0;
BEGIN
    INSERT INTO users (isu, name)
    SELECT 999999000 + g, 'load_pool_' || g FROM generate_series(1, 5) g;

    FOR t IN SELECT id FROM task_templates ORDER BY id LOOP
        FOR k IN 1..5 LOOP
            BEGIN
                PERFORM generate_task(999999000 + k, t.id);
            EXCEPTION WHEN OTHERS THEN
                v_fail := v_fail + 1;
                RAISE NOTICE 'шаблон %: generate_task упал: %', t.id, SQLERRM;
            END;
        END LOOP;
    END LOOP;

    INSERT INTO load_test.variant_pool (template_id, k, variant, body, solution, check_sql, setup_sql)
    SELECT v.template_id, (u.isu - 999999000)::int, v.variant, v.body, v.solution, v.check_sql, v.setup_sql
    FROM student_task_variants v
    JOIN users u ON u.id = v.student_id
    WHERE u.isu BETWEEN 999999001 AND 999999005;

    RAISE NOTICE 'пул вариантов: % строк, ошибок генерации: %', (SELECT count(*) FROM load_test.variant_pool), v_fail;
END $$;

-- Самопроверка новых шаблонов: эталон, отправленный как ответ, должен проходить.
DO $$
DECLARE
    r        record;
    res      record;
    v_answer text;
BEGIN
    FOR r IN
        SELECT t.id, t.title, t.task_type, p.solution
        FROM task_templates t
        JOIN load_test.variant_pool p ON p.template_id = t.id AND p.k = 1
        WHERE t.task_type IN ('VALUE', 'DDL') AND t.title NOT LIKE '% — вариант %'
        ORDER BY t.id
    LOOP
        v_answer := r.solution;
        IF r.task_type = 'VALUE' THEN
            -- для VALUE ответ — значение; вычисляем его эталонным запросом
            EXECUTE format('SELECT (SELECT value FROM json_each_text(row_to_json(q)) LIMIT 1) FROM (%s) q LIMIT 1', r.solution)
            INTO v_answer;
        END IF;
        SELECT * INTO res FROM check_task(999999001, r.id, v_answer);
        RAISE NOTICE 'самопроверка [%] %: % %', r.task_type, r.title, res.status, coalesce(res.error_msg, '');
    END LOOP;
END $$;

-- Убираем служебных «студентов» пула
DELETE FROM student_task_attempts WHERE student_id IN (SELECT id FROM users WHERE isu BETWEEN 999999001 AND 999999005);
DELETE FROM student_task_variants WHERE student_id IN (SELECT id FROM users WHERE isu BETWEEN 999999001 AND 999999005);
DELETE FROM users WHERE isu BETWEEN 999999001 AND 999999005;

-- Нумерованный список шаблонов, по которым есть пул (для случайного выбора при заливке)
CREATE TABLE load_test.template_list AS
SELECT row_number() OVER (ORDER BY template_id)::int AS n, template_id
FROM (SELECT DISTINCT template_id FROM load_test.variant_pool) s;
ALTER TABLE load_test.template_list ADD PRIMARY KEY (n);
