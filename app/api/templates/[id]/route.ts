import { NextResponse } from "next/server";
import { nullIfEmpty, nullIfEmptyTags } from "@/lib/emptyToNull";
import { pool } from "@/lib/db";
import { parseDdlKind, parseTaskType } from "@/lib/taskTypes";

type Ctx = { params: { id: string } };

export async function GET(_request: Request, context: Ctx) {
  const { id } = context.params;
  const tid = Number(id);
  if (!Number.isFinite(tid)) {
    return NextResponse.json({ error: "Некорректный id" }, { status: 400 });
  }

  try {
    const { rows } = await pool.query(
      `SELECT
        t.id,
        t.title,
        t.body_template,
        t.solution_template,
        t.check_template,
        t.setup_template,
        t.task_type,
        m.ddl_kind,
        m.difficulty,
        m.topic,
        m.tags,
        m.max_attempts
      FROM task_templates t
      LEFT JOIN task_template_meta m ON m.template_id = t.id
      WHERE t.id = $1`,
      [tid],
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
  title?: string;
  body_template?: string;
  solution_template?: string;
  check_template?: string;
  setup_template?: string;
  task_type?: string;
  ddl_kind?: string;
  difficulty?: number;
  topic?: string;
  tags?: string[];
  max_attempts?: number;
};

export async function PUT(request: Request, context: Ctx) {
  const { id } = context.params;
  const tid = Number(id);
  if (!Number.isFinite(tid)) {
    return NextResponse.json({ error: "Некорректный id" }, { status: 400 });
  }

  let body: UpdateBody;
  try {
    body = (await request.json()) as UpdateBody;
  } catch {
    return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 });
  }

  const title = body.title?.trim();
  if (!title) {
    return NextResponse.json({ error: "title обязателен" }, { status: 400 });
  }

  const bodyTemplate = nullIfEmpty(body.body_template ?? null) ?? "";
  const solutionTemplate = nullIfEmpty(body.solution_template ?? null) ?? "";
  const checkTemplate = nullIfEmpty(body.check_template ?? null);
  const setupTemplate = nullIfEmpty(body.setup_template ?? null);
  const taskType = parseTaskType(body.task_type);
  const ddlKind = taskType === "DDL" ? parseDdlKind(body.ddl_kind) : null;
  const difficulty = body.difficulty ?? 1;
  const topic = nullIfEmpty(body.topic ?? null);
  const tags = nullIfEmptyTags(body.tags) ?? [];
  const maxAttempts = body.max_attempts ?? 3;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const upd = await client.query(
      `UPDATE task_templates
       SET title = $1, body_template = $2, solution_template = $3, task_type = $4,
           check_template = $5, setup_template = $6
       WHERE id = $7`,
      [title, bodyTemplate, solutionTemplate, taskType, checkTemplate, setupTemplate, tid],
    );
    if (upd.rowCount === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Не найдено" }, { status: 404 });
    }

    const metaUpd = await client.query(
      `UPDATE task_template_meta
       SET difficulty = $1, topic = $2, tags = $3::text[], max_attempts = $4, ddl_kind = $5
       WHERE template_id = $6`,
      [difficulty, topic, tags, maxAttempts, ddlKind, tid],
    );
    if (metaUpd.rowCount === 0) {
      await client.query(
        `INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts, ddl_kind)
         VALUES ($1, $2, $3, $4::text[], $5, $6)`,
        [tid, difficulty, topic, tags, maxAttempts, ddlKind],
      );
    }
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error(e);
    const pg =
      e && typeof e === "object" && "code" in e
        ? (e as { code?: string; detail?: string; message?: string })
        : null;
    return NextResponse.json(
      {
        error: "Ошибка сохранения",
        detail: pg?.detail ?? (e instanceof Error ? e.message : undefined),
        code: pg?.code,
      },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}

export async function DELETE(_request: Request, context: Ctx) {
  const { id } = context.params;
  const tid = Number(id);
  if (!Number.isFinite(tid)) {
    return NextResponse.json({ error: "Некорректный id" }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `DELETE FROM student_task_variants WHERE template_id = $1`,
      [tid],
    );
    await client.query(
      `DELETE FROM task_template_meta WHERE template_id = $1`,
      [tid],
    );
    const del = await client.query(
      `DELETE FROM task_templates WHERE id = $1`,
      [tid],
    );
    if (del.rowCount === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Не найдено" }, { status: 404 });
    }
    await client.query("COMMIT");
    return NextResponse.json({ ok: true });
  } catch (e) {
    await client.query("ROLLBACK");
    console.error(e);
    return NextResponse.json({ error: "Ошибка удаления" }, { status: 500 });
  } finally {
    client.release();
  }
}
