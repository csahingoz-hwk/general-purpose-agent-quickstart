import type postgres from "postgres";

/**
 * jsonb helpers for raw postgres.js queries.
 *
 * Write: pass values through `sql.json(asJsonParam(value))`. A value that is
 * already `JSON.stringify`-ed and then cast with `::jsonb` is encoded a second
 * time by postgres.js and lands as a JSON *string scalar* (`"[\"a\"]"`)
 * instead of an array/object.
 *
 * Read: rows written the old way are still stored as string scalars, so
 * `readJsonColumn` parses a string once more (migration-free fallback).
 */

type SqlJsonArg = Parameters<ReturnType<typeof postgres>["json"]>[0];

export const asJsonParam = (value: unknown) => value as SqlJsonArg;

export function readJsonColumn(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** A jsonb array column, tolerant of legacy string-scalar rows. */
export function readJsonArrayColumn<T = unknown>(value: unknown): T[] {
  const parsed = readJsonColumn(value);
  return Array.isArray(parsed) ? (parsed as T[]) : [];
}
