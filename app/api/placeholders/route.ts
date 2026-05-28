import { NextResponse } from "next/server";
import { nullIfEmpty } from "@/lib/emptyToNull";
import { pool } from "@/lib/db";

export async function GET() {
  try {
    const { rows } = await pool.query(
      `SELECT id, placeholder_name, source_type, source_value, source_column, source_filter, unique_within_task
       FROM task_placeholders
       ORDER BY id ASC`,
    );
    return NextResponse.json(rows);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Ошибка БД" }, { status: 500 });
  }
}

type CreateBody = {
  placeholder_name?: string;
  source_type?: string;
  source_value?: string;
  source_column?: string;
  source_filter?: string | null;
  unique_within_task?: boolean;
};

const SOURCE_TYPES = new Set(["table", "list", "sql"]);

export async function POST(request: Request) {
  let body: CreateBody;
  try {
    body = (await request.json()) as CreateBody;
  } catch {
    return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 });
  }

  const name = body.placeholder_name?.trim();
  const sourceType = body.source_type?.trim();
  if (!name) {
    return NextResponse.json(
      { error: "placeholder_name обязателен" },
      { status: 400 },
    );
  }
  if (!sourceType || !SOURCE_TYPES.has(sourceType)) {
    return NextResponse.json(
      { error: "source_type: table | list | sql" },
      { status: 400 },
    );
  }

  const sourceValue = nullIfEmpty(body.source_value ?? null);
  const sourceColumn = nullIfEmpty(body.source_column ?? null);
  const sourceFilter = nullIfEmpty(
    body.source_filter === undefined || body.source_filter === null
      ? null
      : String(body.source_filter),
  );
  const uniqueWithin = Boolean(body.unique_within_task);

  try {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO task_placeholders
        (placeholder_name, source_type, source_value, source_column, source_filter, unique_within_task)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [name, sourceType, sourceValue, sourceColumn, sourceFilter, uniqueWithin],
    );
    return NextResponse.json({ id: rows[0].id }, { status: 201 });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Ошибка создания" }, { status: 500 });
  }
}
