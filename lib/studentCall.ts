import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { pool } from "@/lib/db";

/** Таймаут на SQL студента (см. README, «Вызов проверки и таймаут»). */
export const STUDENT_STATEMENT_TIMEOUT = process.env.STUDENT_STATEMENT_TIMEOUT ?? "5s";

type Timed<R> = { result: R; poolMs: number; dbMs: number };
type CallResult<T> = { rows: T[]; poolMs: number; dbMs: number };

/**
 * Транзакция для студенческого API: отдельное подключение из пула,
 * BEGIN; SET LOCAL statement_timeout; запросы из fn; COMMIT (при ошибке — ROLLBACK).
 * Возвращает результат fn и время: ожидание подключения из пула и работа в БД.
 */
export async function runInTransaction<R>(fn: (client: PoolClient) => Promise<R>): Promise<Timed<R>> {
  const t0 = performance.now();
  const client = await pool.connect();
  const t1 = performance.now();
  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL statement_timeout = '${STUDENT_STATEMENT_TIMEOUT.replace(/'/g, "")}'`);
    const result = await fn(client);
    await client.query("COMMIT");
    return { result, poolMs: t1 - t0, dbMs: performance.now() - t1 };
  } catch (e) {
    await client.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** Один запрос в транзакции (вызов generate_task / check_task). */
export async function callInTransaction<T>(sql: string, params: unknown[]): Promise<CallResult<T>> {
  const { result, poolMs, dbMs } = await runInTransaction(async (c) => (await c.query(sql, params)).rows as T[]);
  return { rows: result, poolMs, dbMs };
}

/** Заголовок Server-Timing: нагрузочный тест отделяет ожидание пула от работы БД. */
export function withTiming(res: NextResponse, poolMs: number, dbMs: number): NextResponse {
  res.headers.set("Server-Timing", `pool;dur=${poolMs.toFixed(2)}, db;dur=${dbMs.toFixed(2)}`);
  return res;
}

/** Целое положительное число из JSON (ИСУ, id шаблона) или null. */
export function positiveInt(v: unknown): number | null {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * Ошибка вызова функции → ответ API.
 * RAISE EXCEPTION внутри функций (P0001) — понятная студенту ошибка («Студент не найден» и т.п.).
 * Нет свободного подключения в пуле — 503, остальное — 500.
 */
export function errorResponse(e: unknown): NextResponse {
  const err = e as { code?: string; message?: string };
  if (err?.code === "P0001") {
    return NextResponse.json({ error: err.message }, { status: 404 });
  }
  if (err?.message?.includes("timeout exceeded when trying to connect")) {
    return NextResponse.json({ error: "Сервер перегружен, попробуйте ещё раз" }, { status: 503 });
  }
  console.error(e);
  return NextResponse.json({ error: "Ошибка БД" }, { status: 500 });
}
