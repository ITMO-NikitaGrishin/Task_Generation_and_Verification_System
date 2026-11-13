CREATE OR REPLACE FUNCTION replace_table_name(
    p_query      text,
    p_old_name   text,
    p_new_name   text
)
RETURNS text AS $$
DECLARE
    v_result text;
    v_suffix text;
BEGIN
    -- Извлекаем суффикс который мы добавляем к имени таблицы
    -- например из 'products_100' извлекаем '_100'
    v_suffix := substring(p_new_name FROM length(p_old_name) + 1);

    v_result := p_query;

    -- Заменяем имя таблицы
    v_result := regexp_replace(
        v_result,
        '(?i)\m' || p_old_name || '\M',
        p_new_name,
        'g'
    );

    -- Переименовываем индексы — ищем слово после INDEX и добавляем суффикс
    v_result := regexp_replace(
        v_result,
        '(?i)(CREATE\s+INDEX\s+)(\w+)',
        '\1\2' || v_suffix,
        'g'
    );

    RETURN v_result;
END;
$$ LANGUAGE plpgsql IMMUTABLE;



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
    -- DML
    v_student_hash      text;
    v_solution_hash     text;
    v_student_count     bigint;
    v_solution_count    bigint;
    v_student_cols      text;
    v_solution_cols     text;
    -- DDL
    v_table_name        text;
    v_student_table     text;
    v_solution_table    text;
    v_student_query     text;
    v_solution_query    text;
    v_diff_cols         text;
    v_diff_indexes      text;
    v_diff_msg          text;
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

    -- 1. Проверяем что задание сгенерировано, получаем solution, is_passed, task_type
    SELECT stv.solution, stv.is_passed, tt.task_type
    INTO v_solution, v_is_passed, v_task_type
    FROM student_task_variants stv
    JOIN task_templates tt ON tt.id = stv.template_id
    WHERE stv.student_id = v_user_id AND stv.template_id = p_template_id;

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

    -- 3. Считаем текущее кол-во попыток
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

    -- 5. Проверяем запрос на запрещённые команды
    --    (для VALUE ответ студента не выполняется, проверка не нужна)
    IF v_task_type = 'DML' THEN
        v_forbidden := array_append(v_forbidden, 'create');
    ELSIF v_task_type = 'VALUE' THEN
        v_forbidden := ARRAY[]::text[];
    END IF;

    FOREACH v_word IN ARRAY v_forbidden LOOP
        IF lower(p_query) ~ ('\m' || v_word || '\M') THEN
            v_status    := 'error';
            v_error_msg := 'Запрос содержит запрещённую команду: ' || upper(v_word);

            INSERT INTO student_task_attempts (student_id, template_id, attempt_num, query, status, error_msg)
            VALUES (v_user_id, p_template_id, v_attempt_num, p_query, v_status, v_error_msg);

            status    := v_status;
            error_msg := v_error_msg;
            RETURN NEXT;
            RETURN;
        END IF;
    END LOOP;

    -- 6. Ветка по типу задания
    BEGIN
        IF v_task_type = 'DML' THEN

            EXECUTE format($q$
                SELECT md5(string_agg(norm::text, ',' ORDER BY norm::text))
                FROM (
                    SELECT (
                        SELECT jsonb_object_agg(key, value ORDER BY key)
                        FROM jsonb_each(row_to_json(t)::jsonb)
                    ) AS norm
                    FROM (%s) t
                ) sub
            $q$, p_query) INTO v_student_hash;

            EXECUTE format($q$
                SELECT md5(string_agg(norm::text, ',' ORDER BY norm::text))
                FROM (
                    SELECT (
                        SELECT jsonb_object_agg(key, value ORDER BY key)
                        FROM jsonb_each(row_to_json(t)::jsonb)
                    ) AS norm
                    FROM (%s) t
                ) sub
            $q$, v_solution) INTO v_solution_hash;

            IF v_student_hash IS NOT DISTINCT FROM v_solution_hash THEN
                v_status    := 'pass';
                v_error_msg := NULL;
            ELSE
                v_status := 'fail';

                EXECUTE format('SELECT COUNT(*) FROM (%s) t', p_query)
                INTO v_student_count;

                EXECUTE format('SELECT COUNT(*) FROM (%s) t', v_solution)
                INTO v_solution_count;

                EXECUTE format($q$
                    SELECT string_agg(key, ', ' ORDER BY key)
                    FROM (SELECT * FROM (%s) t LIMIT 1) r,
                    jsonb_each(row_to_json(r)::jsonb)
                $q$, p_query) INTO v_student_cols;

                EXECUTE format($q$
                    SELECT string_agg(key, ', ' ORDER BY key)
                    FROM (SELECT * FROM (%s) t LIMIT 1) r,
                    jsonb_each(row_to_json(r)::jsonb)
                $q$, v_solution) INTO v_solution_cols;

                v_error_msg := 'Что-то не так, проверь ещё раз';
            END IF;

        ELSIF v_task_type = 'DDL' THEN

            SELECT (regexp_matches(v_solution, '(?i)CREATE\s+TABLE\s+(\w+)'))[1]
            INTO v_table_name;

            IF v_table_name IS NULL THEN
                RAISE EXCEPTION 'Не удалось извлечь имя таблицы из эталонного решения';
            END IF;

            v_student_table  := v_table_name || '_' || p_student_isu;
            v_solution_table := v_table_name || '_solution_' || p_template_id;

            IF NOT (lower(p_query) ~ ('create\s+table\s+' || lower(v_table_name) || '\M')) THEN
                v_status    := 'fail';
                v_error_msg := format(
                    'Название таблицы не совпадает: ожидается %s, проверь своё решение',
                    v_table_name
                );

                INSERT INTO student_task_attempts (student_id, template_id, attempt_num, query, status, error_msg)
                VALUES (v_user_id, p_template_id, v_attempt_num, p_query, v_status, v_error_msg);

                status    := v_status;
                error_msg := v_error_msg;
                RETURN NEXT;
                RETURN;
            END IF;

            v_student_query  := replace_table_name(p_query,    v_table_name, v_student_table);
            v_solution_query := replace_table_name(v_solution, v_table_name, v_solution_table);

            BEGIN
                EXECUTE v_student_query;
                EXECUTE v_solution_query;

                -- Сравниваем столбцы с учётом типа, длины, точности и NOT NULL
                -- Убран фильтр table_schema — схема может быть не public
                SELECT string_agg(diff_msg, '; ')
                INTO v_diff_cols
                FROM (
                    SELECT format(
                        'отсутствует столбец "%s" (%s%s)',
                        column_name,
                        CASE
                            WHEN character_maximum_length IS NOT NULL
                                THEN data_type || '(' || character_maximum_length || ')'
                            WHEN numeric_precision IS NOT NULL AND numeric_scale IS NOT NULL
                                THEN data_type || '(' || numeric_precision || ',' || numeric_scale || ')'
                            ELSE data_type
                        END,
                        CASE WHEN is_nullable = 'NO' THEN ' NOT NULL' ELSE '' END
                    ) AS diff_msg
                    FROM information_schema.columns
                    WHERE table_name = v_solution_table
                    EXCEPT
                    SELECT format(
                        'отсутствует столбец "%s" (%s%s)',
                        column_name,
                        CASE
                            WHEN character_maximum_length IS NOT NULL
                                THEN data_type || '(' || character_maximum_length || ')'
                            WHEN numeric_precision IS NOT NULL AND numeric_scale IS NOT NULL
                                THEN data_type || '(' || numeric_precision || ',' || numeric_scale || ')'
                            ELSE data_type
                        END,
                        CASE WHEN is_nullable = 'NO' THEN ' NOT NULL' ELSE '' END
                    )
                    FROM information_schema.columns
                    WHERE table_name = v_student_table

                    UNION ALL

                    SELECT format(
                        'лишний столбец "%s" (%s%s)',
                        column_name,
                        CASE
                            WHEN character_maximum_length IS NOT NULL
                                THEN data_type || '(' || character_maximum_length || ')'
                            WHEN numeric_precision IS NOT NULL AND numeric_scale IS NOT NULL
                                THEN data_type || '(' || numeric_precision || ',' || numeric_scale || ')'
                            ELSE data_type
                        END,
                        CASE WHEN is_nullable = 'NO' THEN ' NOT NULL' ELSE '' END
                    ) AS diff_msg
                    FROM information_schema.columns
                    WHERE table_name = v_student_table
                    EXCEPT
                    SELECT format(
                        'лишний столбец "%s" (%s%s)',
                        column_name,
                        CASE
                            WHEN character_maximum_length IS NOT NULL
                                THEN data_type || '(' || character_maximum_length || ')'
                            WHEN numeric_precision IS NOT NULL AND numeric_scale IS NOT NULL
                                THEN data_type || '(' || numeric_precision || ',' || numeric_scale || ')'
                            ELSE data_type
                        END,
                        CASE WHEN is_nullable = 'NO' THEN ' NOT NULL' ELSE '' END
                    )
                    FROM information_schema.columns
                    WHERE table_name = v_solution_table
                ) diffs;

                -- Сравниваем индексы
                -- Нормализация: убираем имя схемы и имена таблиц через regexp_replace
                SELECT string_agg(diff_msg, '; ')
                INTO v_diff_indexes
                FROM (
                    SELECT format('отсутствует индекс: %s',
                        regexp_replace(
                            regexp_replace(
                                regexp_replace(indexdef, '\S+\.' || v_solution_table, 'table', 'g'),
                            v_solution_table, 'table', 'g'),
                        v_student_table, 'table', 'g')
                    ) AS diff_msg
                    FROM pg_indexes
                    WHERE tablename = v_solution_table
                    EXCEPT
                    SELECT format('отсутствует индекс: %s',
                        regexp_replace(
                            regexp_replace(
                                regexp_replace(indexdef, '\S+\.' || v_student_table, 'table', 'g'),
                            v_solution_table, 'table', 'g'),
                        v_student_table, 'table', 'g')
                    )
                    FROM pg_indexes
                    WHERE tablename = v_student_table

                    UNION ALL

                    SELECT format('лишний индекс: %s',
                        regexp_replace(
                            regexp_replace(
                                regexp_replace(indexdef, '\S+\.' || v_student_table, 'table', 'g'),
                            v_student_table, 'table', 'g'),
                        v_solution_table, 'table', 'g')
                    ) AS diff_msg
                    FROM pg_indexes
                    WHERE tablename = v_student_table
                    EXCEPT
                    SELECT format('лишний индекс: %s',
                        regexp_replace(
                            regexp_replace(
                                regexp_replace(indexdef, '\S+\.' || v_solution_table, 'table', 'g'),
                            v_student_table, 'table', 'g'),
                        v_solution_table, 'table', 'g')
                    )
                    FROM pg_indexes
                    WHERE tablename = v_solution_table
                ) diffs;

                v_diff_msg := CASE
                    WHEN v_diff_cols IS NOT NULL AND v_diff_indexes IS NOT NULL
                        THEN v_diff_cols || '; ' || v_diff_indexes
                    WHEN v_diff_cols IS NOT NULL
                        THEN v_diff_cols
                    WHEN v_diff_indexes IS NOT NULL
                        THEN v_diff_indexes
                    ELSE NULL
                END;

                IF v_diff_msg IS NULL THEN
                    v_status    := 'pass';
                    v_error_msg := NULL;
                ELSE
                    v_status    := 'fail';
                    v_error_msg := 'Что-то не так, проверь ещё раз';
                END IF;

            EXCEPTION WHEN OTHERS THEN
                v_status    := 'error';
                v_error_msg := SQLERRM;
            END;

            EXECUTE format('DROP TABLE IF EXISTS %I', v_student_table);
            EXECUTE format('DROP TABLE IF EXISTS %I', v_solution_table);

        ELSIF v_task_type = 'VALUE' THEN

            -- Эталон: если это запрос (SELECT/WITH) — берём первую ячейку результата,
            -- иначе эталон — само значение (плейсхолдеры уже подставлены generate_task)
            IF v_solution ~* '^\s*(select|with)\M' THEN
                EXECUTE format($q$
                    SELECT (SELECT value FROM json_each_text(row_to_json(t)) LIMIT 1)
                    FROM (%s) t
                    LIMIT 1
                $q$, v_solution) INTO v_expected;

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

    EXCEPTION WHEN OTHERS THEN
        IF v_student_table IS NOT NULL THEN
            EXECUTE format('DROP TABLE IF EXISTS %I', v_student_table);
        END IF;
        IF v_solution_table IS NOT NULL THEN
            EXECUTE format('DROP TABLE IF EXISTS %I', v_solution_table);
        END IF;

        v_status    := 'error';
        v_error_msg := SQLERRM;
    END;

    -- 7. Если сдано — обновляем флаг
    IF v_status = 'pass' THEN
        UPDATE student_task_variants
        SET is_passed = TRUE
        WHERE student_id = v_user_id AND template_id = p_template_id;
    END IF;

    -- 8. Сохраняем попытку
    INSERT INTO student_task_attempts (student_id, template_id, attempt_num, query, status, error_msg)
    VALUES (v_user_id, p_template_id, v_attempt_num, p_query, v_status, v_error_msg);

    -- 9. Возвращаем результат
    status    := v_status;
    error_msg := v_error_msg;
    RETURN NEXT;
END;
$$ LANGUAGE plpgsql;