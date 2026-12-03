"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/templates", label: "Задания", sub: "Шаблоны и мета" },
  { href: "/placeholders", label: "Плейсхолдеры", sub: "Источники данных" },
  { href: "/answers", label: "Ответы", sub: "Варианты студентов" },
] as const;

export function AppSidebar() {
  const pathname = usePathname();

  function isActive(href: string) {
    if (href === "/templates") return pathname.startsWith("/templates");
    if (href === "/placeholders") return pathname.startsWith("/placeholders");
    if (href === "/answers") return pathname.startsWith("/answers");
    return pathname === href;
  }

  return (
    <aside className="relative flex w-64 shrink-0 flex-col border-r border-slate-200/80 bg-white/95 shadow-[4px_0_24px_-12px_rgba(15,23,42,0.12)] backdrop-blur-sm">
      <div className="border-b border-slate-100 px-5 py-6">
        <Link href="/templates" className="flex items-center gap-3 outline-none ring-emerald-500/40 focus-visible:rounded-lg focus-visible:ring-2">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 via-emerald-600 to-teal-600 text-sm font-bold text-white shadow-lg shadow-emerald-600/30">
            БД
          </div>
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold tracking-tight text-slate-900">
              Админка курса
            </div>
            <div className="truncate text-xs font-medium text-slate-500">
              PostgreSQL
            </div>
          </div>
        </Link>
      </div>

      <nav className="flex flex-1 flex-col gap-0.5 p-3" aria-label="Разделы">
        {NAV.map((item) => {
          const active = isActive(item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`group rounded-xl px-3 py-2.5 transition-all duration-200 ${
                active
                  ? "bg-gradient-to-r from-emerald-600/10 to-teal-600/5 text-emerald-900 shadow-sm ring-1 ring-emerald-600/15"
                  : "text-slate-700 hover:bg-slate-50 hover:text-slate-900"
              }`}
            >
              <div
                className={`text-sm font-semibold ${active ? "text-emerald-900" : "text-slate-800 group-hover:text-slate-900"}`}
              >
                {item.label}
              </div>
              <div className={`mt-0.5 text-[11px] leading-tight ${active ? "text-emerald-700/80" : "text-slate-500"}`}>
                {item.sub}
              </div>
            </Link>
          );
        })}
      </nav>

      <div className="mt-auto border-t border-slate-100 p-4">
        <Link
          href="/student"
          className="mb-3 block rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-700 transition-colors hover:border-emerald-300 hover:bg-emerald-50/60 hover:text-emerald-900"
        >
          Страница студента →
          <span className="mt-0.5 block text-[11px] font-normal text-slate-500">Пример работы сайта с API</span>
        </Link>
        <p className="text-[10px] leading-relaxed text-slate-400">
          Next.js 14 · Tailwind · node-postgres
        </p>
      </div>
    </aside>
  );
}
