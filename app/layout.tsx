import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Задания по базам данных",
  description: "Админка заданий и страница студента",
};

/** Корневой layout: общий для админки (app/(admin)) и страницы студента (app/(student)). */
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru">
      <body className="min-h-screen text-slate-800 antialiased">{children}</body>
    </html>
  );
}
