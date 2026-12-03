import { NextResponse, type NextRequest } from "next/server";

/**
 * CORS для студенческого API (/api/student/*) — нужен, только если сайт на другом домене
 * вызывает API прямо из браузера. Разрешённые адреса — через запятую в .env.local:
 *   STUDENT_API_CORS_ORIGINS=https://my-site.example,http://localhost:5173
 * Без переменной заголовки не добавляются: API доступен только своей странице /student
 * и серверным вызовам (curl, бэкенд другого сайта), которым CORS не нужен.
 */
const ALLOWED = (process.env.STUDENT_API_CORS_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export function middleware(req: NextRequest) {
  const origin = req.headers.get("origin");
  const allowed = origin && ALLOWED.includes(origin) ? origin : null;
  const headers: Record<string, string> = allowed
    ? {
        "Access-Control-Allow-Origin": allowed,
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "content-type",
        "Access-Control-Expose-Headers": "Server-Timing",
        Vary: "Origin",
      }
    : {};

  if (req.method === "OPTIONS") return new NextResponse(null, { status: 204, headers });
  const res = NextResponse.next();
  for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
  return res;
}

export const config = { matcher: "/api/student/:path*" };
