DROP TABLE IF EXISTS student_task_attempts CASCADE;
DROP TABLE IF EXISTS student_task_variants CASCADE;
DROP TABLE IF EXISTS task_template_meta CASCADE;
DROP TABLE IF EXISTS task_placeholders CASCADE;
DROP TABLE IF EXISTS task_templates CASCADE;
DROP TABLE IF EXISTS users CASCADE;

-- =====================================================
-- 1. Таблица студентов
-- =====================================================

CREATE TABLE users (
    id   BIGSERIAL PRIMARY KEY,
    isu  BIGINT UNIQUE,
    name TEXT NOT NULL
);

-- =====================================================
-- 2. Шаблоны заданий
-- =====================================================

CREATE TABLE task_templates (
    id                BIGSERIAL PRIMARY KEY,
    title             TEXT NOT NULL,
    body_template     TEXT NOT NULL,
    solution_template TEXT,
    check_template    TEXT,           -- DDL: проверочный запрос (SELECT), результат сравнивается со студентом
    setup_template    TEXT,           -- DDL: начальный SQL (исходные таблицы и данные) — выполняется до решения
    task_type         TEXT NOT NULL DEFAULT 'DML'
                      CHECK (task_type IN ('DML', 'DDL', 'VALUE'))
);

-- =====================================================
-- 3. Метаданные шаблонов
-- =====================================================

CREATE TABLE task_template_meta (
    template_id  BIGINT PRIMARY KEY
                 REFERENCES task_templates(id) ON DELETE CASCADE,
    difficulty   SMALLINT,
    topic        TEXT,
    tags         TEXT[],
    max_attempts SMALLINT NOT NULL DEFAULT 3,
    -- подтип DDL-задания (только классификация, на проверку не влияет); NULL для DML/VALUE
    ddl_kind     TEXT CHECK (ddl_kind IN ('tables', 'alter', 'views', 'functions'))
);

-- =====================================================
-- 4. Плейсхолдеры
-- =====================================================

CREATE TABLE task_placeholders (
    id                 BIGSERIAL PRIMARY KEY,
    placeholder_name   TEXT NOT NULL,
    source_type        TEXT NOT NULL CHECK (source_type IN ('table', 'list', 'sql')),
    source_value       TEXT NOT NULL,
    source_column      TEXT NOT NULL DEFAULT 'id',
    source_filter      TEXT DEFAULT NULL,
    unique_within_task BOOLEAN NOT NULL DEFAULT TRUE
);

-- =====================================================
-- 5. Сохранённые варианты заданий студентов
-- =====================================================

CREATE TABLE student_task_variants (
    id          BIGSERIAL PRIMARY KEY,
    student_id  BIGINT NOT NULL,
    template_id BIGINT NOT NULL,
    variant     JSONB  NOT NULL,
    body        TEXT   NOT NULL,
    solution    TEXT,
    check_sql   TEXT,               -- проверочный запрос с подставленными плейсхолдерами
    setup_sql   TEXT,               -- начальный SQL с подставленными плейсхолдерами
    is_passed   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMP NOT NULL DEFAULT now(),
    CONSTRAINT uq_student_template
        UNIQUE (student_id, template_id),
    CONSTRAINT fk_student_task_variants_user
        FOREIGN KEY (student_id)
        REFERENCES users(id)
        ON DELETE RESTRICT
        ON UPDATE CASCADE,
    CONSTRAINT fk_student_task_variants_template
        FOREIGN KEY (template_id)
        REFERENCES task_templates(id)
        ON DELETE RESTRICT
        ON UPDATE CASCADE
);

-- =====================================================
-- 6. Попытки студента
-- =====================================================

CREATE TABLE student_task_attempts (
    id          BIGSERIAL PRIMARY KEY,
    student_id  BIGINT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    template_id BIGINT NOT NULL REFERENCES task_templates(id) ON DELETE RESTRICT,
    attempt_num SMALLINT,          -- NULL для status = 'error': ошибка не считается попыткой
    query       TEXT NOT NULL,
    status      TEXT NOT NULL CHECK (status IN ('pass', 'fail', 'error')),
    error_msg   TEXT,
    created_at  TIMESTAMP NOT NULL DEFAULT now(),
    CONSTRAINT uq_student_attempt
        UNIQUE (student_id, template_id, attempt_num)
);

-- =====================================================
-- 7. Индексы
-- =====================================================

