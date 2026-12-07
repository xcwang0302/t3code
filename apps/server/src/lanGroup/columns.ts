import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

const isDuplicateColumn = (error: unknown) => {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== null && current !== undefined; depth++) {
    if (current instanceof Error && current.message.includes("duplicate column")) return true;
    current = (current as { readonly cause?: unknown }).cause;
  }
  return false;
};

/**
 * Adds the columns a table made by an older version lacks. SQLite has no ADD COLUMN IF NOT
 * EXISTS; a service that loses the race to add one finds it there, which is what it wanted.
 */
export const addMissingColumns = Effect.fn("LanGroup.addMissingColumns")(function* (
  table: string,
  columns: ReadonlyArray<readonly [name: string, definition: string]>,
) {
  const sql = yield* SqlClient.SqlClient;
  const present = new Set(
    (yield* sql<{ name: string }>`SELECT name FROM pragma_table_info(${table})`).map(
      (column) => column.name,
    ),
  );
  for (const [name, definition] of columns) {
    if (present.has(name)) continue;
    yield* sql.unsafe(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`).pipe(
      Effect.catchTags({
        SqlError: (error) => (isDuplicateColumn(error) ? Effect.void : Effect.fail(error)),
      }),
    );
  }
});
