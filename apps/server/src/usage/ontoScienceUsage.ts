import type { ProviderUsageReader, UsageRecord } from "@t3tools/provider-core/server/usage";
import { UsageReadError } from "@t3tools/contracts/usage";
import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../config.ts";

const MAX_RECORDS = 20_000;
type Row = {
  turnId: string;
  sessionId: string;
  model: string;
  timestamp: string;
  inputTokens: number;
  cachedInputTokens: number | null;
  outputTokens: number;
  reasoningTokens: number | null;
};

export const ontoScienceUsageReader: ProviderUsageReader<
  unknown,
  SqlClient.SqlClient | Path.Path | ServerConfig.ServerConfig
> = {
  kind: "scan",
  provider: "ontoscience",
  scan: Effect.fn("ontoScienceUsageReader.scan")(function* ({
    instances,
    windowStartMs,
    retentionCutoffMs,
  }) {
    if (instances.length === 0) return [];
    const sql = yield* SqlClient.SqlClient;
    const path = yield* Path.Path;
    const config = yield* ServerConfig.ServerConfig;
    const since = DateTime.formatIso(
      DateTime.makeUnsafe(Math.max(windowStartMs, retentionCutoffMs)),
    );
    return yield* Effect.forEach(instances, (instance) =>
      Effect.gen(function* () {
        // Reuse the native usage expression index to seek directly into the requested
        // window per authorized thread, without reading message bodies or old turns.
        const rows = yield* sql<Row>`
        SELECT turn.provider_turn_id AS turnId, turn.thread_id AS sessionId,
          json_extract(turn.payload_json, '$.model') AS model,
          json_extract(turn.payload_json, '$.tokenUsage.updatedAt') AS timestamp,
          json_extract(turn.payload_json, '$.tokenUsage.inputTokens') AS inputTokens,
          json_extract(turn.payload_json, '$.tokenUsage.cachedInputTokens') AS cachedInputTokens,
          json_extract(turn.payload_json, '$.tokenUsage.outputTokens') AS outputTokens,
          json_extract(turn.payload_json, '$.tokenUsage.reasoningOutputTokens') AS reasoningTokens
        FROM orchestration_v2_projection_provider_threads AS thread
          INDEXED BY orchestration_v2_projection_provider_threads_instance_status_idx
        CROSS JOIN orchestration_v2_projection_provider_turns AS turn
          INDEXED BY orchestration_v2_projection_provider_turns_usage_idx
          ON turn.provider_thread_id = thread.provider_thread_id
        WHERE thread.provider_instance_id = ${instance.instanceId}
          AND json_extract(turn.payload_json, '$.tokenUsage') IS NOT NULL
          AND (CASE
            WHEN lower(json_extract(turn.payload_json, '$.tokenUsage.updatedAt')) = 'now' THEN NULL
            ELSE julianday(json_extract(turn.payload_json, '$.tokenUsage.updatedAt'))
          END) >= julianday(${since})
          AND json_extract(turn.payload_json, '$.tokenUsage.inputTokens') IS NOT NULL
          AND json_extract(turn.payload_json, '$.tokenUsage.outputTokens') IS NOT NULL
        LIMIT ${MAX_RECORDS + 1}
      `;
        const records: UsageRecord[] = rows.slice(0, MAX_RECORDS).map((row) => {
          const timestampMs = Date.parse(row.timestamp);
          if (
            !row.model ||
            !Number.isFinite(timestampMs) ||
            !Number.isSafeInteger(row.inputTokens) ||
            row.inputTokens < 0 ||
            !Number.isSafeInteger(row.outputTokens) ||
            row.outputTokens < 0 ||
            !Number.isSafeInteger(row.cachedInputTokens ?? 0) ||
            (row.cachedInputTokens ?? 0) < 0 ||
            !Number.isSafeInteger(row.reasoningTokens ?? 0) ||
            (row.reasoningTokens ?? 0) < 0
          ) {
            throw new Error("Invalid native OntoScience usage record.");
          }
          const cachedInputTokens = Math.min(row.inputTokens, row.cachedInputTokens ?? 0);
          return {
            provider: "ontoscience",
            timestampMs,
            model: row.model,
            sessionId: row.sessionId,
            totals: {
              uncachedInputTokens: row.inputTokens - cachedInputTokens,
              cachedInputTokens,
              cacheCreationTokens: 0,
              outputTokens: row.outputTokens,
              reasoningTokens: Math.min(row.outputTokens, row.reasoningTokens ?? 0),
            },
            reportedCostUsd: null,
            speed: "standard",
            dedupeKey: `ontoscience:turn:${row.turnId}`,
          };
        });
        return {
          dir: config.stateDir,
          sourceId: `${instance.instanceId}:native-turns`,
          files: [{ path: path.join(config.stateDir, "statev2.sqlite"), records }],
          ...(rows.length > MAX_RECORDS
            ? {
                status: "partial" as const,
                message: "Native usage exceeds the scan budget. Narrow the requested date range.",
              }
            : {}),
        };
      }),
    ).pipe(
      Effect.catchCause((cause) =>
        Effect.fail(
          new UsageReadError({
            reason: "scanFailed",
            detail: "Native OntoScience turn usage could not be read.",
            cause,
          }),
        ),
      ),
    );
  }),
};