CREATE INDEX idx_student_task_variants_student_id  ON student_task_variants(student_id);
CREATE INDEX idx_student_task_variants_template_id ON student_task_variants(template_id);
CREATE INDEX idx_student_task_attempts_student_id  ON student_task_attempts(student_id);
CREATE INDEX idx_student_task_attempts_template_id ON student_task_attempts(template_id);
CREATE INDEX idx_task_template_meta_difficulty     ON task_template_meta(difficulty);
CREATE INDEX idx_task_template_meta_topic          ON task_template_meta(topic);
CREATE INDEX idx_task_template_meta_tags           ON task_template_meta USING GIN(tags);

-- =====================================================
-- 8. Тестовые данные
-- =====================================================

INSERT INTO users (isu, name) VALUES
    (100, 'Иван'),
    (101, 'Петр'),
    (102, 'Ирина'),
    (103, 'Анна');

-- =====================================================
-- Импорт заданий онлайн-курса SQL в систему
-- =====================================================
-- Таблицы курса: Course, phone_List, Exam_Result,
--   Students, Teacher, Exam_Sheet
-- =====================================================

-- =====================================================
-- ШАБЛОНЫ ЗАДАНИЙ
-- =====================================================

INSERT INTO task_templates (title, body_template, solution_template, task_type) VALUES

-- -------------------------------------------------------
-- БЛОК 1: SELECT — базовая выборка
-- -------------------------------------------------------

(
    'Вся информация о курсах',
    'Напишите запрос, который выводит всю информацию о курсах (предметах).',
    'SELECT * FROM course',
    'DML'
),

(
    'Идентификаторы курсов',
    'Напишите запрос, который выводит только идентификаторы курсов (предметов).',
    'SELECT courseid FROM course',
    'DML'
),

(
    'Названия курсов по убыванию',
    'Напишите запрос, который выводит только лексикографически упорядоченный по убыванию список названий курсов из таблицы Course.',
    'SELECT coursetitle FROM course ORDER BY coursetitle DESC',
    'DML'
),

-- -------------------------------------------------------
-- БЛОК 2: WHERE — фильтрация
-- -------------------------------------------------------

(
    'Название курса по идентификатору',
    'Напишите запрос, который выводит только название курса с идентификатором {course_id}.',
    'SELECT coursetitle FROM course WHERE courseid = {course_id}',
    'DML'
),

(
    'Список мобильных телефонов',
    'Напишите запрос, который выводит только список мобильных телефонов (phonetype = ''cell'') из таблицы PHONE_LIST.',
    'SELECT phone FROM phone_list WHERE phonetype = ''cell''',
    'DML'
),

(
    'Телефоны конкретных студентов',
    'Напишите запрос, который выводит только список телефонов студентов с идентификаторами (номерами зачёток): 345576, 345578, 345588.',
    'SELECT phone FROM phone_list WHERE studentid IN (345576, 345578, 345588)',
    'DML'
),

(
    'Оценки из диапазона [4, 5]',
    'Напишите запрос, который выводит только идентификаторы студентов и отметки из диапазона [4, 5] (таблица EXAM_RESULT).',
    'SELECT studentid, grade FROM exam_result WHERE grade IN (4, 5)',
    'DML'
),

(
    'Студенты с пятёрками',
    'Напишите запрос, который выводит уникальные идентификаторы студентов, которые получали пятёрки (хотя бы одну) за сданные экзамены (таблица EXAM_RESULT).',
    'SELECT DISTINCT studentid FROM exam_result WHERE grade = 5',
    'DML'
),

-- -------------------------------------------------------
-- БЛОК 3: Агрегатные функции
-- -------------------------------------------------------

(
    'Минимальный и максимальный баллы',
    'Напишите запрос, который выводит минимальный и максимальный баллы, полученные студентами на экзаменах.',
    'SELECT MIN(grade), MAX(grade) FROM exam_result',
    'DML'
),

(
    'Количество студентов сдававших экзамены',
    'Напишите запрос, который выводит количество студентов, сдававших экзамены (т.е. тех студентов, которые упомянуты в таблице Exam_Result с любым результатом).',
    'SELECT COUNT(DISTINCT studentid) FROM exam_result',
    'DML'
),

(
    'Сумма баллов конкретного студента',
    'Напишите запрос, который выводит сумму баллов, полученных на всех экзаменах студентом с номером {student_id}.',
    'SELECT SUM(grade) FROM exam_result WHERE studentid = {student_id}',
    'DML'
),

