import type { Metadata } from "next";
import { AppSidebar } from "@/components/AppSidebar";

export const metadata: Metadata = {
  title: "Админка заданий БД",
  description: "Управление шаблонами и плейсхолдерами",
};

/** Админка: боковое меню + контент. Адреса страниц не содержат (admin). */
export default function AdminLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="flex min-h-screen">
      <AppSidebar />
      <main className="admin-main min-w-0 flex-1 overflow-auto p-6 lg:p-10">{children}</main>
    </div>
  );
}
