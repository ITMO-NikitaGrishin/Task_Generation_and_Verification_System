import type { Metadata } from "next";
import { AppSidebar } from "@/components/AppSidebar";
import "./globals.css";

export const metadata: Metadata = {
  title: "Админка заданий БД",
  description: "Управление шаблонами и плейсхолдерами",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ru">
      <body className="min-h-screen text-slate-800 antialiased">
        <div className="flex min-h-screen">
          <AppSidebar />
          <main className="admin-main min-w-0 flex-1 overflow-auto p-6 lg:p-10">
            {children}
          </main>
        </div>
      </body>
    </html>
  );
}