(
    'Количество отметок для каждого студента',
    'Выберите для каждого студента номер зачётки и количество отметок, полученных на экзаменах. Если студент не сдавал ни одного экзамена, номер зачётки выводить не нужно.',
    'SELECT studentid, COUNT(*) FROM exam_result GROUP BY studentid',
    'DML'
),

(
    'Количество различных отметок для каждого студента',
    'Напишите запрос, который для студентов, сдававших экзамены, выведет номера зачёток и количество различных отметок, полученных на экзаменах.',
    'SELECT studentid, COUNT(DISTINCT grade) FROM exam_result GROUP BY studentid',
    'DML'
),

(
    'Студенты-отличники через GROUP BY',
    'Напишите запрос, который выведет номера зачёток студентов-отличников (средний балл равен 5). Используйте конструкцию GROUP BY.',
    'SELECT studentid FROM exam_result GROUP BY studentid HAVING AVG(grade) = 5',
    'DML'
),

-- -------------------------------------------------------
-- БЛОК 4: Вложенные запросы
-- -------------------------------------------------------

(
    'Имена студентов с двойками через вложенный запрос',
    'Напишите запрос, который выведет имена студентов, получивших два балла на экзаменах хотя бы по одному курсу. Для определения идентификаторов студентов используйте вложенный запрос. Имена студентов не должны повторяться!',
    'SELECT studentname FROM students WHERE studentid IN (SELECT DISTINCT studentid FROM exam_result WHERE grade = 2)',
    'DML'
),

(
    'Названия курсов и даты экзаменов через вложенный подзапрос',
    'Напишите запрос, который выведет названия курсов и даты экзаменов по этим курсам. Для выборки названий курсов используйте вложенный подзапрос. Столбец с названием курса в итоговой выборке назовите SubjectTitle.',
    'SELECT (SELECT coursetitle FROM course WHERE course.courseid = exam_sheet.courseid) AS SubjectTitle, examdate FROM exam_sheet',
    'DML'
),

-- -------------------------------------------------------
-- БЛОК 5: Теоретико-множественные операции (EXCEPT)
-- -------------------------------------------------------

(
    'Студенты не сдававшие ни одного экзамена',
    'Напишите запрос, который выведет идентификаторы студентов, которые не сдавали ни одного экзамена (если такие есть). Используйте теоретико-множественные операции.',
    'SELECT studentid FROM students EXCEPT SELECT studentid FROM exam_result',
    'DML'
),

(
    'Преподаватели не в расписании экзаменов по курсу',
    'Напишите запрос, который выведет идентификаторы преподавателей, которые не были указаны в расписании экзаменов по курсу с идентификатором {course_id} (если такие есть). Используйте теоретико-множественные операции.',
    'SELECT teacherid FROM teacher EXCEPT SELECT teacherid FROM exam_sheet WHERE courseid = {course_id}',
    'DML'
),

(
    'Имена преподавателей не в расписании по курсу',
    'Напишите запрос, который выведет имена преподавателей, которые не были указаны в расписании экзаменов по курсу с идентификатором {course_id} (если такие есть). Используйте теоретико-множественные операции в качестве вложенного подзапроса.',
    'SELECT teachername FROM teacher WHERE teacherid IN (SELECT teacherid FROM teacher EXCEPT SELECT teacherid FROM exam_sheet WHERE courseid = {course_id})',
    'DML'
),

(
    'Имена преподавателей не в расписании по названию курса',
    'Напишите запрос, который выведет имена преподавателей, которые не были указаны в расписании экзаменов по курсу с названием ''{course_title}'' (если такие есть). Используйте теоретико-множественные операции и вложенный подзапрос.',
    'SELECT teachername FROM teacher WHERE teacherid IN (SELECT teacherid FROM teacher EXCEPT SELECT teacherid FROM exam_sheet WHERE courseid = (SELECT courseid FROM course WHERE coursetitle = ''{course_title}''))',
    'DML'
),

-- -------------------------------------------------------
-- БЛОК 6: JOIN и соединение таблиц
-- -------------------------------------------------------

(
    'Имена преподавателей в аудитории через JOIN',
    'Напишите запрос, который выведет только имена преподавателей, которые были указаны в расписании экзаменов в аудитории {classroom}. Для соединения таблиц используйте конструкцию JOIN. Для выборки нужной аудитории используйте конструкцию WHERE. Имена преподавателей не должны повторяться.',
    'SELECT DISTINCT teachername FROM exam_sheet JOIN teacher ON exam_sheet.teacherid = teacher.teacherid WHERE classroom = {classroom}',
    'DML'
),

