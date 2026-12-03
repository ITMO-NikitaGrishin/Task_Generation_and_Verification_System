import { NextResponse } from "next/server";
import { errorResponse, positiveInt, runInTransaction, withTiming } from "@/lib/studentCall";

export const dynamic = "force-dynamic";

type TemplateRow = {
  id: string;
  title: string;
  task_type: string;
  topic: string | null;
  difficulty: number | null;
  max_attempts: number | null;
  generated: boolean;
  is_passed: boolean;
  attempts_used: number;
};

/**
 * Список заданий для студента: GET /api/student/templates?isu=100
 * Без isu — только каталог заданий. С isu — ещё и прогресс этого студента:
 * выдано ли задание, сдано ли, сколько попыток использовано
 * (ошибки в SQL попытками не считаются — как в check_task).
 * Условие и эталон здесь не отдаются: условие студент получает через generate.
 */
export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get("isu");
  const isu = raw === null || raw === "" ? null : positiveInt(raw);
  if (raw !== null && raw !== "" && isu === null) {
    return NextResponse.json({ error: "isu — целое положительное число" }, { status: 400 });
  }

  try {
    const { result, poolMs, dbMs } = await runInTransaction(async (c) => {
      let student: { id: string; isu: string; name: string } | null = null;
      if (isu !== null) {
        const u = await c.query("SELECT id, isu, name FROM users WHERE isu = $1", [isu]);
        if (u.rowCount === 0) return { notFound: true as const };
        student = u.rows[0];
      }
      const { rows } = await c.query<TemplateRow>(
        `SELECT t.id, t.title, t.task_type, m.topic, m.difficulty, m.max_attempts,
                v.id IS NOT NULL                AS generated,
                COALESCE(v.is_passed, false)    AS is_passed,
                COALESCE(a.used, 0)::int        AS attempts_used
         FROM task_templates t
         LEFT JOIN task_template_meta m ON m.template_id = t.id
         LEFT JOIN student_task_variants v ON v.template_id = t.id AND v.student_id = $1
         LEFT JOIN LATERAL (
             SELECT count(attempt_num) AS used
             FROM student_task_attempts
             WHERE student_id = $1 AND template_id = t.id
         ) a ON $1::bigint IS NOT NULL
         ORDER BY t.id`,
        [student?.id ?? null],
      );
      return { student, rows };
    });

    if ("notFound" in result) {
      return NextResponse.json({ error: `Студент с ИСУ ${isu} не найден` }, { status: 404 });
    }
    const { student, rows } = result;
    return withTiming(
      NextResponse.json({
        student: student ? { isu: Number(student.isu), name: student.name } : null,
        templates: rows.map((r) => ({
          id: Number(r.id),
          title: r.title,
          task_type: r.task_type,
          topic: r.topic,
          difficulty: r.difficulty,
          max_attempts: r.max_attempts,
          ...(student
            ? { status: r.is_passed ? "passed" : r.generated ? "issued" : "new", attempts_used: r.attempts_used }
            : {}),
        })),
      }),
      poolMs,
      dbMs,
    );
  } catch (e) {
    return errorResponse(e);
  }
}
