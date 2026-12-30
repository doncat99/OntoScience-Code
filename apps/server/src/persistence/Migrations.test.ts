import { assert, describe, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Ref from "effect/Ref";
import * as Logger from "effect/Logger";
import * as Console from "effect/Console";
import * as NodeUtil from "node:util";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import type { DatabaseMigrationProgress as Progress } from "@t3tools/contracts/server";
import {
  databaseMigrationProgress,
  DATABASE_MIGRATION_PROGRESS_MESSAGE,
} from "@t3tools/shared/databaseMigrationLog";
import * as DatabaseMigrationProgress from "./DatabaseMigrationProgress.ts";

import { BUILD_MIGRATION_HEAD, migrationManifest, runMigrations } from "./Migrations.ts";
import messageMaterialPaging from "./Migrations/134_MessageMaterialPaging.ts";
import normalizeImportedTranscripts from "./Migrations/135_ImportedTranscriptContentIdentity.ts";
import scheduledTaskGateScript from "./Migrations/141_ScheduledTaskGateScript.ts";

const v2Migrations = migrationManifest.filter(([id]) => id >= 55);
const newerMigrationId = BUILD_MIGRATION_HEAD + 1;

const history = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ readonly migration_id: number; readonly name: string }>`
    SELECT migration_id, name FROM effect_sql_migrations ORDER BY migration_id
  `;
  return rows.map((row) => [row.migration_id, row.name] as const);
});