(
    'Названия курсов в аудитории через JOIN',
    'Напишите запрос, который выведет только названия курсов, которые были указаны в расписании экзаменов в аудитории {classroom}. При соединении таблиц используйте конструкцию JOIN. Для выборки аудитории используйте конструкцию WHERE. Названия курсов не должны повторяться.',
    'SELECT DISTINCT coursetitle FROM exam_sheet JOIN course ON exam_sheet.courseid = course.courseid WHERE classroom = {classroom}',
    'DML'
),

(
    'Имена преподавателей и даты экзаменов через WHERE',
    'Напишите запрос, который выведет имена преподавателей и даты проведения экзаменов. Порядок полей не меняйте. Для соединения таблиц используйте конструкцию WHERE (не используйте JOIN).',
    'SELECT teachername, examdate FROM exam_sheet, teacher WHERE exam_sheet.teacherid = teacher.teacherid',
    'DML'
),

(
    'Названия курсов, аудитории и даты через WHERE',
    'Напишите запрос, который выведет названия курсов, номера аудиторий и даты проведения экзаменов. Порядок полей не меняйте. При написании запроса используйте конструкцию WHERE (не используйте JOIN).',
    'SELECT coursetitle, classroom, examdate FROM exam_sheet, course WHERE exam_sheet.courseid = course.courseid',
    'DML'
),

-- -------------------------------------------------------
-- БЛОК 7: Объекты БД — работа со строками и датами
-- -------------------------------------------------------

(
    'Студенты с подстрокой в номере телефона',
    'Напишите запрос, который выводит идентификаторы студентов, в чьих номерах мобильных телефонов встречаются подряд идущие цифры {digits}.',
    'SELECT studentid FROM phone_list WHERE phone LIKE ''%{digits}%'' AND phonetype=''cell''',
    'DML'
),

(
    'Даты экзаменов бакалавров',
    'Напишите запрос, который выводит даты, когда бакалавры (поле groupcode начинается с буквы ''B'') сдавали экзамены. Если в один день было назначено несколько экзаменов, одну и ту же дату выводить несколько раз не нужно.',
    'SELECT DISTINCT examdate FROM exam_sheet WHERE groupcode LIKE ''B%''',
    'DML'
),

(
    'Даты экзаменов бакалавров в конкретной аудитории',
    'Напишите запрос, который выводит даты, когда бакалавры сдавали экзамены в аудитории {classroom}. Каждую дату выводить один раз.',
    'SELECT DISTINCT examdate FROM exam_sheet WHERE groupcode LIKE ''B%'' AND classroom = {classroom}',
    'DML'
),

(
    'Количество экзаменов бакалавров в аудитории',
    'Напишите запрос, который считает, сколько экзаменов бакалавры сдавали в аудитории {classroom}. Назовите столбец выборки с результатом Number_of_exams.',
    'SELECT Count(*) AS Number_of_exams FROM exam_sheet WHERE groupcode LIKE ''B%'' AND classroom = {classroom}',
    'DML'
),

(
    'ФИО и год рождения студентов',
    'Напишите запрос, который выводит лексикографически упорядоченный список ФИО студентов. Для каждого из них укажите год рождения (это поле назовите birth_year).',
    'SELECT studentname, Extract(year FROM birthdate) AS birth_year FROM students WHERE birthdate IS NOT NULL ORDER BY studentname',
    'DML'
),

(
    'Студенты с днём рождения в текущем месяце',
    'Выведите имена студентов, у которых дни рождения в текущем месяце (текущий месяц надо вычислять внутри запроса из текущей даты).',
    'SELECT studentname FROM students WHERE Extract(month FROM CURRENT_DATE) = Extract(month FROM birthdate)',
    'DML'
),

(
    'Имена студентов в верхнем регистре',
    'Выведите список имён студентов в верхнем регистре, отсортировав по дате рождения по возрастанию. Выводимое поле назовите upper_name.',
    'SELECT Upper(studentname) upper_name FROM students ORDER BY birthdate',
    'DML'
),

(
    'Средний балл каждого студента',
    'Выведите идентификаторы студентов и соответствующие им средние баллы по сданным экзаменам с точностью до сотых (это поле назовите avg_grade). Отсортируйте список по убыванию среднего балла.',
    'SELECT studentid, Round(Avg(grade), 2) avg_grade FROM exam_result GROUP BY studentid ORDER BY 2 DESC',
    'DML'
),

