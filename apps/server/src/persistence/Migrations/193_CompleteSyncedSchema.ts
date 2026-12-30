import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { resumingMessageCondition } from "../../orchestration-v2/resumingMessage.ts";
import { cjkSearchPairs, readableSearchText } from "../../orchestration-v2/messageSearchIndex.ts";

// Upstream migration numbers collided with the fork's published history. Apply only
// the omitted changes here; never renumber or replay the already recorded migrations.
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql.unsafe(`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_messages_resuming_idx
    ON orchestration_v2_projection_messages(thread_id, updated_at DESC, message_id DESC)
    WHERE role = 'user' AND ${resumingMessageCondition("payload_json")}
  `);

  yield* sql`
    CREATE INDEX IF NOT EXISTS orchestration_v2_projection_subagents_running_native_idx
    ON orchestration_v2_projection_subagents(thread_id)
    WHERE origin = 'provider_native' AND status = 'running'
  `;

  const pageSize = 500;
  // Read in table order. A text cursor preserves all 64 bits of SQLite's rowid.
  let afterRowid: string | undefined;
  while (true) {
    const rows = yield* sql<{
      readonly cursor: string;
      readonly text: string;
      readonly search_text: string | null;
    }>`
      SELECT CAST(rowid AS TEXT) AS cursor, json_extract(payload_json, '$.text') AS text, search_text
      FROM orchestration_v2_projection_messages
      WHERE streaming = 0
        ${afterRowid === undefined ? sql`` : sql`AND rowid > ${afterRowid}`}
        AND instr(payload_json, '\`') > 0
        AND json_valid(payload_json)
        AND json_type(payload_json, '$.text') = 'text'
      ORDER BY rowid
      LIMIT ${pageSize}
    `;
    for (const row of rows) {
      const searchText = readableSearchText(row.text);
      if (searchText === row.search_text) continue;
      yield* sql`
        UPDATE orchestration_v2_projection_messages
        SET search_text = ${searchText}, cjk_bigrams = ${cjkSearchPairs(searchText ?? row.text)}
        WHERE rowid = ${row.cursor}
      `;
    }
    if (rows.length < pageSize) break;
    afterRowid = rows.at(-1)!.cursor;
  }

  yield* sql`DROP INDEX IF EXISTS orchestration_v2_projection_provider_threads_session_idx`;
  yield* sql`
    CREATE INDEX orchestration_v2_projection_provider_threads_session_idx
    ON orchestration_v2_projection_provider_threads(provider_session_id, provider_thread_id)
  `;
  yield* sql`DROP INDEX IF EXISTS orchestration_v2_projection_subagents_provider_thread_idx`;
  yield* sql`
    CREATE INDEX orchestration_v2_projection_subagents_provider_thread_idx
    ON orchestration_v2_projection_subagents(provider_thread_id, thread_id)
  `;

  yield* sql`
    CREATE TABLE IF NOT EXISTS launch_notices (
      notice_key TEXT PRIMARY KEY,
      caller_thread_id TEXT NOT NULL,
      environment_id TEXT,
      thread_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      link TEXT,
      expires_at TEXT NOT NULL
    )
  `;
});
