-- Роль-«песочница» для выполнения SQL студентов внутри check_task.
--
-- nir_checker — одна служебная роль на всю систему (НЕ учётка студента):
--   * NOLOGIN — подключиться под ней нельзя; её права действуют только внутри
--     функций checker_exec / checker_scalar, пока выполняется SQL студента;
--   * читает все таблицы, в том числе созданные позже, КРОМЕ служебных таблиц системы
--     (там эталонные решения и попытки студентов);
--   * ничего не может создавать или изменять вне своей временной схемы
--     (права на временную схему check_task выдаёт сам на время проверки).
--
-- Скрипт идемпотентный, выполнять ПОСЛЕ 01–03 под тем же пользователем,
-- который создаёт таблицы (ALTER DEFAULT PRIVILEGES действует на объекты этого пользователя).


-- 1. Роль
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'nir_checker') THEN
        CREATE ROLE nir_checker NOLOGIN;
    END IF;
END $$;


-- 2. Чтение всех существующих таблиц во всех пользовательских схемах
DO $$
DECLARE
    v_schema text;
BEGIN
    FOR v_schema IN
        SELECT nspname FROM pg_namespace
        WHERE nspname NOT LIKE 'pg\_%'
          AND nspname NOT LIKE 'chk\_%'
          AND nspname <> 'information_schema'
    LOOP
        EXECUTE format('GRANT USAGE ON SCHEMA %I TO nir_checker', v_schema);
        EXECUTE format('GRANT SELECT ON ALL TABLES IN SCHEMA %I TO nir_checker', v_schema);
    END LOOP;
END $$;


-- 3. Чтение таблиц и схем, которые будут созданы в будущем
ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES  TO nir_checker;
ALTER DEFAULT PRIVILEGES GRANT USAGE  ON SCHEMAS TO nir_checker;


-- 4. Служебные таблицы системы — закрыты.
--    При добавлении новой служебной таблицы добавьте её сюда и в конец 01_tables_and_data.sql.
REVOKE ALL ON
    users,
    task_templates,
    task_template_meta,
    task_placeholders,
    student_task_variants,
    student_task_attempts
FROM nir_checker;


-- 5. Функции, которые выполняют SQL от имени nir_checker.
--    SECURITY DEFINER + владелец nir_checker: код выполняется с правами nir_checker,
--    а SET ROLE / RESET ROLE внутри SECURITY DEFINER запрещены — «выйти» из роли нельзя.
--    search_path не фиксируется: его выставляет check_task перед вызовом.

-- Выполнить произвольный SQL (DDL студента)
CREATE OR REPLACE FUNCTION checker_exec(p_sql text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER AS $$
BEGIN
    EXECUTE p_sql;
END;
$$;

-- Выполнить запрос и вернуть одно значение (хеш результата DML студента)
CREATE OR REPLACE FUNCTION checker_scalar(p_sql text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
    v_result text;
BEGIN
    EXECUTE p_sql INTO v_result;
    RETURN v_result;
END;
$$;

ALTER FUNCTION checker_exec(text)   OWNER TO nir_checker;
ALTER FUNCTION checker_scalar(text) OWNER TO nir_checker;

-- Вызывать их может только владелец БД / суперпользователь (то есть check_task),
-- но не PUBLIC. Если API подключается не суперпользователем — выдайте EXECUTE его роли.
REVOKE EXECUTE ON FUNCTION checker_exec(text)   FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION checker_scalar(text) FROM PUBLIC;
