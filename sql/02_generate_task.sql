CREATE OR REPLACE FUNCTION generate_task(
    p_student_isu bigint,
    p_template_id bigint
)
RETURNS TABLE (
    task_body text,
    task_variant jsonb
) AS $$
DECLARE
    v_template      task_templates%ROWTYPE;
    v_placeholders  RECORD;
    v_generated     jsonb := '{}'::jsonb;
    v_value         text;
    v_used_values   jsonb := '{}'::jsonb;
    v_source_used   text[];
    v_attempts      int;
    v_max_attempts  int;
    v_user_id       bigint;
    v_task_body     text;
    v_solution      text;
    v_check_sql     text;
    v_setup_sql     text;
BEGIN
    -- 0. Получаем user_id по isu
    SELECT id INTO v_user_id
    FROM users
    WHERE isu = p_student_isu;

    IF v_user_id IS NULL THEN
        RAISE EXCEPTION 'Студент с isu = % не найден', p_student_isu;
    END IF;

    -- 1. Проверяем, есть ли уже сгенерированное задание
    RETURN QUERY
    SELECT body, variant
    FROM student_task_variants
    WHERE student_id = v_user_id AND template_id = p_template_id;
    IF FOUND THEN
        RETURN;
    END IF;

    -- 2. Берём шаблон
    SELECT * INTO v_template
    FROM task_templates
    WHERE id = p_template_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Шаблон с id = % не найден', p_template_id;
    END IF;

    -- 3. Перебираем плейсхолдеры, встречающиеся в шаблоне
    FOR v_placeholders IN
        SELECT *
        FROM task_placeholders
        WHERE v_template.body_template LIKE '%{' || placeholder_name || '}%'
    LOOP
        v_attempts := 0;

        v_source_used := ARRAY(
            SELECT jsonb_array_elements_text(
                COALESCE(v_used_values -> v_placeholders.source_value, '[]'::jsonb)
            )
        );

        IF v_placeholders.source_type = 'table' THEN
            EXECUTE format('SELECT COUNT(*) FROM %I', v_placeholders.source_value)
            INTO v_max_attempts;
        ELSIF v_placeholders.source_type = 'list' THEN
            EXECUTE format(
                'SELECT jsonb_array_length(%L::jsonb)',
                v_placeholders.source_value
            ) INTO v_max_attempts;
        ELSE
            v_max_attempts := 1;
        END IF;

        -- 4. Выбираем значение по source_type
        IF v_placeholders.source_type = 'table' THEN
            LOOP
                v_attempts := v_attempts + 1;
                IF v_attempts > v_max_attempts THEN
                    RAISE EXCEPTION
                        'Не удалось подобрать уникальное значение для плейсхолдера "%" — недостаточно уникальных значений в таблице "%"',
                        v_placeholders.placeholder_name,
                        v_placeholders.source_value;
                END IF;

                EXECUTE format(
                    'SELECT %I FROM %I %s ORDER BY random() LIMIT 1',
                    v_placeholders.source_column,
                    v_placeholders.source_value,
                    CASE
                        WHEN v_placeholders.source_filter IS NOT NULL
                        THEN 'WHERE ' || v_placeholders.source_filter
                        ELSE ''
                    END
                ) INTO v_value;

                EXIT WHEN NOT v_placeholders.unique_within_task
                         OR NOT (v_value = ANY(v_source_used));
            END LOOP;

        ELSIF v_placeholders.source_type = 'list' THEN
            LOOP
                v_attempts := v_attempts + 1;
                IF v_attempts > v_max_attempts THEN
                    RAISE EXCEPTION
                        'Не удалось подобрать уникальное значение для плейсхолдера "%" — недостаточно уникальных значений в списке',
                        v_placeholders.placeholder_name;
                END IF;

                EXECUTE format(
                    'SELECT elem FROM jsonb_array_elements_text(%L::jsonb) AS elem ORDER BY random() LIMIT 1',
                    v_placeholders.source_value
                ) INTO v_value;

                EXIT WHEN NOT v_placeholders.unique_within_task
                         OR NOT (v_value = ANY(v_source_used));
            END LOOP;

        ELSIF v_placeholders.source_type = 'sql' THEN
            EXECUTE v_placeholders.source_value INTO v_value;
            IF v_value IS NULL THEN
                RAISE EXCEPTION
                    'Плейсхолдер "%" вернул NULL — проверь SQL запрос в source_value',
                    v_placeholders.placeholder_name;
            END IF;

        ELSE
            RAISE EXCEPTION 'Неизвестный source_type: %', v_placeholders.source_type;
        END IF;

        -- 5. Обновляем использованные значения per-source
        IF v_placeholders.unique_within_task THEN
            v_used_values := jsonb_set(
                v_used_values,
                ARRAY[v_placeholders.source_value],
                COALESCE(v_used_values -> v_placeholders.source_value, '[]'::jsonb)
                    || jsonb_build_array(v_value)
            );
        END IF;

        -- 6. Добавляем в результирующий JSON
        v_generated := v_generated || jsonb_build_object(v_placeholders.placeholder_name, v_value);
    END LOOP;

    -- 7. Подставляем значения в тело задания
    v_task_body := v_template.body_template;
    FOR v_placeholders IN SELECT * FROM jsonb_each_text(v_generated)
    LOOP
        v_task_body := replace(v_task_body, '{' || v_placeholders.key || '}', v_placeholders.value);
    END LOOP;

    -- 8. Подставляем значения в эталонное решение
    v_solution := v_template.solution_template;
    IF v_solution IS NOT NULL THEN
        FOR v_placeholders IN SELECT * FROM jsonb_each_text(v_generated)
        LOOP
            v_solution := replace(v_solution, '{' || v_placeholders.key || '}', v_placeholders.value);
        END LOOP;
    END IF;

    -- 8a. Подставляем значения в проверочный запрос (DDL: вызовы функций и т.п.)
    v_check_sql := v_template.check_template;
    IF v_check_sql IS NOT NULL THEN
        FOR v_placeholders IN SELECT * FROM jsonb_each_text(v_generated)
        LOOP
            v_check_sql := replace(v_check_sql, '{' || v_placeholders.key || '}', v_placeholders.value);
        END LOOP;
    END IF;

    -- 8b. Подставляем значения в начальный SQL (DDL: исходные таблицы и данные)
    v_setup_sql := v_template.setup_template;
    IF v_setup_sql IS NOT NULL THEN
        FOR v_placeholders IN SELECT * FROM jsonb_each_text(v_generated)
        LOOP
            v_setup_sql := replace(v_setup_sql, '{' || v_placeholders.key || '}', v_placeholders.value);
        END LOOP;
    END IF;

    -- 9. Сохраняем
    INSERT INTO student_task_variants (student_id, template_id, variant, body, solution, check_sql, setup_sql)
    VALUES (v_user_id, p_template_id, v_generated, v_task_body, v_solution, v_check_sql, v_setup_sql)
    ON CONFLICT (student_id, template_id) DO NOTHING;

    -- 10. Возвращаем сохранённый вариант, а не только что сгенерированный.
    --     При одновременных вызовах (двойное нажатие) вставку делает только первый,
    --     остальные ждут его COMMIT и попадают в DO NOTHING — их вариант не сохранён.
    --     Этот SELECT — новый оператор, в READ COMMITTED он видит вариант первого вызова.
    RETURN QUERY
    SELECT body, variant
    FROM student_task_variants
    WHERE student_id = v_user_id AND template_id = p_template_id;
END;
$$ LANGUAGE plpgsql;