const v2TableCount = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'orchestration_v2_%'
  `;
  return rows.length;
});

describe("runMigrations", () => {
  it.effect("reconciles Workbench's former migration ids before applying upstream migrations", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 130 });
      yield* messageMaterialPaging;
      yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name)
        VALUES (131, 'MessageMaterialPaging'), (132, 'ImportedTranscriptContentIdentity')
      `;

      assert.deepStrictEqual(
        yield* runMigrations(),
        migrationManifest.filter(([id]) => id >= 131),
      );
      const expectedHistory = migrationManifest.map(([id, name]) =>
        id === 131
          ? ([id, "MessageMaterialPaging"] as const)
          : id === 132
            ? ([id, "ImportedTranscriptContentIdentity"] as const)
            : ([id, name] as const),
      );
      assert.deepStrictEqual(yield* history, expectedHistory);
      assert.deepStrictEqual(yield* runMigrations(), []);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("adds scheduled task gate_script when the merged upstream migration has not run", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE scheduled_tasks (id TEXT PRIMARY KEY)`;

      yield* scheduledTaskGateScript;

      const columns = yield* sql<{ readonly name: string }>`
          SELECT name FROM pragma_table_info('scheduled_tasks') WHERE name = 'gate_script'
        `;
      assert.deepStrictEqual(
        columns.map(({ name }) => name),
        ["gate_script"],
      );
      yield* scheduledTaskGateScript;
      const afterRepeat = yield* sql<{ readonly name: string }>`
          SELECT name FROM pragma_table_info('scheduled_tasks') WHERE name = 'gate_script'
        `;
      assert.deepStrictEqual(
        afterRepeat.map(({ name }) => name),
        ["gate_script"],
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect(
    "keeps an existing scheduled task gate_script column during the merged upstream migration",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* sql`CREATE TABLE scheduled_tasks (id TEXT PRIMARY KEY, gate_script TEXT)`;

        yield* scheduledTaskGateScript;

        const columns = yield* sql<{ readonly name: string }>`
          SELECT name FROM pragma_table_info('scheduled_tasks') WHERE name = 'gate_script'
        `;
        assert.deepStrictEqual(
          columns.map(({ name }) => name),
          ["gate_script"],
        );
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect(
    "normalizes imported source credentials atomically without rewriting sessions or unrelated payload",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 131 });
        const source = {
          provider: "pi",
          providerInstanceId: "pi-personal",
          providerSessionId: "session-one",
          filePath: "/unavailable/old.jsonl",
          device: 42,
          inode: "123",
          size: 101,
          mtimeMs: 7,
          birthtimeMs: 6,
        };
        const payload = {
          cwd: "/project",
          custom: { userEdit: "preserved" },
          importedTranscripts: [source],
        };
        const cursor = JSON.stringify({ threadId: source.filePath, custom: "preserved" });
        yield* sql`INSERT INTO provider_session_runtime (thread_id, provider_name, provider_instance_id, adapter_key, runtime_mode, status, last_seen_at, resume_cursor_json, runtime_payload_json)
        VALUES ('import:pi-personal:session-one', 'pi', 'pi-personal', 'pi', 'full-access', 'stopped', '2026-12-07T00:00:00.000Z', ${cursor}, ${JSON.stringify(payload)})`;
        yield* sql`INSERT INTO provider_session_runtime (thread_id, provider_name, provider_instance_id, adapter_key, status, last_seen_at, runtime_payload_json)
        VALUES ('invalid', 'pi', 'pi', 'pi', 'stopped', '2026-12-07T00:00:00.000Z', '{invalid')`;
        const before = yield* sql`SELECT * FROM provider_session_runtime ORDER BY thread_id`;
        const failed = yield* Effect.exit(runMigrations());
        assert.isTrue(Exit.isFailure(failed));
        assert.include(String(failed), "InvalidImportedTranscript");
        assert.deepStrictEqual(
          yield* sql`SELECT * FROM provider_session_runtime ORDER BY thread_id`,
          before,
        );
        assert.strictEqual((yield* history).at(-1)?.[0], 134);
        yield* sql`DELETE FROM provider_session_runtime WHERE thread_id = 'invalid'`;
        yield* runMigrations();
        const rows = yield* sql<{
          runtime_payload_json: string;
          resume_cursor_json: string;
        }>`SELECT runtime_payload_json, resume_cursor_json FROM provider_session_runtime`;
        const {
          device: _device,
          inode: _inode,
          size: _size,
          mtimeMs: _mtime,
          birthtimeMs: _birthtime,
          ...retained
        } = source;
        assert.deepStrictEqual(JSON.parse(rows[0]!.runtime_payload_json), {
          ...payload,
          importedTranscripts: [{ ...retained, contentDigest: null }],
        });
        assert.strictEqual(rows[0]!.resume_cursor_json, cursor);
        yield* normalizeImportedTranscripts;
        assert.deepStrictEqual(
          yield* sql`SELECT runtime_payload_json, resume_cursor_json FROM provider_session_runtime`,
          rows,
        );
        assert.deepStrictEqual(yield* runMigrations(), []);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
  it.effect("refuses to start when another migration took a V2 id", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 54 });
      yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name) VALUES (55, 'FutureMainMigration')
      `;
      const before = yield* history;

      assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 54 }), []);
      const exit = yield* Effect.exit(runMigrations());

      assert.isTrue(Exit.isFailure(exit));
      assert.include(String(exit), "55_OrchestrationV2 (recorded: FutureMainMigration)");
      assert.deepStrictEqual(yield* history, before);
      assert.strictEqual(yield* v2TableCount, 0);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("upgrades a database at exactly 54, then rechecks it without a write lock", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 54 });
      const current = yield* Ref.make<Progress | null>(null);
      const steps: Array<Progress | null> = [];
      const loggedSteps: Array<Progress | null> = [];
      let output = "";
      const pretty = Logger.consolePretty({ mode: "tty", colors: false });
      const logger = Logger.make((options) => {
        pretty.log(options);
        if (String(options.message).startsWith(DATABASE_MIGRATION_PROGRESS_MESSAGE)) {
          steps.push(Ref.getUnsafe(current));
          loggedSteps.push(databaseMigrationProgress(output.slice(-4_000)));
        }
      });
      assert.deepStrictEqual(
        yield* runMigrations().pipe(
          Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
          Effect.provide(Logger.layer([logger], { mergeWithExisting: false })),
          Effect.provideService(Console.Console, {
            ...globalThis.console,
            log: (...args) => {
              output += `${NodeUtil.format(...args)}\n`;
            },
          }),
        ),
        v2Migrations,
      );
      assert.deepStrictEqual(
        steps.map((step) => step && { current: step.current, total: step.total }),
        v2Migrations.map((_, index) => ({ current: index + 1, total: v2Migrations.length })),
      );
      assert.isTrue(steps.some((step) => step?.long));
      assert.deepStrictEqual(loggedSteps, steps);
      assert.isNull(yield* Ref.get(current));
      assert.deepStrictEqual(
        yield* runMigrations().pipe(
          Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
        ),
        [],
      );
      assert.isNull(yield* Ref.get(current));
      assert.deepStrictEqual(yield* history, migrationManifest);
      assert.isAbove(yield* v2TableCount, 0);

      // query_only rejects BEGIN IMMEDIATE, which CLI startup would otherwise take on the live database.
      yield* sql`PRAGMA query_only = ON`;
      assert.deepStrictEqual(yield* runMigrations(), []);
      assert.deepStrictEqual(yield* history, migrationManifest);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect(
    "migrates execution identities atomically while preserving native sessions and opaque content",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 191 });
        yield* sql`CREATE TABLE orchestration_identity_fixture (
        partition TEXT NOT NULL, sequence INTEGER NOT NULL, provider_instance_id TEXT,
        source_provider_instance_id TEXT, target_provider_instance_id TEXT, payload_json TEXT,
        PRIMARY KEY (partition, sequence)
      ) WITHOUT ROWID`;
        const pairs = [
          ["codex", "codex-local"],
          ["hostDefault", "codex-managed"],
          ["claudeAgent", "claude-local"],
          ["hostClaude", "claude-managed"],
        ] as const;
        for (const [id] of pairs) {
          const payload = {
            providerInstanceId: id,
            driver: "codex",
            nativeThreadRef: { nativeId: id },
            modelSelection: { instanceId: id, model: "codex" },
            text: id,
            input: { instanceId: id },
          };
          for (const sequence of [0, 1])
            yield* sql`INSERT INTO orchestration_identity_fixture VALUES (${id}, ${sequence}, ${id}, ${id}, ${id}, ${JSON.stringify(payload)})`;
          yield* sql`INSERT INTO provider_session_runtime (thread_id, provider_name, adapter_key, status, last_seen_at, provider_instance_id, resume_cursor_json, runtime_payload_json)
          VALUES (${`import:${id}:native`}, 'codex', 'codex', 'idle', '2026-01-01', ${id}, '{"nativeId":"codex"}', ${JSON.stringify({ importedTranscripts: [{ provider: "codex", providerInstanceId: id, providerSessionId: id }] })})`;
        }
        yield* runMigrations();
        for (const [before, after] of pairs) {
          const rows = yield* sql<{
            provider_instance_id: string;
            source_provider_instance_id: string;
            target_provider_instance_id: string;
            payload_json: string;
          }>`SELECT * FROM orchestration_identity_fixture WHERE partition = ${before}`;
          assert.equal(rows.length, 2);
          for (const row of rows) {
            assert.equal(row.provider_instance_id, after);
            assert.equal(row.source_provider_instance_id, after);
            assert.equal(row.target_provider_instance_id, after);
            assert.deepEqual(JSON.parse(row.payload_json), {
              providerInstanceId: after,
              driver: "codex",
              nativeThreadRef: { nativeId: before },
              modelSelection: { instanceId: after, model: "codex" },
              text: before,
              input: { instanceId: before },
            });
          }
          const [runtime] = yield* sql<{
            thread_id: string;
            provider_instance_id: string;
            resume_cursor_json: string;
            runtime_payload_json: string;
          }>`SELECT * FROM provider_session_runtime WHERE thread_id = ${`import:${before}:native`}`;
          assert.equal(runtime!.provider_instance_id, after);
          assert.deepEqual(JSON.parse(runtime!.resume_cursor_json), { nativeId: "codex" });
          assert.equal(
            JSON.parse(runtime!.runtime_payload_json).importedTranscripts[0].providerInstanceId,
            after,
          );
          assert.equal(
            JSON.parse(runtime!.runtime_payload_json).importedTranscripts[0].providerSessionId,
            before,
          );
        }
        assert.deepEqual(yield* runMigrations(), []);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect(
    "rolls back scalar identities and the migration ledger when a stored record is malformed",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 191 });
        yield* sql`INSERT INTO provider_session_runtime (thread_id, provider_name, adapter_key, status, last_seen_at, provider_instance_id, runtime_payload_json)
        VALUES ('preserved', 'codex', 'codex', 'idle', '2026-01-01', 'codex', 'not json')`;
        assert.isTrue(Exit.isFailure(yield* Effect.exit(runMigrations())));
        const [row] = yield* sql<{
          provider_instance_id: string;
        }>`SELECT provider_instance_id FROM provider_session_runtime WHERE thread_id = 'preserved'`;
        assert.equal(row!.provider_instance_id, "codex");
        assert.isFalse((yield* history).some(([id]) => id === 192));
        yield* sql`UPDATE provider_session_runtime SET runtime_payload_json = '{}' WHERE thread_id = 'preserved'`;
        yield* runMigrations();
        const [recovered] = yield* sql<{
          provider_instance_id: string;
        }>`SELECT provider_instance_id FROM provider_session_runtime WHERE thread_id = 'preserved'`;
        assert.equal(recovered!.provider_instance_id, "codex-local");
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("keeps the migrations that finished before a later one failed", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 81 });
      yield* sql`CREATE TABLE orchestration_v2_projection_turn_item_counts (thread_id TEXT)`;

      const current = yield* Ref.make<Progress | null>(null);
      const exit = yield* Effect.exit(
        runMigrations().pipe(
          Effect.provideService(DatabaseMigrationProgress.DatabaseMigrationProgress, { current }),
        ),
      );

      assert.isTrue(Exit.isFailure(exit));
      assert.isNull(yield* Ref.get(current));
      assert.deepStrictEqual(
        yield* history,
        migrationManifest.filter(([id]) => id <= 84),
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("rejects unknown migrations but permits a lower partial target", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      assert.deepStrictEqual(yield* runMigrations({ toMigrationInclusive: 55 }), []);
      yield* sql`
        INSERT INTO effect_sql_migrations (migration_id, name)
        VALUES (${newerMigrationId}, 'NewerV2Migration')
      `;

      const failure = yield* Effect.flip(runMigrations());
      assert.equal(failure._tag, "MigrationError");
      assert.include(failure.message, `${newerMigrationId}_NewerV2Migration`);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("seeks one webhook task's claimed deliveries in delivery order", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      const rows = yield* sql<{ readonly detail: string }>`
        EXPLAIN QUERY PLAN
        SELECT delivery_id, task_json, request_json, state FROM scheduled_task_webhook_pending
        WHERE task_id = 'task' AND state IN ('dispatching', 'running', 'completed', 'failed')
        ORDER BY due_at, rowid LIMIT 1
      `;
      const details = rows.map((row) => row.detail);
      assert.isTrue(
        details.some(
          (detail) =>
            detail.includes("idx_webhook_pending_task_due") && detail.includes("task_id=?"),
        ),
        details.join("\n"),
      );
      assert.isFalse(
        details.some((detail) => detail.includes("TEMP B-TREE")),
        details.join("\n"),
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("seeks the provider thread that owns a native id, past malformed payloads", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations();
      yield* sql`
        INSERT INTO orchestration_v2_projection_provider_threads
          (provider_thread_id, thread_id, provider, status, updated_at, payload_json, driver, provider_instance_id)
        VALUES
          ('owned', 'thread-a', 'codex', 'idle', '2026-01-01', '{"nativeThreadRef":{"nativeId":"n1"}}', 'codex', 'codex'),
          ('broken', 'thread-b', 'codex', 'idle', '2026-01-01', 'not json', 'codex', 'codex')
      `;
      const rows = yield* sql<{ readonly detail: string }>`
        EXPLAIN QUERY PLAN
        SELECT 1 FROM orchestration_v2_projection_provider_threads
        WHERE driver = 'codex'
          AND provider_instance_id = 'codex'
          AND thread_id IS NOT 'thread-c'
          AND (
            CASE
              WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.nativeThreadRef.nativeId')
            END
          ) = 'n1'
        LIMIT 1
      `;
      const details = rows.map((row) => row.detail).join("\n");
      assert.include(details, "orchestration_v2_projection_provider_threads_native_id_idx");
      assert.include(details, "<expr>=?");
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("builds the latest authored message index past a malformed user message", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 189 });
      yield* sql`
        INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, role, streaming, created_at, updated_at, payload_json)
        VALUES ('broken', 'thread-a', 'user', 0, '2026-01-01', '2026-01-01', 'not json')
      `;

      yield* runMigrations({ toMigrationInclusive: 190 });

      const indexes = yield* sql`PRAGMA index_list(orchestration_v2_projection_messages)`;
      assert.include(
        indexes.map((index) => index.name),
        "orchestration_v2_projection_messages_latest_authored_idx",
      );
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect(
    "completes the synced schema from 192 without changing source messages or saved notices",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* runMigrations({ toMigrationInclusive: 192 });
        const payload = JSON.stringify({
          text: "Find `before\nold\\_東京\nafter`.",
          userEdit: "keep",
        });
        yield* sql`
        WITH RECURSIVE batch(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM batch WHERE n < 501)
        INSERT INTO orchestration_v2_projection_messages
          (message_id, thread_id, role, streaming, created_at, updated_at, payload_json, search_text)
        SELECT 'repair-' || n, 'preserved-thread', 'user', 0, '2026-12-01', '2026-12-01',
          ${payload}, 'stale' FROM batch
      `;
        const original = yield* sql`
        SELECT message_id, thread_id, role, streaming, created_at, updated_at, payload_json
        FROM orchestration_v2_projection_messages ORDER BY message_id
      `;
        assert.deepStrictEqual(yield* runMigrations(), [[193, "CompleteSyncedSchema"]]);
        assert.deepStrictEqual(
          yield* sql`
        SELECT message_id, thread_id, role, streaming, created_at, updated_at, payload_json
        FROM orchestration_v2_projection_messages ORDER BY message_id
      `,
          original,
        );
        assert.equal(
          (yield* sql<{ count: number }>`
        SELECT count(*) AS count FROM orchestration_v2_projection_messages
        WHERE search_text IS NULL AND cjk_bigrams = '東京'
      `)[0]?.count,
          501,
        );
        const indexes = yield* sql<{
          name: string;
        }>`SELECT name FROM sqlite_master WHERE type = 'index'`;
        for (const name of [
          "orchestration_v2_projection_messages_resuming_idx",
          "orchestration_v2_projection_subagents_running_native_idx",
        ])
          assert.include(
            indexes.map((index) => index.name),
            name,
          );
        assert.deepStrictEqual(
          (yield* sql<{
            name: string;
          }>`PRAGMA index_info(orchestration_v2_projection_provider_threads_session_idx)`).map(
            (column) => column.name,
          ),
          ["provider_session_id", "provider_thread_id"],
        );
        assert.deepStrictEqual(
          (yield* sql<{
            name: string;
          }>`PRAGMA index_info(orchestration_v2_projection_subagents_provider_thread_idx)`).map(
            (column) => column.name,
          ),
          ["provider_thread_id", "thread_id"],
        );
        yield* sql`INSERT INTO launch_notices
        (notice_key, caller_thread_id, thread_id, project_id, run_id, expires_at)
        VALUES ('notice', 'caller', 'thread', 'project', 'run', '2027-01-01')`;
        const notices = yield* sql`SELECT * FROM launch_notices`;
        assert.deepStrictEqual(yield* runMigrations(), []);
        assert.deepStrictEqual(yield* sql`SELECT * FROM launch_notices`, notices);
      }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("refreshes the search text of settled messages with multiline or quoted code", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 192 });
      const code = "Find `before\nold\\_東京\nafter`.";
      const stale = "Find `before\nold_東京\nafter`.";
      const quote = serializeAssistantCitation({
        version: 1,
        environmentId: EnvironmentId.make("environment"),
        threadId: ThreadId.make("thread"),
        messageId: MessageId.make("message"),
        text: "東京",
        start: 0,
        end: 2,
        prefix: "",
        suffix: "",
      });
      const insert = (
        id: string,
        streaming: number,
        text: string,
        searchText: string | null,
      ) => sql`
        INSERT INTO orchestration_v2_projection_messages (
          message_id, thread_id, role, streaming, created_at, updated_at, payload_json, search_text
        ) VALUES (
          ${id}, 'thread', 'user', ${streaming}, '2026-12-01T00:00:00.000Z',
          '2026-12-01T00:00:00.000Z', ${JSON.stringify({ text })}, ${searchText}
        )
      `;
      yield* insert("code", 0, code, stale);
      yield* insert("quote", 0, `See \`${quote}\`.`, null);
      yield* insert("streaming", 1, code, stale);

      yield* runMigrations({ toMigrationInclusive: 193 });

      const rows = yield* sql`
        SELECT message_id, search_text, cjk_bigrams
        FROM orchestration_v2_projection_messages ORDER BY message_id
      `;
      assert.deepStrictEqual(rows, [
        { message_id: "code", search_text: null, cjk_bigrams: "東京" },
        { message_id: "quote", search_text: "See `東京`.", cjk_bigrams: "東京" },
        { message_id: "streaming", search_text: stale, cjk_bigrams: null },
      ]);
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );

  it.effect("strips image bytes stored before #49136 from tool rows with a viewedImagePath", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* runMigrations({ toMigrationInclusive: 131 });
      const data = "iVBORw0KGgo".padEnd(4096, "A");
      const payload = {
        id: "item-read",
        threadId: "thread-1",
        type: "dynamic_tool",
        status: "completed",
        toolName: "Read",
        viewedImagePath: "/repo/shot.png",
        input: { file_path: "/repo/shot.png" },
        output: {
          content: [{ type: "image", source: { type: "base64", data, media_type: "image/png" } }],
          structuredContent: { type: "image", file: { type: "image/png", sizeBytes: 3072 } },
        },
      };
      yield* sql`
        INSERT INTO orchestration_v2_projection_turn_items (
          turn_item_id, thread_id, ordinal, type, status, updated_at, payload_json
        )
        VALUES (
          'item-read', 'thread-1', 1, 'dynamic_tool', 'completed',
          '2026-12-01T00:00:00.000Z', ${JSON.stringify(payload)}
        )
      `;
      yield* sql`
        INSERT INTO orchestration_events (
          event_id, aggregate_kind, stream_id, stream_version, event_type, occurred_at,
          command_id, causation_event_id, correlation_id, actor_kind, payload_json, metadata_json,
          application_event_version
        )
        VALUES (
          'event-read', 'thread', 'thread-1', 0, 'turn-item.updated', '2026-12-01T00:00:00.000Z',
          NULL, NULL, NULL, 'provider', ${JSON.stringify(payload)}, '{}', 2
        )
      `;

      yield* runMigrations();

      const [row] = yield* sql<{ readonly payload_json: string }>`
        SELECT payload_json FROM orchestration_v2_projection_turn_items
        WHERE turn_item_id = 'item-read'
      `;
      const source = JSON.parse(row!.payload_json).output.content[0].source;
      assert.isUndefined(source.data);
      assert.strictEqual(source.sizeBytes, 3072);
      const [event] = yield* sql<{ readonly payload_json: string }>`
        SELECT payload_json FROM orchestration_events WHERE event_id = 'event-read'
      `;
      assert.deepStrictEqual(JSON.parse(event!.payload_json), JSON.parse(row!.payload_json));
    }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
  );
});

// The npm launcher reads the highest migration id from these file names.
it.effect("registers every migration file", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(import.meta.dirname, "Migrations");
    const files = (yield* fs.readDirectory(dir)).flatMap((name) => {
      const match = /^(\d+)_(\w+)\.ts$/.exec(name);
      return match ? [[Number(match[1]), match[2]] as const] : [];
    });
    assert.deepStrictEqual(
      files.toSorted(([a], [b]) => a - b),
      migrationManifest,
    );
  }).pipe(Effect.provide(NodeServices.layer)),
);
