// Общие настройки нагрузочного теста: подключение к БД, пути к утилитам PostgreSQL.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Переменные из .env.local (без зависимостей от dotenv). Переменные окружения важнее. */
function loadEnvFile() {
  const env = {};
  try {
    for (const line of readFileSync(path.join(ROOT, ".env.local"), "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m) env[m[1]] = m[2];
    }
  } catch {
    /* файла может не быть — тогда берём только process.env */
  }
  return env;
}

const fileEnv = loadEnvFile();
export const env = (name, def) => process.env[name] ?? fileEnv[name] ?? def;

/** База для нагрузочного теста — отдельная копия, рабочая dbstud не трогается. */
export const LOAD_DB = env("LOAD_DB", "dbstud_load");
export const SOURCE_DB_URL = env("DATABASE_URL");
export const PG_BIN = env("PG_BIN", "C:\\Program Files\\PostgreSQL\\18\\bin");

if (!SOURCE_DB_URL) throw new Error("DATABASE_URL не задан (.env.local или окружение)");

/** Тот же сервер и учётка, что в DATABASE_URL, но другая база. */
export function urlForDb(db) {
  const u = new URL(SOURCE_DB_URL.replace(/^postgres:\/\//i, "postgresql://"));
  u.pathname = "/" + db;
  return u.toString();
}

export const sourceDbName = () =>
  new URL(SOURCE_DB_URL.replace(/^postgres:\/\//i, "postgresql://")).pathname.slice(1);

export function client(db = LOAD_DB) {
  return new pg.Client({ connectionString: urlForDb(db) });
}

export function pgTool(name) {
  return path.join(PG_BIN, process.platform === "win32" ? name + ".exe" : name);
}
