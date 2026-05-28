import { NextResponse } from "next/server";
import { pool } from "@/lib/db";

type Ctx = { params: { id: string } };

export async function GET(request: Request, context: Ctx) {
  const { id } = context.params;
  const tid = Number(id);
  if (!Number.isFinite(tid)) {
    return NextResponse.json({ error: "Некорректный id" }, { status: 400 });
  }

  const { searchParams } = new URL(request.url);
  const filter = searchParams.get("filter") ?? "all";
  let passedClause = "";
  const values: (number | boolean)[] = [tid];
  if (filter === "passed") {
    passedClause = " AND stv.is_passed = $2";
    values.push(true);
  } else if (filter === "failed") {
    passedClause = " AND stv.is_passed = $2";
    values.push(false);
  } else if (filter !== "all") {
    return NextResponse.json({ error: "filter: all | passed | failed" }, { status: 400 });
  }

  try {
    const { rows } = await pool.query(
      `SELECT
        stv.id,
        stv.student_id,
        stv.template_id,
        stv.variant,
        stv.body,
        stv.solution,
        stv.is_passed,
        stv.created_at,
        u.name AS student_name,
        u.isu AS student_isu
      FROM student_task_variants stv
      LEFT JOIN users u ON u.id = stv.student_id
      WHERE stv.template_id = $1${passedClause}
      ORDER BY stv.created_at DESC NULLS LAST, stv.id DESC`,
      values,
    );
    return NextResponse.json(rows);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Ошибка БД" }, { status: 500 });
  }
}
