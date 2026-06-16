import { NextResponse } from "next/server";
import { pool } from "@/lib/db";

export async function GET() {
  try {
    const { rows } = await pool.query<{ difficulty: number }>(
      `SELECT DISTINCT difficulty
       FROM task_template_meta
       WHERE difficulty IS NOT NULL
       ORDER BY difficulty ASC`,
    );
    return NextResponse.json(rows.map((r) => r.difficulty));
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Ошибка БД" }, { status: 500 });
  }
}
