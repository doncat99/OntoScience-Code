import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import {
  executionInstanceRenames,
  migrateExecutionRecord,
} from "@t3tools/shared/providerInstanceIdentityMigration";

const decodeRecord = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));
const encodeRecord = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

class ExecutionIdentityRecordError extends Schema.TaggedError<ExecutionIdentityRecordError>()(
  "ExecutionIdentityRecordError",
  { table: Schema.String, column: Schema.String },
) {
  override get message() {
    return `Execution identity migration could not decode ${this.table}.${this.column}; the transaction was rolled back. Repair the invalid stored record and restart.`;
  }
}

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const tables = yield* sql<{ name: string }>`
    SELECT name FROM sqlite_master WHERE type = 'table' AND (
      name LIKE 'orchestration_%' OR name IN (
        'provider_session_runtime', 'projection_projects', 'projection_threads',
        'projection_thread_sessions', 'scheduled_tasks', 'scheduled_task_webhook_pending',
        'pull_request_review_guides'
      )
    )
  `;
  for (const { name } of tables) {
    const columns = yield* sql<{
      name: string;
      pk: number;
    }>`SELECT name, pk FROM pragma_table_info(${name})`;
    const keys = columns
      .filter((column) => column.pk > 0)
      .sort((a, b) => a.pk - b.pk)
      .map((column) => column.name);
    const keyColumns = keys.length > 0 ? keys : ["rowid"];
    const keyTuple = sql.join(", ", false)(keyColumns.map((key) => sql`${sql(key)}`));
    for (const { name: column } of columns) {
      if (
        [
          "provider_instance_id",
          "source_provider_instance_id",
          "target_provider_instance_id",
        ].includes(column)
      ) {
        for (const [from, to] of executionInstanceRenames) {
          yield* sql`UPDATE ${sql(name)} SET ${sql(column)} = ${to} WHERE ${sql(column)} = ${from}`;
        }
      }
      if (
        ![
          "payload_json",
          "metadata_json",
          "model_selection_json",
          "default_model_selection_json",
          "runtime_payload_json",
          "guide_json",
          "task_json",
        ].includes(column)
      )
        continue;
      let after: ReadonlyArray<string | number> | undefined;
      while (true) {
        // One record at a time: transcripts can contain large tool results or attachments.
        const cursor = after
          ? sql`(${keyTuple}) > (${sql.join(", ", false)(after.map((value) => sql`${value}`))})`
          : sql`1 = 1`;
        const rows = yield* sql<Record<string, string | number>>`
          SELECT ${keyTuple}, ${sql(column)} AS migration_value FROM ${sql(name)}
          WHERE ${cursor} AND ${sql(column)} IS NOT NULL ORDER BY ${keyTuple} LIMIT 1
        `;
        const row = rows[0];
        if (!row) break;
        after = keyColumns.map((key) => row[key]!);
        const before: unknown = yield* decodeRecord(String(row.migration_value)).pipe(
          // oxlint-disable-next-line t3code/require-error-cause -- Stored JSON contains private messages; expose only the affected table and column.
          Effect.mapError(() => new ExecutionIdentityRecordError({ table: name, column })),
        );
        const next = migrateExecutionRecord(before);
        if (next !== before) {
          yield* sql`UPDATE ${sql(name)} SET ${sql(column)} = ${yield* encodeRecord(next)} WHERE ${sql.and(keyColumns.map((key, index) => sql`${sql(key)} = ${after![index]}`))}`;
        }
      }
      // Root model-selection documents have the same instanceId field as nested selections.
    }
  }
});
