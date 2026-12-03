import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Задания по базам данных — студент",
  description: "Получение и проверка заданий через студенческий API",
};

/** Страница студента — без админского меню. */
export default function StudentLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <div className="min-h-screen bg-slate-50">{children}</div>;
}
