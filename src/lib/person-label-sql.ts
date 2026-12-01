import { sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

interface PersonColumns {
  name: AnyPgColumn;
  username: AnyPgColumn;
}

/**
 * A person's label in SQL, the query-side twin of `personLabel`
 * (person-name-rules.ts) without the email step, which no query reads: the
 * trimmed name, else "@handle". Null when a left join found no one or the
 * row has neither; pass `fallback` for a label that is never null. Works on
 * `user` and on an alias of it, so every column is qualified.
 */
export function personLabelSql(table: PersonColumns): SQL<string | null>;
export function personLabelSql(table: PersonColumns, fallback: string): SQL<string>;
export function personLabelSql(table: PersonColumns, fallback?: string): SQL<string | null> {
  // btrim takes only spaces; a name of tabs or line breaks must read as empty too.
  const trimmed = sql`regexp_replace(${table.name}, '^[[:space:]]+|[[:space:]]+$', '', 'g')`;
  const label = sql<string | null>`coalesce(nullif(${trimmed}, ''), '@' || ${table.username})`;
  return fallback === undefined ? label : sql<string>`coalesce(${label}, ${fallback}::text)`;
}
