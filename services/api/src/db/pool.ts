import pg from "pg";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { config } from "../config.js";

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 20 });

export async function query<T extends pg.QueryResultRow = any>(text: string, params: unknown[] = []) {
  return pool.query<T>(text, params);
}

export async function migrate() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  // schema.sql sits next to this file in src/, and is copied to dist/ on build.
  const sql = readFileSync(path.join(here, "schema.sql"), "utf8");
  await pool.query(sql);
}
