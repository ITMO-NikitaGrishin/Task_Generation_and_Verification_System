import { NextResponse } from "next/server";
import { nullIfEmpty, nullIfEmptyTags } from "@/lib/emptyToNull";
import { pool } from "@/lib/db";
import { parseDdlKind, parseTaskType } from "@/lib/taskTypes";

export async function GET() {
  try {
    const { rows } = await pool.query<{
      id: string;
      title: string;
      task_type: string;
      ddl_kind: string | null;
      difficulty: number | null;
      topic: string | null;
      max_attempts: number | null;
      variants_count: string;
      students_passed: string;
    }>(
      `SELECT
        t.id,
        t.title,
        t.task_type,
        m.ddl_kind,
        m.difficulty,
        m.topic,
        m.max_attempts,
        COUNT(stv.id)::text AS variants_count,
        COUNT(DISTINCT CASE WHEN stv.is_passed THEN stv.student_id END)::text AS students_passed
      FROM task_templates t
      LEFT JOIN task_template_meta m ON m.template_id = t.id
      LEFT JOIN student_task_variants stv ON stv.template_id = t.id
      GROUP BY t.id, t.title, m.ddl_kind, m.difficulty, m.topic, m.max_attempts
      ORDER BY t.id ASC`,
    );
    return NextResponse.json(
      rows.map((r) => ({
        ...r,
        variants_count: Number(r.variants_count),
        students_passed: Number(r.students_passed),
      })),
    );
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Ошибка БД" }, { status: 500 });
  }
}

type CreateBody = {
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

export async function POST(request: Request) {
  let body: CreateBody;
  try {
    body = (await request.json()) as CreateBody;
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
    const {
      rows: [t],
    } = await client.query<{ id: string }>(
      `INSERT INTO task_templates (title, body_template, solution_template, task_type, check_template, setup_template)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`,
      [title, bodyTemplate, solutionTemplate, taskType, checkTemplate, setupTemplate],
    );
    await client.query(
      `INSERT INTO task_template_meta (template_id, difficulty, topic, tags, max_attempts, ddl_kind)
       VALUES ($1, $2, $3, $4::text[], $5, $6)`,
      [t.id, difficulty, topic, tags, maxAttempts, ddlKind],
    );
    await client.query("COMMIT");
    return NextResponse.json({ id: t.id }, { status: 201 });
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    console.error(e);
    const pg =
      e && typeof e === "object" && "code" in e
        ? (e as { code?: string; detail?: string; message?: string })
        : null;
    return NextResponse.json(
      {
        error: "Ошибка создания",
        detail: pg?.detail ?? (e instanceof Error ? e.message : undefined),
        code: pg?.code,
      },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}
