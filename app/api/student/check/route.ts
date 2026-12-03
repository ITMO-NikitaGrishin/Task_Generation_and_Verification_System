import { NextResponse } from "next/server";
import { callInTransaction, errorResponse, positiveInt, withTiming } from "@/lib/studentCall";

/** Ограничение на размер ответа студента, чтобы не принимать мегабайты SQL. */
const MAX_QUERY_LENGTH = 20000;

/**
 * Студент отправляет решение: POST { isu, templateId, query } → check_task
 * с таймаутом на SQL студента. Ответ: { status: pass | fail | error, error_msg }.
 */
export async function POST(request: Request) {
  let body: { isu?: unknown; templateId?: unknown; query?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Некорректный JSON" }, { status: 400 });
  }
  const isu = positiveInt(body.isu);
  const templateId = positiveInt(body.templateId);
  const query = typeof body.query === "string" ? body.query : null;
  if (isu === null || templateId === null || query === null || query.trim() === "") {
    return NextResponse.json({ error: "Нужны isu, templateId и непустой query" }, { status: 400 });
  }
  if (query.length > MAX_QUERY_LENGTH) {
    return NextResponse.json({ error: `Ответ длиннее ${MAX_QUERY_LENGTH} символов` }, { status: 400 });
  }

  try {
    const { rows, poolMs, dbMs } = await callInTransaction<{ status: string; error_msg: string | null }>(
      "SELECT status, error_msg FROM check_task($1, $2, $3)",
      [isu, templateId, query],
    );
    return withTiming(NextResponse.json({ status: rows[0]?.status, error_msg: rows[0]?.error_msg ?? null }), poolMs, dbMs);
  } catch (e) {
    return errorResponse(e);
  }
}
