import { NextResponse } from "next/server";
import { callInTransaction, errorResponse, positiveInt, withTiming } from "@/lib/studentCall";

/**
 * Студент открывает задание: POST { isu, templateId } → generate_task.
 * Повторный вызов возвращает уже выданный вариант.
 */
export async function POST(request: Request) {
  let body: { isu?: unknown; templateId?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 });
  }
  const isu = positiveInt(body.isu);
  const templateId = positiveInt(body.templateId);
  if (isu === null || templateId === null) {
    return NextResponse.json({ error: "Нужны isu и templateId (целые числа)" }, { status: 400 });
  }

  try {
    const { rows, poolMs, dbMs } = await callInTransaction<{ task_body: string; task_variant: unknown }>(
      "SELECT task_body, task_variant FROM generate_task($1, $2)",
      [isu, templateId],
    );
    return withTiming(NextResponse.json({ body: rows[0]?.task_body, variant: rows[0]?.task_variant }), poolMs, dbMs);
  } catch (e) {
    return errorResponse(e);
  }
}
