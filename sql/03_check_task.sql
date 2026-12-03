-- replace_table_name больше не нужна: DDL проверяется во временных схемах
DROP FUNCTION IF EXISTS replace_table_name(text, text, text);

-- Миграция для уже развёрнутых БД: записи с ошибкой (status = 'error') хранятся
-- с attempt_num = NULL и не считаются попыткой. Повторный запуск безопасен.
ALTER TABLE student_task_attempts ALTER COLUMN attempt_num DROP NOT NULL;

-- Миграция: проверочный запрос для DDL-заданий (вызовы функций и т.п.).
-- В шаблоне — с плейсхолдерами, в варианте — с подставленными значениями (generate_task).
ALTER TABLE task_templates        ADD COLUMN IF NOT EXISTS check_template TEXT;
ALTER TABLE student_task_variants ADD COLUMN IF NOT EXISTS check_sql      TEXT;

-- Миграция: начальный SQL для DDL-заданий (исходные таблицы и данные, задания на ALTER / INSERT / UPDATE).
ALTER TABLE task_templates        ADD COLUMN IF NOT EXISTS setup_template TEXT;
ALTER TABLE student_task_variants ADD COLUMN IF NOT EXISTS setup_sql      TEXT;

-- Миграция: подтип DDL-задания (только классификация, на проверку не влияет).
ALTER TABLE task_template_meta ADD COLUMN IF NOT EXISTS ddl_kind TEXT;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'task_template_meta_ddl_kind_check') THEN
        ALTER TABLE task_template_meta ADD CONSTRAINT task_template_meta_ddl_kind_check
            CHECK (ddl_kind IN ('tables', 'alter', 'views', 'functions'));
    END IF;
END $$;
UPDATE task_template_meta m SET ddl_kind = 'tables'
FROM task_templates t
WHERE t.id = m.template_id AND t.task_type = 'DDL' AND m.ddl_kind IS NULL;



-- Нормализация ответа для заданий типа VALUE:
-- обрезка пробелов, схлопывание внутренних пробелов, нижний регистр;
-- числа приводятся к каноническому виду (35 = 35.0 = 35,0 = +35).
CREATE OR REPLACE FUNCTION normalize_answer(p_value text)
RETURNS text AS $$
DECLARE
    v text;
BEGIN
    IF p_value IS NULL THEN
        RETURN NULL;
    END IF;

    v := lower(regexp_replace(btrim(p_value), '\s+', ' ', 'g'));

    IF v ~ '^[+-]?\d+([.,]\d+)?$' THEN
        RETURN trim_scale(replace(v, ',', '.')::numeric)::text;
    END IF;

    RETURN v;
END;
$$ LANGUAGE plpgsql IMMUTABLE;



-- Подготовка SELECT-запроса к оборачиванию в подзапрос FROM (...) t:
-- убираем завершающие ';' и пробелы, добавляем перевод строки в конце,
-- чтобы строчный комментарий (--) в последней строке не «съел» закрывающую скобку.
CREATE OR REPLACE FUNCTION prepare_subquery(p_query text)
RETURNS text AS $$
BEGIN
    RETURN regexp_replace(p_query, '[\s;]+$', '') || E'\n';
END;
$$ LANGUAGE plpgsql IMMUTABLE;