-- -------------------------------------------------------
-- БЛОК 8: DDL задания
-- -------------------------------------------------------

(
    'Создание таблицы bank_account',
    'Сущность bank_account имеет следующие атрибуты:
- account — номер счёта (целое число INTEGER), первичный ключ
- pass_number — номер паспорта владельца (символьное поле CHAR длиной 10), обязательное поле
- open_date — дата открытия (тип DATE), обязательное поле
- close_date — дата закрытия (тип DATE), значение поля может быть неопределено
- total_money — остаток на счёте (число с двумя разрядами после десятичной точки NUMERIC(30,2)), обязательное поле
Напишите команду SQL, которая создаёт такую таблицу, соблюдая указанный порядок и описание полей. Ограничения целостности вводите сразу после определения каждого поля.',
    'CREATE TABLE bank_account (
    account     INTEGER PRIMARY KEY,
    pass_number CHAR(10) NOT NULL,
    open_date   DATE NOT NULL,
    close_date  DATE,
    total_money NUMERIC(30,2) NOT NULL
)',
    'DDL'
);

-- =====================================================
-- МЕТАДАННЫЕ ШАБЛОНОВ
-- =====================================================

INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 1, 'Базовая выборка', ARRAY['SELECT', 'FROM'], 3 FROM task_templates WHERE title = 'Вся информация о курсах';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 1, 'Базовая выборка', ARRAY['SELECT', 'FROM'], 3 FROM task_templates WHERE title = 'Идентификаторы курсов';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 1, 'Сортировка', ARRAY['SELECT', 'ORDER BY', 'DESC'], 3 FROM task_templates WHERE title = 'Названия курсов по убыванию';

INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 2, 'Фильтрация', ARRAY['SELECT', 'WHERE'], 3 FROM task_templates WHERE title = 'Название курса по идентификатору';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 2, 'Фильтрация', ARRAY['SELECT', 'WHERE'], 3 FROM task_templates WHERE title = 'Список мобильных телефонов';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 2, 'Фильтрация', ARRAY['SELECT', 'WHERE', 'IN'], 3 FROM task_templates WHERE title = 'Телефоны конкретных студентов';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 2, 'Фильтрация', ARRAY['SELECT', 'WHERE', 'IN'], 3 FROM task_templates WHERE title = 'Оценки из диапазона [4, 5]';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 2, 'Фильтрация', ARRAY['SELECT', 'DISTINCT', 'WHERE'], 3 FROM task_templates WHERE title = 'Студенты с пятёрками';

INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 3, 'Агрегатные функции', ARRAY['MIN', 'MAX'], 3 FROM task_templates WHERE title = 'Минимальный и максимальный баллы';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 3, 'Агрегатные функции', ARRAY['COUNT', 'DISTINCT'], 3 FROM task_templates WHERE title = 'Количество студентов сдававших экзамены';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 3, 'Агрегатные функции', ARRAY['SUM', 'WHERE'], 3 FROM task_templates WHERE title = 'Сумма баллов конкретного студента';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 3, 'Группировка', ARRAY['GROUP BY', 'COUNT'], 3 FROM task_templates WHERE title = 'Количество отметок для каждого студента';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 3, 'Группировка', ARRAY['GROUP BY', 'COUNT', 'DISTINCT'], 3 FROM task_templates WHERE title = 'Количество различных отметок для каждого студента';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 3, 'Группировка', ARRAY['GROUP BY', 'HAVING', 'AVG'], 3 FROM task_templates WHERE title = 'Студенты-отличники через GROUP BY';

INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 4, 'Вложенные запросы', ARRAY['IN', 'подзапрос', 'DISTINCT'], 3 FROM task_templates WHERE title = 'Имена студентов с двойками через вложенный запрос';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 4, 'Вложенные запросы', ARRAY['подзапрос', 'столбец-подзапрос'], 3 FROM task_templates WHERE title = 'Названия курсов и даты экзаменов через вложенный подзапрос';

INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 5, 'Теоретико-множественные', ARRAY['EXCEPT'], 3 FROM task_templates WHERE title = 'Студенты не сдававшие ни одного экзамена';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 5, 'Теоретико-множественные', ARRAY['EXCEPT', 'WHERE'], 3 FROM task_templates WHERE title = 'Преподаватели не в расписании экзаменов по курсу';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 5, 'Теоретико-множественные', ARRAY['EXCEPT', 'IN', 'подзапрос'], 3 FROM task_templates WHERE title = 'Имена преподавателей не в расписании по курсу';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 5, 'Теоретико-множественные', ARRAY['EXCEPT', 'IN', 'подзапрос'], 3 FROM task_templates WHERE title = 'Имена преподавателей не в расписании по названию курса';

INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 6, 'JOIN', ARRAY['JOIN', 'WHERE', 'DISTINCT'], 3 FROM task_templates WHERE title = 'Имена преподавателей в аудитории через JOIN';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 6, 'JOIN', ARRAY['JOIN', 'WHERE', 'DISTINCT'], 3 FROM task_templates WHERE title = 'Названия курсов в аудитории через JOIN';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 6, 'Соединение через WHERE', ARRAY['WHERE', 'декартово произведение'], 3 FROM task_templates WHERE title = 'Имена преподавателей и даты экзаменов через WHERE';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 6, 'Соединение через WHERE', ARRAY['WHERE', 'декартово произведение'], 3 FROM task_templates WHERE title = 'Названия курсов, аудитории и даты через WHERE';

INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 7, 'Строковые функции', ARRAY['LIKE', 'WHERE'], 3 FROM task_templates WHERE title = 'Студенты с подстрокой в номере телефона';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 7, 'Строковые функции', ARRAY['LIKE', 'DISTINCT'], 3 FROM task_templates WHERE title = 'Даты экзаменов бакалавров';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 7, 'Строковые функции', ARRAY['LIKE', 'DISTINCT', 'WHERE'], 3 FROM task_templates WHERE title = 'Даты экзаменов бакалавров в конкретной аудитории';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 7, 'Агрегатные функции', ARRAY['COUNT', 'WHERE', 'LIKE'], 3 FROM task_templates WHERE title = 'Количество экзаменов бакалавров в аудитории';

INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 8, 'Функции дат', ARRAY['EXTRACT', 'ORDER BY'], 3 FROM task_templates WHERE title = 'ФИО и год рождения студентов';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 8, 'Функции дат', ARRAY['EXTRACT', 'CURRENT_DATE'], 3 FROM task_templates WHERE title = 'Студенты с днём рождения в текущем месяце';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 8, 'Строковые функции', ARRAY['UPPER', 'ORDER BY'], 3 FROM task_templates WHERE title = 'Имена студентов в верхнем регистре';
INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 8, 'Агрегатные функции', ARRAY['AVG', 'ROUND', 'GROUP BY', 'ORDER BY'], 3 FROM task_templates WHERE title = 'Средний балл каждого студента';

INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts)
SELECT id, 3, 'DDL — создание таблиц', ARRAY['CREATE TABLE', 'DDL', 'constraints'], 3 FROM task_templates WHERE title = 'Создание таблицы bank_account';

-- Подтип DDL-заданий: все задания из этого набора — на создание таблиц
UPDATE task_template_meta m SET ddl_kind = 'tables'
FROM task_templates t
WHERE t.id = m.template_id AND t.task_type = 'DDL' AND m.ddl_kind IS NULL;

-- =====================================================
-- ПЛЕЙСХОЛДЕРЫ
-- =====================================================

INSERT INTO task_placeholders (placeholder_name, source_type, source_value, source_column, source_filter, unique_within_task) VALUES

-- {course_id} — случайный идентификатор курса из таблицы course
(
    'course_id',
    'table',
    'course',
    'courseid',
    NULL,
    FALSE
),

-- {student_id} — случайный идентификатор студента из exam_result
(
    'student_id',
    'table',
    'exam_result',
    'studentid',
    NULL,
    FALSE
),

-- {classroom} — случайный номер аудитории из exam_sheet (только непустые)
(
    'classroom',
    'table',
    'exam_sheet',
    'classroom',
    'classroom IS NOT NULL',
    FALSE
),

-- {digits} — случайная двузначная последовательность цифр
(
    'digits',
    'list',
    '["34","45","56","67","78","89","23","12"]',
    'id',
    NULL,
    FALSE
),

-- {course_title} — случайное название курса из таблицы course
(
    'course_title',
    'table',
    'course',
    'coursetitle',
    NULL,
    FALSE
);

-- =====================================================
-- Таблицы учебного курса
-- =====================================================

