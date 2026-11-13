"use client";

import { useEffect, useState } from "react";

/**
 * Читает ?created=<id> из URL (ставится после создания записи), возвращает
 * сообщение об успехе, убирает параметр из адреса и прячет сообщение через 4 с.
 */
export function useCreatedFlash(format: (id: string) => string): string | null {
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const url = new URL(window.location.href);
    const id = url.searchParams.get("created");
    if (!id) return;
    setMessage(format(id));
    url.searchParams.delete("created");
    window.history.replaceState(null, "", url.pathname + url.search);
    const t = setTimeout(() => setMessage(null), 4000);
    return () => clearTimeout(t);
    // format намеренно не в зависимостях — нужно только при монтировании
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return message;
}
