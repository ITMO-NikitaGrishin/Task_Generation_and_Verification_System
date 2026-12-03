import { Pool, type PoolConfig } from "pg";

declare global {
  // eslint-disable-next-line no-var -- паттерн singleton для dev HMR
  var __pgPool: Pool | undefined;
}

/** Локальный Postgres обычно без TLS; удалённые (например postgrepro) отвечают «SSL required». */
function isLocalDatabase(connectionString: string): boolean {
  try {
    const normalized = connectionString.replace(/^postgres:\/\//i, "postgresql://");
    const u = new URL(normalized);
    const h = u.hostname.toLowerCase();
    return h === "localhost" || h === "127.0.0.1" || h === "::1";
  } catch {
    return false;
  }
}

function createPool(): Pool {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL не задан в окружении");
  }

  const config: PoolConfig = {
    connectionString: url,
    // Размер пула и ожидание свободного подключения настраиваются для нагрузочного теста
    // (load-test/README.md). По умолчанию — 10 подключений, ждать без ограничения.
    max: Number(process.env.PG_POOL_MAX ?? 10),
    connectionTimeoutMillis: Number(process.env.PG_POOL_WAIT_MS ?? 0),
  };

  if (!isLocalDatabase(url)) {
    config.ssl = { rejectUnauthorized: false };
  }

  return new Pool(config);
}

export const pool = globalThis.__pgPool ?? createPool();
if (process.env.NODE_ENV !== "production") {
  globalThis.__pgPool = pool;
}