DROP TABLE IF EXISTS exam_result CASCADE;
DROP TABLE IF EXISTS phone_list CASCADE;
DROP TABLE IF EXISTS exam_sheet CASCADE;
DROP TABLE IF EXISTS course CASCADE;
DROP TABLE IF EXISTS teacher CASCADE;
DROP TABLE IF EXISTS students CASCADE;

-- =====================================================
-- course
-- =====================================================
CREATE TABLE course (
    courseid    BIGINT PRIMARY KEY,
    coursetitle TEXT NOT NULL
);

INSERT INTO course (courseid, coursetitle) VALUES
(1, 'Data storage'),
(2, 'Machine Learning'),
(3, 'Data processing and analysis'),
(4, 'Artificial intelligence'),
(5, 'Image processing'),
(6, 'Text processing'),
(7, 'Information retrieval');

-- =====================================================
-- teacher
-- =====================================================
CREATE TABLE teacher (
    teacherid   BIGINT PRIMARY KEY,
    teachername TEXT NOT NULL,
    position    TEXT
);

INSERT INTO teacher (teacherid, teachername, position) VALUES
(1, 'Christopher Mills', 'Professor'),
(2, 'Mary James', 'Assistant Professor'),
(3, 'David Greenwood ', 'Assistant Professor'),
(4, 'Paul Hill', 'Professor'),
(5, 'Charles Spencer', 'Assistant Professor');

-- =====================================================
-- students
-- =====================================================
CREATE TABLE students (
    studentid   BIGINT PRIMARY KEY,
    studentname TEXT NOT NULL,
    groupcode   TEXT,
    birthdate   DATE,
    address     TEXT
);

INSERT INTO students (studentid, studentname, groupcode, birthdate, address) VALUES
(345567, 'John Smith', 'M2020_1', '1999-01-20', '711 Station Road, London N63 5SF'),
(345568, 'William Johnson', 'M2020_1', '1998-03-21', '47 Grove Road, London SW10 9KJ'),
(345569, 'Lily Brown', 'M2020_1', '1999-05-17', '23 York Road, London SW41 2KA'),
(345570, 'Dan Black', 'M2020_1', '1998-08-11', '701 Station Road, London N63 5SF'),
(345571, 'Matthew Wilson', 'M2020_1', '1999-07-12', '55 Springfield Road, London SE51 3ZU'),
(345572, 'Jack Lewis', 'M2020_1', '1999-11-24', '7 Albert Road, London E20 5DW'),
(345573, 'Cindy Clark', 'M2020_1', '1999-10-21', '63 Church Street, London W56 3JQ'),
(345574, 'Helen Larsson', 'B2020_1', '1999-03-15', '512 Station Road, London N63 5SF'),
(345575, 'Lucy Brooks', 'B2020_1', '1999-01-24', '55 Alexander Road, London EC78 5GI'),
(345576, 'Josie Reed', 'B2020_1', '1999-05-22', '47 Grange Road, London W07 1XW'),
(345577, 'Harry Morgan', 'B2020_1', '1999-09-03', '21 Springfield Road, London E42 9EO'),
(345578, 'Ethan Morris', 'B2020_1', '1998-02-06', '625 Queens Road, London N02 1QH'),
(345579, 'Michael Young', 'B2020_1', '1998-04-08', '29 The Crescent, London W20 9FK'),
(345580, 'Alexander Wright', 'B2020_1', '1998-03-29', '678 Queens Road, London N02 1QH'),
(345581, 'David Scott', 'B2020_2', '1998-11-21', '36 Chester Road, London E49 2QG'),
(345582, 'Charles Barnett', 'B2020_2', '1999-10-01', '31 North Road, London SW49 1ZF'),
(345583, 'Thomas Wood', 'B2020_2', '1999-09-12', '951 Highfield Road, London E16 2RI'),
(345584, 'George Jenkins', 'B2020_2', '1998-07-30', '7 Victoria Street, London SE83 7GD'),
(345585, 'Sara Murphy', 'B2020_2', '1998-06-12', '53 York Road, London SW41 2KA'),
(345586, 'Emily Perry', 'B2020_2', '1999-02-13', '19 George Street, London SE68 9ES'),
(345587, 'Megan Cooper', 'B2020_2', '1999-01-12', '843 Kings Road, London N87 2CL'),
(345588, 'Barbara Nelson', 'B2020_2', NULL, '30 Mill Lane, London SE82 6KH');

