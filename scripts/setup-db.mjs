// Создание базы данных системы одной командой: npm run setup-db
//
// 1. Берёт строку подключения DATABASE_URL из .env.local (или из переменной окружения).
// 2. Если базы с таким именем нет — создаёт её (UTF8).
// 3. Выполняет по порядку sql/01_tables_and_data.sql … sql/04_checker_role.sql.
//
// psql не нужен — всё выполняется через драйвер pg из зависимостей проекта.
// Если в базе уже есть таблицы системы, скрипт останавливается, чтобы не стереть
// варианты и попытки студентов. Пересоздать базу заново: npm run setup-db -- --force
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SQL_DIR = path.join(ROOT, "sql");
const FORCE = process.argv.includes("--force");

function fail(msg) {
  console.error("\nОШИБКА: " + msg + "\n");
  process.exit(1);
}

/** DATABASE_URL из окружения или из .env.local (без dotenv). */
function readDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  let text;
  try {
    text = readFileSync(path.join(ROOT, ".env.local"), "utf8");
  } catch {
    fail(
      "Не найден файл .env.local в папке проекта.\n" +
        "Скопируйте .env.example в .env.local и впишите в него пароль от PostgreSQL."
    );
  }
  for (const line of text.replace(/^﻿/, "").split(/\r?\n/)) {
    const m = line.match(/^\s*DATABASE_URL\s*=\s*(.*?)\s*$/);
    if (m) return m[1].replace(/^["']|["']$/g, "");
  }
  fail("В файле .env.local нет строки DATABASE_URL=... (образец — в .env.example).");
}

function parseUrl(url) {
  try {
    return new URL(url.replace(/^postgres:\/\//i, "postgresql://"));
  } catch {
    fail(
      "Строка DATABASE_URL записана неверно: " + url + "\n" +
        "Пример: DATABASE_URL=postgresql://postgres:ВАШ_ПАРОЛЬ@localhost:5432/dbstud\n" +
        "Если в пароле есть символы @ : / # ? % — замените их: @ → %40, : → %3A, / → %2F, # → %23, ? → %3F, % → %25."
    );
  }
}

function sslFor(u) {
  const h = u.hostname.toLowerCase();
  return h === "localhost" || h === "127.0.0.1" || h === "::1" ? false : { rejectUnauthorized: false };
}

/** Понятное объяснение частых ошибок подключения. */
function explain(err, u) {
  const where = `${u.hostname}:${u.port || 5432}`;
  // localhost → Node пробует и IPv6, и IPv4; при отказе приходит AggregateError без текста
  const code = err.code ?? err.errors?.[0]?.code;
  switch (code) {
    case "ECONNREFUSED":
    case "EACCES":
    case "ETIMEDOUT":
    case "EHOSTUNREACH":
      return `Не удалось подключиться к PostgreSQL по адресу ${where}.\nПроверьте, что PostgreSQL установлен и запущен, и что порт в DATABASE_URL верный (обычно 5432).`;
    case "ENOTFOUND":
      return `Сервер ${u.hostname} не найден. Для своего компьютера пишите localhost.`;
    case "28P01":
      return `Неверный пароль пользователя «${decodeURIComponent(u.username)}». Исправьте пароль в .env.local — это тот пароль, который задавали при установке PostgreSQL.`;
    case "28000":
      return `Пользователь «${decodeURIComponent(u.username)}» не может подключиться: ${err.message}`;
    case "42501":
      return `Не хватает прав: ${err.message}\nПодключайтесь пользователем postgres (он создаётся при установке PostgreSQL).`;
    default:
      return err.message || String(err.errors?.[0]?.message ?? err);
  }
}

const url = readDatabaseUrl();
const u = parseUrl(url);
const dbName = decodeURIComponent(u.pathname.slice(1));
if (!dbName) fail("В DATABASE_URL не указано имя базы (в конце строки, например .../dbstud).");

async function connect(database) {
  const target = new URL(u);
  target.pathname = "/" + encodeURIComponent(database);
  const c = new pg.Client({ connectionString: target.toString(), ssl: sslFor(u) });
  try {
    await c.connect();
  } catch (err) {
    fail(explain(err, u));
  }
  return c;
}

// --- 1. База данных ---------------------------------------------------------
console.log(`Сервер: ${u.hostname}:${u.port || 5432}, пользователь: ${decodeURIComponent(u.username)}, база: ${dbName}`);

const admin = await connect("postgres");
const exists = (await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName])).rowCount > 0;
if (exists) {
  console.log(`База «${dbName}» уже есть.`);
} else {
  try {
    await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(dbName)} ENCODING 'UTF8' TEMPLATE template0`);
  } catch (err) {
    await admin.end();
    fail("Не удалось создать базу: " + explain(err, u));
  }
  console.log(`База «${dbName}» создана.`);
}
await admin.end();

// --- 2. Таблицы, данные и функции -------------------------------------------
const db = await connect(dbName);
const installed = (await db.query("SELECT to_regclass('public.task_templates') IS NOT NULL AS ok")).rows[0].ok;
if (installed && !FORCE) {
  await db.end();
  console.log(
    "\nВ базе уже есть таблицы системы — ничего не меняю, чтобы не стереть данные студентов.\n" +
      "Можно сразу запускать: npm run dev\n" +
      "Пересоздать базу с нуля (все варианты и попытки студентов будут удалены): npm run setup-db -- --force\n"
  );
  process.exit(0);
}

const files = readdirSync(SQL_DIR).filter((f) => /^\d+_.*\.sql$/.test(f)).sort();
for (const f of files) {
  process.stdout.write(`Выполняю sql/${f} … `);
  const text = readFileSync(path.join(SQL_DIR, f), "utf8").replace(/^﻿/, "");
  try {
    await db.query(text);
  } catch (err) {
    console.log("ошибка");
    await db.end();
    fail(`в файле sql/${f}: ${explain(err, u)}`);
  }
  console.log("готово");
}

// --- 3. Проверка ------------------------------------------------------------
const { rows } = await db.query(`
  SELECT (SELECT count(*) FROM task_templates)    AS templates,
         (SELECT count(*) FROM task_placeholders) AS placeholders,
         (SELECT count(*) FROM users)             AS users`);
await db.end();

console.log(
  `\nБаза готова: заданий — ${rows[0].templates}, плейсхолдеров — ${rows[0].placeholders}, студентов — ${rows[0].users}.\n` +
    "Следующий шаг: npm run dev  и откройте http://localhost:3000\n"
);
