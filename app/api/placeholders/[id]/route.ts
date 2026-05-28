import { NextResponse } from "next/server";
import { nullIfEmpty } from "@/lib/emptyToNull";
import { pool } from "@/lib/db";

type Ctx = { params: { id: string } };

const SOURCE_TYPES = new Set(["table", "list", "sql"]);

export async function GET(_request: Request, context: Ctx) {
  const { id } = context.params;
  const pid = Number(id);
  if (!Number.isFinite(pid)) {
    return NextResponse.json({ error: "Некорректный id" }, { status: 400 });
  }

  try {
    const { rows } = await pool.query(
      `SELECT id, placeholder_name, source_type, source_value, source_column, source_filter, unique_within_task
       FROM task_placeholders
       WHERE id = $1`,
      [pid],
    );
    if (rows.length === 0) {
      return NextResponse.json({ error: "Не найдено" }, { status: 404 });
    }
    return NextResponse.json(rows[0]);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Ошибка БД" }, { status: 500 });
  }
}

type UpdateBody = {
  placeholder_name?: string;
  source_type?: string;
  source_value?: string;
  source_column?: string;
  source_filter?: string | null;
  unique_within_task?: boolean;
};

export async function PUT(request: Request, context: Ctx) {
  const { id } = context.params;
  const pid = Number(id);
  if (!Number.isFinite(pid)) {
    return NextResponse.json({ error: "Некорректный id" }, { status: 400 });
  }

  let body: UpdateBody;
  try {
    body = (await request.json()) as UpdateBody;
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
    const { rowCount } = await pool.query(
      `UPDATE task_placeholders
       SET placeholder_name = $1,
           source_type = $2,
           source_value = $3,
           source_column = $4,
           source_filter = $5,
           unique_within_task = $6
       WHERE id = $7`,
      [
        name,
        sourceType,
        sourceValue,
        sourceColumn,
        sourceFilter,
        uniqueWithin,
        pid,
      ],
    );
    if (rowCount === 0) {
      return NextResponse.json({ error: "Не найдено" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Ошибка сохранения" }, { status: 500 });
  }
}

export async function DELETE(_request: Request, context: Ctx) {
  const { id } = context.params;
  const pid = Number(id);
  if (!Number.isFinite(pid)) {
    return NextResponse.json({ error: "Некорректный id" }, { status: 400 });
  }

  try {
    const { rowCount } = await pool.query(
      `DELETE FROM task_placeholders WHERE id = $1`,
      [pid],
    );
    if (rowCount === 0) {
      return NextResponse.json({ error: "Не найдено" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Ошибка удаления" }, { status: 500 });
  }
}
