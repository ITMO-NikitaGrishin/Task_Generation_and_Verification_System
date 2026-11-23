import { NextResponse } from "next/server";
import { pool } from "@/lib/db";

/** Попытки: student_task_attempts по (student_id, template_id). */

async function listAnswers(filter: string) {
  let passedClause = "";
  const values: (number | boolean)[] = [];
  let p = 1;
  if (filter === "passed") {
    passedClause = " WHERE stv.is_passed = $" + p;
    values.push(true);
    p++;
  } else if (filter === "failed") {
    passedClause = " WHERE stv.is_passed = $" + p;
    values.push(false);
    p++;
  } else if (filter !== "all") {
    return null;
  }

  const { rows } = await pool.query(
    `SELECT
      stv.id,
      stv.student_id,
      stv.template_id,
      stv.body,
      stv.is_passed,
      stv.created_at,
      stv.variant,
      u.name AS student_name,
      u.isu AS student_isu,
      t.title AS template_title,
      COALESCE((
        SELECT COUNT(sta.attempt_num)::int  -- только попытки; ошибки (attempt_num = NULL) не считаются
        FROM student_task_attempts sta
        WHERE sta.student_id = stv.student_id
          AND sta.template_id = stv.template_id
      ), 0) AS attempts_total
    FROM student_task_variants stv
    LEFT JOIN users u ON u.id = stv.student_id
    LEFT JOIN task_templates t ON t.id = stv.template_id
    ${passedClause}
    ORDER BY stv.created_at DESC NULLS LAST, stv.id DESC`,
    values,
  );
  return rows;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const filter = searchParams.get("filter") ?? "all";
  if (filter !== "all" && filter !== "passed" && filter !== "failed") {
    return NextResponse.json({ error: "filter: all | passed | failed" }, { status: 400 });
  }

  try {
    const rows = await listAnswers(filter);
    if (rows === null) {
      return NextResponse.json({ error: "filter: all | passed | failed" }, { status: 400 });
    }
    return NextResponse.json(rows);
  } catch (e) {
    console.error(e);
    const code = (e as { code?: string })?.code;
    const msg = e instanceof Error ? e.message : "";
    if (code === "42P01" || msg.includes("student_task_attempts")) {
      return NextResponse.json(
        {
          error:
            "Таблица student_task_attempts не найдена или не совпадает схема (нужны student_id, template_id, attempt_num, status).",
        },
        { status: 500 },
      );
    }
    return NextResponse.json({ error: "Ошибка БД" }, { status: 500 });
  }
}