CREATE OR REPLACE FUNCTION check_task(
    p_student_isu bigint,
    p_template_id bigint,
    p_query       text
)
RETURNS TABLE (
    status    text,
    error_msg text
) AS $$
DECLARE
    v_user_id           bigint;
    v_solution          text;
    v_is_passed         boolean;
    v_attempt_num       smallint;
    v_max_attempts      smallint;
    v_status            text;
    v_error_msg         text;
    v_task_type         text;
    v_student_sql       text;   -- запрос студента, подготовленный для подзапроса
    v_solution_sql      text;   -- эталон, подготовленный для подзапроса
    -- «Отпечаток» результата запроса: md5 от отсортированного набора строк,
    -- каждая строка — JSON с ключами по алфавиту. Порядок строк и столбцов не важен,
    -- дубликаты и имена столбцов учитываются. Незначащие нули у чисел убираются
    -- (90.0 = 90, 12.30 = 12.3). %s — текст запроса.
    v_hash_tpl          text := $q$
                SELECT md5(string_agg(norm::text, ',' ORDER BY norm::text))
                FROM (
                    SELECT (
                        SELECT jsonb_object_agg(key,
                                   CASE WHEN jsonb_typeof(value) = 'number'
                                        THEN to_jsonb(trim_scale((value #>> '{}')::numeric))
                                        ELSE value END
                                   ORDER BY key)
                        FROM jsonb_each(row_to_json(t)::jsonb)
                    ) AS norm
                    FROM (%s) t
                ) sub
            $q$;
    -- DML
    v_student_hash      text;
    v_solution_hash     text;
    -- DDL
    v_student_schema    text;
    v_solution_schema   text;
    v_old_search_path   text;
    v_expected_tables   text;
    v_tables_differ     boolean;
    v_diff_msg          text;
    v_ddl_done          boolean := false;  -- сравнение DDL действительно завершено (защита от поддельного NIR01)
    v_student_views     text[] := '{}';    -- результаты представлений студента: 'имя: хеш'
    v_solution_views    text[] := '{}';    -- результаты представлений эталона
    v_rel               record;
    v_check_sql         text;              -- проверочный запрос варианта (может быть NULL)
    v_student_check     text;              -- «отпечаток» результата проверочного запроса у студента
    v_solution_check    text;              -- то же у эталона
    v_student_check_err text;              -- текст ошибки, если проверочный запрос упал у студента
    v_missing_funcs     text;              -- функции/процедуры эталона, которых нет у студента
    v_setup_sql         text;              -- начальный SQL варианта (может быть NULL)
    v_student_data      text[] := '{}';    -- данные таблиц студента: 'имя: хеш' (только при начальном SQL)
    v_solution_data     text[] := '{}';    -- данные таблиц эталона
    v_struct_differ     boolean;           -- есть расхождения кроме данных таблиц
    v_data_tables       text;              -- таблицы, где не совпали данные
    v_forbidden         text[] := ARRAY['drop','delete','update','insert','truncate','alter','grant','revoke'];
    v_word              text;
    -- VALUE
    v_expected          text;
BEGIN
    -- 0. Получаем user_id по isu
    SELECT id INTO v_user_id
    FROM users
    WHERE isu = p_student_isu;

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Студент с ису = % не найден', p_student_isu;
    END IF;

    -- 1. Проверяем что задание сгенерировано, получаем solution, is_passed, task_type.
    --    FOR UPDATE: проверки одного студента по одному заданию идут по очереди
    --    (двойное нажатие, несколько вкладок). Иначе обе считают одинаковый номер попытки,
    --    и вторая падает на uq_student_attempt. Блокируется только строка этого варианта —
    --    другие студенты и задания не ждут. Вторая проверка увидит уже обновлённые
    --    is_passed и попытки первой.
    SELECT stv.solution, stv.is_passed, tt.task_type, NULLIF(btrim(stv.check_sql), ''),
           NULLIF(btrim(stv.setup_sql), '')
    INTO v_solution, v_is_passed, v_task_type, v_check_sql, v_setup_sql
    FROM student_task_variants stv
    JOIN task_templates tt ON tt.id = stv.template_id
    WHERE stv.student_id = v_user_id AND stv.template_id = p_template_id
    FOR UPDATE OF stv;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Задание не найдено для студента isu = % и шаблона id = %', p_student_isu, p_template_id;
    END IF;

    IF v_solution IS NULL THEN
        RAISE EXCEPTION 'Для задания id = % не задано эталонное решение', p_template_id;
    END IF;

    -- 2. Проверяем, не сдано ли уже задание
    IF v_is_passed THEN
        status    := 'error';
        error_msg := 'Задание уже сдано';
        RETURN NEXT;
        RETURN;
    END IF;

    -- 3. Считаем текущее кол-во попыток.
    --    Попытка — только проверка с результатом pass/fail. Записи с error
    --    (запрещённая команда, ошибка в запросе, таймаут) хранятся в истории
    --    с attempt_num = NULL и в счётчик не входят (MAX игнорирует NULL).
    SELECT COALESCE(MAX(attempt_num), 0) INTO v_attempt_num
    FROM student_task_attempts
    WHERE student_id = v_user_id AND template_id = p_template_id;

    -- 4. Проверяем лимит попыток
    SELECT max_attempts INTO v_max_attempts
    FROM task_template_meta
    WHERE template_id = p_template_id;

    IF v_attempt_num >= v_max_attempts THEN
        status    := 'error';
        error_msg := format('Превышено максимальное количество попыток (%s)', v_max_attempts);
        RETURN NEXT;
        RETURN;
    END IF;

    v_attempt_num := v_attempt_num + 1;

    -- 5. Проверяем запрос на запрещённые команды — только для DML.
    --    VALUE: ответ студента не выполняется.
    --    DDL: SQL студента выполняется под ролью nir_checker, которая может менять только
    --    объекты своей временной схемы, и всё сделанное откатывается — внутри своей схемы
    --    разрешено всё (ALTER, DROP, ON DELETE/ON UPDATE и т.д.).
    IF v_task_type = 'DML' THEN
        v_forbidden := array_append(v_forbidden, 'create');
    ELSE
        v_forbidden := ARRAY[]::text[];
    END IF;

    FOREACH v_word IN ARRAY v_forbidden LOOP
        IF lower(p_query) ~ ('\m' || v_word || '\M') THEN
            v_status    := 'error';
            v_error_msg := 'Запрос содержит запрещённую команду: ' || upper(v_word);

            -- ошибка — не попытка: attempt_num = NULL
            INSERT INTO student_task_attempts (student_id, template_id, attempt_num, query, status, error_msg)
            VALUES (v_user_id, p_template_id, NULL, p_query, v_status, v_error_msg);

            status    := v_status;
            error_msg := v_error_msg;
            RETURN NEXT;
            RETURN;
        END IF;
    END LOOP;

    -- 6. Ветка по типу задания
    v_student_sql  := prepare_subquery(p_query);
    v_solution_sql := prepare_subquery(v_solution);

    BEGIN
        IF v_task_type = 'DML' THEN

            -- Запрос студента — с правами роли-песочницы nir_checker (см. 04_checker_role.sql)
            v_student_hash := public.checker_scalar(format(v_hash_tpl, v_student_sql));

            -- Эталон — с обычными правами
            EXECUTE format(v_hash_tpl, v_solution_sql) INTO v_solution_hash;

            IF v_student_hash IS NOT DISTINCT FROM v_solution_hash THEN
                v_status    := 'pass';
                v_error_msg := NULL;
            ELSE
                v_status := 'fail';
                v_error_msg := 'Что-то не так, проверь ещё раз';
            END IF;

        ELSIF v_task_type = 'DDL' THEN

            -- Студент и эталон выполняются каждый в своей временной схеме,
            -- тексты запросов не меняются. Затем сравнивается содержимое схем.
            -- Студент выполняется первым и с правами роли nir_checker: создавать объекты
            -- он может только в своей схеме, а схемы эталона в этот момент ещё не существует
            -- (pg_catalog доступен на чтение всем — подсмотреть структуру эталона нельзя).
            -- В конце блок намеренно завершается исключением DDL_DONE (SQLSTATE NIR01):
            -- откатывается всё, что создали студент и эталон (в т.ч. объекты вне схем),
            -- а вычисленные значения переменных сохраняются.
            -- search_path на время выполнения: «временная схема, public».
            -- Новые объекты создаются в первой схеме (временной), а учебные таблицы из public
            -- доступны без указания схемы (FROM students). Писать в public песочница не может.
            v_student_schema  := 'chk_s_' || pg_backend_pid();
            v_solution_schema := 'chk_e_' || pg_backend_pid();
            v_old_search_path := current_setting('search_path');

            BEGIN
                -- Студент
                EXECUTE format('CREATE SCHEMA %I', v_student_schema);
                EXECUTE format('GRANT USAGE, CREATE ON SCHEMA %I TO nir_checker', v_student_schema);
                PERFORM set_config('search_path', quote_ident(v_student_schema) || ', public', true);

                -- Начальный SQL (исходные таблицы и данные) — через песочницу, чтобы таблицы
                -- принадлежали ей и студент мог их менять (ALTER, INSERT, UPDATE, ...)
                IF v_setup_sql IS NOT NULL THEN
                    BEGIN
                        PERFORM public.checker_exec(v_setup_sql);
                    EXCEPTION WHEN OTHERS THEN
                        RAISE EXCEPTION 'Ошибка в начальном SQL задания id = %: %', p_template_id, SQLERRM;
                    END;
                    PERFORM set_config('search_path', quote_ident(v_student_schema) || ', public', true);
                END IF;

                PERFORM public.checker_exec(p_query);

                -- Результаты представлений студента. Читаются через песочницу (функции внутри
                -- представления выполняются с правами читающего) и ДО создания схемы эталона —
                -- чтобы код студента не мог подсмотреть результат эталона.
                FOR v_rel IN
                    SELECT c.relname::text AS name
                    FROM pg_catalog.pg_class c
                    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                    WHERE n.nspname = v_student_schema AND c.relkind IN ('v', 'm')
                LOOP
                    v_student_views := v_student_views || (v_rel.name || ': ' || COALESCE(
                        public.checker_scalar(format(v_hash_tpl,
                            format('SELECT * FROM %I.%I', v_student_schema, v_rel.name))),
                        'нет строк'));
                END LOOP;

                -- Данные таблиц студента — только если есть начальный SQL (задания на изменение
                -- таблиц и данных). Сравнивается итоговое содержимое; порядок строк и столбцов
                -- не важен, вычисляемый (GENERATED) столбец не отличается от заполненного UPDATE.
                IF v_setup_sql IS NOT NULL THEN
                    FOR v_rel IN
                        SELECT c.relname::text AS name
                        FROM pg_catalog.pg_class c
                        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                        WHERE n.nspname = v_student_schema AND c.relkind IN ('r', 'p')
                    LOOP
                        v_student_data := v_student_data || (v_rel.name || ': ' || COALESCE(
                            public.checker_scalar(format(v_hash_tpl,
                                format('SELECT * FROM %I.%I', v_student_schema, v_rel.name))),
                            'нет строк'));
                    END LOOP;
                END IF;

                -- Проверочный запрос (вызовы функций и т.п.) в схеме студента — через песочницу
                -- и до создания схемы эталона. search_path выставляется заново: студент мог
                -- поменять его в своём запросе. Если запрос упал (функция студента выбросила
                -- ошибку) — это неверное решение (fail), а не ошибка запроса.
                IF v_check_sql IS NOT NULL THEN
                    PERFORM set_config('search_path', quote_ident(v_student_schema) || ', public', true);
                    BEGIN
                        v_student_check := COALESCE(
                            public.checker_scalar(format(v_hash_tpl, prepare_subquery(v_check_sql))),
                            'нет строк');
                    EXCEPTION WHEN OTHERS THEN
                        v_student_check_err := SQLERRM;
                        v_student_check     := 'ошибка';
                    END;
                END IF;

                -- Эталон
                PERFORM set_config('search_path', v_old_search_path, true);
                EXECUTE format('CREATE SCHEMA %I', v_solution_schema);
                -- По ALTER DEFAULT PRIVILEGES песочница получает доступ к новым схемам — к эталону закрываем
                EXECUTE format('REVOKE ALL ON SCHEMA %I FROM nir_checker', v_solution_schema);
                PERFORM set_config('search_path', quote_ident(v_solution_schema) || ', public', true);
                IF v_setup_sql IS NOT NULL THEN
                    BEGIN
                        EXECUTE v_setup_sql;
                    EXCEPTION WHEN OTHERS THEN
                        RAISE EXCEPTION 'Ошибка в начальном SQL задания id = %: %', p_template_id, SQLERRM;
                    END;
                    PERFORM set_config('search_path', quote_ident(v_solution_schema) || ', public', true);
                END IF;
                BEGIN
                    EXECUTE v_solution;
                EXCEPTION WHEN OTHERS THEN
                    RAISE EXCEPTION 'Ошибка в эталонном решении задания id = %: %', p_template_id, SQLERRM;
                END;

                PERFORM set_config('search_path', v_old_search_path, true);

                -- Результаты эталона считаются тоже через песочницу — чтобы условия были
                -- одинаковыми со студентом (current_user, права внутри функций и представлений).
                -- Код студента к этому моменту уже не выполняется, поэтому доступ к схеме
                -- эталона ему ничего не даёт.
                EXECUTE format('GRANT USAGE ON SCHEMA %I TO nir_checker', v_solution_schema);
                -- Таблицы студента принадлежат песочнице; у эталона даём те же права
                -- (функция может писать в свою таблицу)
                EXECUTE format('GRANT ALL ON ALL TABLES IN SCHEMA %I TO nir_checker', v_solution_schema);
                EXECUTE format('GRANT ALL ON ALL SEQUENCES IN SCHEMA %I TO nir_checker', v_solution_schema);

                -- Результаты представлений эталона
                FOR v_rel IN
                    SELECT c.relname::text AS name
                    FROM pg_catalog.pg_class c
                    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                    WHERE n.nspname = v_solution_schema AND c.relkind IN ('v', 'm')
                LOOP
                    v_solution_views := v_solution_views || (v_rel.name || ': ' || COALESCE(
                        public.checker_scalar(format(v_hash_tpl,
                            format('SELECT * FROM %I.%I', v_solution_schema, v_rel.name))),
                        'нет строк'));
                END LOOP;

                -- Данные таблиц эталона (только при начальном SQL)
                IF v_setup_sql IS NOT NULL THEN
                    FOR v_rel IN
                        SELECT c.relname::text AS name
                        FROM pg_catalog.pg_class c
                        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                        WHERE n.nspname = v_solution_schema AND c.relkind IN ('r', 'p')
                    LOOP
                        v_solution_data := v_solution_data || (v_rel.name || ': ' || COALESCE(
                            public.checker_scalar(format(v_hash_tpl,
                                format('SELECT * FROM %I.%I', v_solution_schema, v_rel.name))),
                            'нет строк'));
                    END LOOP;
                END IF;

                -- Проверочный запрос в схеме эталона
                IF v_check_sql IS NOT NULL THEN
                    PERFORM set_config('search_path', quote_ident(v_solution_schema) || ', public', true);
                    BEGIN
                        v_solution_check := COALESCE(
                            public.checker_scalar(format(v_hash_tpl, prepare_subquery(v_check_sql))),
                            'нет строк');
                    EXCEPTION WHEN OTHERS THEN
                        RAISE EXCEPTION 'Ошибка в проверочном запросе задания id = % (на эталоне): %', p_template_id, SQLERRM;
                    END;
                    PERFORM set_config('search_path', v_old_search_path, true);
                END IF;

                -- Таблицы и представления, которые должны быть по эталону
                SELECT string_agg(c.relname::text, ', ' ORDER BY c.relname)
                INTO v_expected_tables
                FROM pg_catalog.pg_class c
                JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                WHERE n.nspname = v_solution_schema AND c.relkind IN ('r', 'p', 'v', 'm');

                IF v_expected_tables IS NULL AND NOT EXISTS (
                    SELECT 1 FROM pg_catalog.pg_proc p
                    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                    WHERE n.nspname = v_solution_schema
                ) THEN
                    RAISE EXCEPTION 'Эталонное решение задания id = % не создаёт ни таблиц, ни представлений, ни функций', p_template_id;
                END IF;

                -- Описание объектов обеих схем в виде строк (имена схем и индексов не участвуют):
                --   таблица / представление / материализованное представление — имя;
                --   столбец      — таблица.столбец (тип NOT NULL), также для представлений;
                --   результат представления — имя: хеш результата SELECT * (см. v_hash_tpl);
                --   индекс       — таблица: PRIMARY KEY / UNIQUE / INDEX [USING метод] (столбцы) [WHERE ...];
                --   внешний ключ — таблица (столбцы) -> таблица (столбцы) [ON DELETE ...] [ON UPDATE ...];
                --   функция / процедура — имя(типы аргументов) → тип результата (тело, язык и имена
                --                  аргументов не сравниваются; лишние функции студента разрешены);
                --   результат проверочного запроса — хеш результата (см. v_hash_tpl);
                --   данные таблицы — имя: хеш SELECT * (только если у задания есть начальный SQL).
                -- Имена временных схем в типах (chk_s_N.orders / chk_e_N.orders) вырезаются.
                -- Сравнение через EXCEPT ALL: учитываются и дубликаты (например, два одинаковых индекса).
                WITH obj(sch, kind, descr) AS (
                    SELECT n.nspname::text,
                           CASE c.relkind WHEN 'v' THEN 'представление'
                                          WHEN 'm' THEN 'материализованное представление'
                                          ELSE 'таблица' END::text,
                           c.relname::text
                    FROM pg_catalog.pg_class c
                    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                    WHERE n.nspname IN (v_student_schema, v_solution_schema)
                      AND c.relkind IN ('r', 'p', 'v', 'm')

                    UNION ALL

                    SELECT v_student_schema, 'результат представления', x
                    FROM pg_catalog.unnest(v_student_views) x

                    UNION ALL

                    SELECT v_solution_schema, 'результат представления', x
                    FROM pg_catalog.unnest(v_solution_views) x

                    UNION ALL

                    SELECT n.nspname::text, 'столбец',
                           pg_catalog.format('%s.%s (%s%s)',
                               c.relname, a.attname,
                               pg_catalog.format_type(a.atttypid, a.atttypmod),
                               CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END)
                    FROM pg_catalog.pg_attribute a
                    JOIN pg_catalog.pg_class c     ON c.oid = a.attrelid
                    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
                    WHERE n.nspname IN (v_student_schema, v_solution_schema)
                      AND c.relkind IN ('r', 'p', 'v', 'm')
                      AND a.attnum > 0 AND NOT a.attisdropped

                    UNION ALL

                    SELECT n.nspname::text, 'индекс',
                           pg_catalog.format('%s: %s%s (%s)%s',
                               t.relname,
                               CASE WHEN i.indisprimary THEN 'PRIMARY KEY'
                                    WHEN i.indisunique  THEN 'UNIQUE'
                                    ELSE 'INDEX' END,
                               CASE WHEN am.amname <> 'btree' THEN ' USING ' || am.amname ELSE '' END,
                               (SELECT pg_catalog.string_agg(pg_catalog.pg_get_indexdef(i.indexrelid, k, true), ', ' ORDER BY k)
                                FROM pg_catalog.generate_series(1, i.indnkeyatts) k),
                               CASE WHEN i.indpred IS NOT NULL
                                    THEN ' WHERE ' || pg_catalog.pg_get_expr(i.indpred, i.indrelid, true)
                                    ELSE '' END)
                    FROM pg_catalog.pg_index i
                    JOIN pg_catalog.pg_class t     ON t.oid  = i.indrelid
                    JOIN pg_catalog.pg_class ic    ON ic.oid = i.indexrelid
                    JOIN pg_catalog.pg_am am       ON am.oid = ic.relam
                    JOIN pg_catalog.pg_namespace n ON n.oid  = t.relnamespace
                    WHERE n.nspname IN (v_student_schema, v_solution_schema)

                    UNION ALL

                    SELECT n.nspname::text, 'внешний ключ',
                           pg_catalog.format('%s (%s) -> %s (%s)%s%s',
                               t.relname, k.cols, rt.relname, rk.cols,
                               CASE con.confdeltype
                                    WHEN 'c' THEN ' ON DELETE CASCADE'
                                    WHEN 'n' THEN ' ON DELETE SET NULL'
                                    WHEN 'd' THEN ' ON DELETE SET DEFAULT'
                                    WHEN 'r' THEN ' ON DELETE RESTRICT'
                                    ELSE '' END,
                               CASE con.confupdtype
                                    WHEN 'c' THEN ' ON UPDATE CASCADE'
                                    WHEN 'n' THEN ' ON UPDATE SET NULL'
                                    WHEN 'd' THEN ' ON UPDATE SET DEFAULT'
                                    WHEN 'r' THEN ' ON UPDATE RESTRICT'
                                    ELSE '' END)
                    FROM pg_catalog.pg_constraint con
                    JOIN pg_catalog.pg_class t     ON t.oid  = con.conrelid
                    JOIN pg_catalog.pg_class rt    ON rt.oid = con.confrelid
                    JOIN pg_catalog.pg_namespace n ON n.oid  = t.relnamespace
                    CROSS JOIN LATERAL (
                        SELECT pg_catalog.string_agg(a.attname::text, ', ' ORDER BY u.ord)
                        FROM pg_catalog.unnest(con.conkey) WITH ORDINALITY u(attnum, ord)
                        JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = u.attnum
                    ) k(cols)
                    CROSS JOIN LATERAL (
                        SELECT pg_catalog.string_agg(a.attname::text, ', ' ORDER BY u.ord)
                        FROM pg_catalog.unnest(con.confkey) WITH ORDINALITY u(attnum, ord)
                        JOIN pg_catalog.pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = u.attnum
                    ) rk(cols)
                    WHERE n.nspname IN (v_student_schema, v_solution_schema)
                      AND con.contype = 'f'

                    UNION ALL

                    SELECT n.nspname::text,
                           CASE p.prokind WHEN 'p' THEN 'процедура' ELSE 'функция' END,
                           pg_catalog.format('%s(%s)%s',
                               p.proname,
                               pg_catalog.oidvectortypes(p.proargtypes),
                               CASE WHEN p.prokind = 'p' THEN ''
                                    ELSE ' → ' || pg_catalog.pg_get_function_result(p.oid) END)
                    FROM pg_catalog.pg_proc p
                    JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
                    WHERE n.nspname IN (v_student_schema, v_solution_schema)

                    UNION ALL

                    SELECT v_student_schema, 'результат проверочного запроса', v_student_check
                    WHERE v_check_sql IS NOT NULL

                    UNION ALL

                    SELECT v_solution_schema, 'результат проверочного запроса', v_solution_check
                    WHERE v_check_sql IS NOT NULL

                    UNION ALL

                    SELECT v_student_schema, 'данные таблицы', x FROM pg_catalog.unnest(v_student_data) x

                    UNION ALL

                    SELECT v_solution_schema, 'данные таблицы', x FROM pg_catalog.unnest(v_solution_data) x
                ),
                objn AS (
                    SELECT sch, kind, pg_catalog.regexp_replace(descr, 'chk_[se]_[0-9]+\.', '', 'g') AS descr
                    FROM obj
                ),
                missing AS (
                    SELECT kind, descr FROM objn WHERE sch = v_solution_schema
                    EXCEPT ALL
                    SELECT kind, descr FROM objn WHERE sch = v_student_schema
                ),
                extra AS (
                    SELECT kind, descr FROM objn WHERE sch = v_student_schema
                      AND kind NOT IN ('функция', 'процедура')   -- вспомогательные функции разрешены
                    EXCEPT ALL
                    SELECT kind, descr FROM objn WHERE sch = v_solution_schema
                )
                SELECT
                    pg_catalog.string_agg(msg, '; ' ORDER BY msg),
                    COALESCE(bool_or(kind IN ('таблица', 'представление', 'материализованное представление')), false),
                    pg_catalog.string_agg(CASE WHEN kind IN ('функция', 'процедура') AND msg LIKE 'отсутствует %'
                                               THEN kind || ' ' || descr END, '; ' ORDER BY descr),
                    COALESCE(bool_or(kind <> 'данные таблицы'), false),
                    pg_catalog.string_agg(DISTINCT CASE WHEN kind = 'данные таблицы'
                                                        THEN pg_catalog.split_part(descr, ':', 1) END, ', ')
                INTO v_diff_msg, v_tables_differ, v_missing_funcs, v_struct_differ, v_data_tables
                FROM (
                    SELECT kind, descr, 'отсутствует ' || kind || ' ' || descr AS msg FROM missing
                    UNION ALL
                    SELECT kind, descr,
                           CASE WHEN kind = 'таблица' THEN 'лишняя '
                                WHEN kind LIKE '%представление' THEN 'лишнее '
                                ELSE 'лишний ' END || kind || ' ' || descr
                    FROM extra
                ) diffs;

                IF v_tables_differ THEN
                    v_status    := 'fail';
                    v_error_msg := CASE
                        WHEN v_expected_tables IS NULL
                            THEN 'Таблицы и представления в этом задании создавать не нужно, проверь своё решение'
                        ELSE format('Набор таблиц и представлений не совпадает: ожидаются %s, проверь своё решение',
                                    v_expected_tables)
                    END;
                ELSIF v_missing_funcs IS NOT NULL THEN
                    v_status    := 'fail';
                    v_error_msg := format('Не найдена ожидаемая %s, проверь название и типы аргументов', v_missing_funcs);
                ELSIF v_student_check_err IS NOT NULL THEN
                    v_status    := 'fail';
                    v_error_msg := format('Функция завершилась ошибкой на проверочных данных: %s', v_student_check_err);
                ELSIF NOT v_struct_differ AND v_data_tables IS NOT NULL THEN
                    -- структура совпала, а данные — нет
                    v_status    := 'fail';
                    v_error_msg := format('Данные в таблице %s не совпадают с ожидаемыми, проверь своё решение', v_data_tables);
                ELSIF v_diff_msg IS NULL THEN
                    v_status    := 'pass';
                    v_error_msg := NULL;
                ELSE
                    v_status    := 'fail';
                    v_error_msg := 'Что-то не так, проверь ещё раз';
                END IF;

                -- Откатываем всё созданное (схемы, таблицы, search_path)
                v_ddl_done := true;
                RAISE EXCEPTION USING ERRCODE = 'NIR01', MESSAGE = 'DDL_DONE';
            EXCEPTION
                WHEN SQLSTATE 'NIR01' THEN
                    -- NIR01 мог выбросить и сам студент (RAISE в DO-блоке) — тогда это ошибка
                    IF NOT v_ddl_done THEN
                        RAISE EXCEPTION 'Запрос завершился ошибкой: %', SQLERRM;
                    END IF;
            END;

        ELSIF v_task_type = 'VALUE' THEN

            -- Эталон: если это запрос (SELECT/WITH) — берём первую ячейку результата,
            -- иначе эталон — само значение (плейсхолдеры уже подставлены generate_task)
            IF v_solution ~* '^\s*(select|with)\M' THEN
                EXECUTE format($q$
                    SELECT (SELECT value FROM json_each_text(row_to_json(t)) LIMIT 1)
                    FROM (%s) t
                    LIMIT 1
                $q$, v_solution_sql) INTO v_expected;

                IF v_expected IS NULL THEN
                    RAISE EXCEPTION 'Эталонный запрос задания id = % не вернул значения', p_template_id;
                END IF;
            ELSE
                v_expected := v_solution;
            END IF;

            IF normalize_answer(p_query) = normalize_answer(v_expected) THEN
                v_status    := 'pass';
                v_error_msg := NULL;
            ELSE
                v_status    := 'fail';
                v_error_msg := 'Неверный ответ, проверь ещё раз';
            END IF;

        END IF;

    EXCEPTION
        -- Сработал statement_timeout (его выставляет вызывающая сторона, см. README).
        -- WHEN OTHERS это исключение не ловит, поэтому обрабатываем отдельно.
        WHEN query_canceled THEN
            v_status    := 'error';
            v_error_msg := 'Превышено время выполнения запроса';
        WHEN OTHERS THEN
            -- всё, что успело создаться внутри блока, откатывается автоматически
            v_status    := 'error';
            v_error_msg := SQLERRM;
    END;

    -- 7. Если сдано — обновляем флаг
    IF v_status = 'pass' THEN
        UPDATE student_task_variants
        SET is_passed = TRUE
        WHERE student_id = v_user_id AND template_id = p_template_id;
    END IF;

    -- 8. Сохраняем попытку (ошибка — не попытка: attempt_num = NULL)
    INSERT INTO student_task_attempts (student_id, template_id, attempt_num, query, status, error_msg)
    VALUES (v_user_id, p_template_id,
            CASE WHEN v_status = 'error' THEN NULL ELSE v_attempt_num END,
            p_query, v_status, v_error_msg);

    -- 9. Возвращаем результат
    status    := v_status;
    error_msg := v_error_msg;
    RETURN NEXT;
END;
$$ LANGUAGE plpgsql;