-- =====================================================
-- exam_sheet
-- =====================================================
CREATE TABLE exam_sheet (
    examsheetid BIGINT PRIMARY KEY,
    groupcode   TEXT,
    courseid    BIGINT NOT NULL REFERENCES course(courseid),
    teacherid   BIGINT NOT NULL REFERENCES teacher(teacherid),
    classroom   INTEGER,
    examdate    DATE
);

INSERT INTO exam_sheet (examsheetid, groupcode, courseid, teacherid, classroom, examdate) VALUES
(1, 'M2020_1', 1, 1, 2408, '2020-01-25'),
(2, 'M2020_1', 2, 2, 2408, '2020-01-27'),
(3, 'M2020_1', 3, 3, 2410, '2020-01-28'),
(4, 'B2020_1', 1, 4, 2411, '2020-01-26'),
(5, 'B2020_1', 2, 5, 2412, '2020-01-24'),
(6, 'B2020_1', 3, 1, 2410, '2020-01-25'),
(7, 'B2020_1', 4, 2, 2410, '2020-01-27'),
(8, 'B2020_2', 1, 3, 2410, '2020-01-27'),
(9, 'B2020_2', 2, 3, 2411, '2020-01-28'),
(10, 'B2020_2', 3, 4, NULL, '2020-01-28');

-- =====================================================
-- exam_result
-- =====================================================
CREATE TABLE exam_result (
    studentid   BIGINT NOT NULL REFERENCES students(studentid),
    examsheetid BIGINT NOT NULL REFERENCES exam_sheet(examsheetid),
    grade       SMALLINT,
    PRIMARY KEY (studentid, examsheetid)
);

INSERT INTO exam_result (studentid, examsheetid, grade) VALUES
(345567, 1, 5),
(345567, 3, 5),
(345568, 1, 3),
(345568, 3, 4),
(345569, 1, 5),
(345569, 3, 2),
(345570, 2, 4),
(345570, 3, 5),
(345571, 2, 3),
(345571, 3, 2),
(345572, 2, 5),
(345572, 1, 3),
(345573, 1, 5),
(345573, 2, 4),
(345574, 4, 5),
(345574, 5, 5),
(345575, 6, 3),
(345575, 7, 4),
(345576, 4, 5),
(345576, 5, 2),
(345577, 6, 4),
(345577, 7, 5),
(345578, 4, 3),
(345578, 5, 2),
(345579, 6, 5),
(345579, 7, 3),
(345580, 4, 5),
(345580, 5, 4),
(345581, 8, 5),
(345581, 9, 5),
(345582, 10, 3),
(345582, 8, 4),
(345583, 9, 5),
(345583, 10, 2),
(345584, 8, 4),
(345584, 9, 5),
(345585, 10, 3),
(345585, 8, 2),
(345586, 9, 5),
(345587, 10, 3),
(345580, 8, 5),
(345588, 9, 4);

-- =====================================================
-- phone_list
-- =====================================================
CREATE TABLE phone_list (
    studentid BIGINT NOT NULL REFERENCES students(studentid),
    phonetype TEXT,
    phone     TEXT
);

INSERT INTO phone_list (studentid, phonetype, phone) VALUES
(345567, 'cell', 7106667743),
(345567, 'home', 2034657689),
(345568, 'cell', 7107534674),
(345571, 'cell', 7300678543),
(345572, 'cell', 7305432543),
(345573, 'cell', 7911123456),
(345574, 'cell', 7921126756),
(345575, 'cell', 7300563775),
(345576, 'cell', 7301567487),
(345577, 'cell', 7303567675),
(345578, 'cell', 7304767687),
(345579, 'cell', 7911365676),
(345580, 'cell', 7921987989),
(345581, 'cell', 7922657676),
(345582, 'cell', 7926765656),
(345583, 'cell', 7931676657),
(345584, 'cell', 7922464664),
(345585, 'cell', 7931657767),
(345586, 'cell', 7931233444),
(345587, 'cell', 7931676776),
(345588, 'cell', 7923756785);


-- Служебные таблицы закрыты для роли-песочницы nir_checker (см. 04_checker_role.sql).
-- Нужно здесь, т.к. при пересоздании таблиц они получают права по умолчанию (ALTER DEFAULT PRIVILEGES).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nir_checker') THEN
        REVOKE ALL ON users, task_templates, task_template_meta, task_placeholders,
                      student_task_variants, student_task_attempts
        FROM nir_checker;
    END IF;
END $$;
