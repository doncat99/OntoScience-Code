import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import { fromLenientJson } from "@t3tools/shared/schemaJson";
import {
  executionInstanceRenames,
  migrateExecutionSettings,
} from "@t3tools/shared/providerInstanceIdentityMigration";
import * as ProviderCredentialStore from "../provider/ProviderCredentialStore.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import { instanceDirectory } from "../usage/CodexSampleUsage.ts";

const decodeSettings = Schema.decodeEffect(fromLenientJson(Schema.Unknown));
const encodeSettings = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

export class ExecutionIdentityMigrationError extends Schema.TaggedError<ExecutionIdentityMigrationError>()(
  "ExecutionIdentityMigrationError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Execution identity migration failed. Original settings and credentials have been preserved; resolve the reported conflict and restart.";
  }
}

class ExecutionIdentityConflictError extends Schema.TaggedError<ExecutionIdentityConflictError>()(
  "ExecutionIdentityConflictError",
  { instanceId: Schema.String, resource: Schema.String },
) {
  override get message() {
    return `Conflicting ${this.resource} for ${this.instanceId}. Both original resources were preserved.`;
  }
}

export const migrateExecutionIdentityFiles = Effect.fn("migrateExecutionIdentityFiles")(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const config = yield* ServerConfig.ServerConfig;
    const secrets = yield* ServerSecretStore.ServerSecretStore;
    const raw = (yield* fs.exists(config.settingsPath))
      ? yield* fs.readFileString(config.settingsPath)
      : null;
    const original = raw === null ? null : yield* decodeSettings(raw);
    const migrated = yield* Effect.try({
      try: () => migrateExecutionSettings(original),
      catch: (cause) => new ExecutionIdentityMigrationError({ cause }),
    });
    if (migrated !== original && raw !== null) {
      const backup = `${config.settingsPath}.before-execution-identity-192`;
      if (!(yield* fs.exists(backup)))
        yield* fs.writeFileString(backup, raw, { flag: "wx", mode: 0o600 });
    }
    const secretMoves: Array<readonly [string, string]> = [];
    if (secrets.directory && (yield* fs.exists(secrets.directory))) {
      for (const file of yield* fs.readDirectory(secrets.directory)) {
        if (!file.endsWith(".bin")) continue;
        const name = file.slice(0, -4);
        for (const [from, to] of executionInstanceRenames) {
          const encodedFrom = Buffer.from(from).toString("base64url");
          const encodedTo = Buffer.from(to).toString("base64url");
          for (const prefix of ["provider-env-", "provider-config-"]) {
            if (!name.startsWith(`${prefix}${encodedFrom}-`)) continue;
            const target = `${prefix}${encodedTo}-${name.slice(prefix.length + encodedFrom.length + 1)}`;
            const source = yield* secrets.get(name);
            if (Option.isNone(source)) continue;
            const existing = yield* secrets.get(target);
            if (
              Option.isSome(existing) &&
              !Buffer.from(existing.value).equals(Buffer.from(source.value))
            ) {
              return yield* new ExecutionIdentityConflictError({
                instanceId: to,
                resource: "credential",
              });
            }
            if (Option.isNone(existing)) yield* secrets.set(target, source.value);
            secretMoves.push([name, target]);
          }
        }
      }
    }
    for (const [from, to] of executionInstanceRenames) {
      for (const namespace of ["codex-chatgpt", "codex-chatgpt-registration"]) {
        const sourceStore = yield* ProviderCredentialStore.make(namespace, from);
        const targetStore = yield* ProviderCredentialStore.make(namespace, to);
        const source = yield* sourceStore.get;
        if (Option.isNone(source)) continue;
        const target = yield* targetStore.get;
        if (Option.isSome(target) && !Buffer.from(target.value).equals(Buffer.from(source.value)))
          return yield* new ExecutionIdentityConflictError({
            instanceId: to,
            resource: "sign-in credential",
          });
        if (Option.isNone(target)) yield* targetStore.set(source.value);
        secretMoves.push([sourceStore.binding.key, targetStore.binding.key]);
      }
    }
    for (const [from, to] of executionInstanceRenames) {
      for (const [source, target] of [
        [
          path.join(config.stateDir, "providers", "codex", from),
          path.join(config.stateDir, "providers", "codex", to),
        ],
        [
          instanceDirectory(path, config.stateDir, from),
          instanceDirectory(path, config.stateDir, to),
        ],
      ] as const) {
        if (!(yield* fs.exists(source))) continue;
        if (yield* fs.exists(target))
          return yield* new ExecutionIdentityConflictError({
            instanceId: to,
            resource: "execution directory",
          });
        yield* fs.makeDirectory(path.dirname(target), { recursive: true });
        yield* fs.rename(source, target);
      }
    }
    if (migrated !== original) {
      yield* writeFileStringAtomically({
        filePath: config.settingsPath,
        contents: `${yield* encodeSettings(migrated)}\n`,
      });
    }
    for (const [source] of secretMoves) yield* secrets.remove(source);
  },
  Effect.mapError((cause) => new ExecutionIdentityMigrationError({ cause })),
);
