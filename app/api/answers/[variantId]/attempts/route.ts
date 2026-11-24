import { NextResponse } from "next/server";
import { pool } from "@/lib/db";

type Ctx = { params: { variantId: string } };

export async function GET(_request: Request, context: Ctx) {
  const { variantId } = context.params;
  const vid = Number(variantId);
  if (!Number.isFinite(vid)) {
    return NextResponse.json({ error: "Некорректный id варианта" }, { status: 400 });
  }

  try {
    const { rows: variants } = await pool.query(
      `SELECT
        stv.id,
        stv.student_id,
        stv.template_id,
        stv.body,
        stv.solution,
        stv.check_sql,
        stv.setup_sql,
        stv.variant,
        stv.is_passed,
        stv.created_at,
        u.name AS student_name,
        u.isu AS student_isu,
        t.title AS template_title
      FROM student_task_variants stv
      LEFT JOIN users u ON u.id = stv.student_id
      LEFT JOIN task_templates t ON t.id = stv.template_id
      WHERE stv.id = $1`,
      [vid],
    );
    if (variants.length === 0) {
      return NextResponse.json({ error: "Вариант не найден" }, { status: 404 });
    }

    const v = variants[0] as {
      student_id: string | null;
      template_id: string;
    };
    const sid = v.student_id != null ? Number(v.student_id) : NaN;
    const tid = Number(v.template_id);
    if (!Number.isFinite(sid) || !Number.isFinite(tid)) {
      return NextResponse.json(
        { error: "У варианта не заданы student_id или template_id" },
        { status: 422 },
      );
    }

    let attempts: Record<string, unknown>[] = [];
    try {
      const { rows } = await pool.query(
        `SELECT id, student_id, template_id, attempt_num, query, status, error_msg, created_at
         FROM student_task_attempts
         WHERE student_id = $1 AND template_id = $2
         ORDER BY id ASC`,
        [sid, tid],
      );
      attempts = rows as Record<string, unknown>[];
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code !== "42P01") throw e;
    }

    return NextResponse.json({
      variant: variants[0],
      attempts,
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Ошибка БД" }, { status: 500 });
  }
}
