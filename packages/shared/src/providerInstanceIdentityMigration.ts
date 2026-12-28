/** Only startup/storage migrations may translate retired execution-instance IDs. */
export const executionInstanceRenames = [
  ["codex", "codex-local"],
  ["hostDefault", "codex-managed"],
  ["claudeAgent", "claude-local"],
  ["hostClaude", "claude-managed"],
] as const;

function migrateExecutionInstanceId(value: unknown): unknown {
  return executionInstanceRenames.find(([from]) => from === value)?.[1] ?? value;
}

const identityFields = new Set([
  "instanceId",
  "providerInstanceId",
  "sourceProviderInstanceId",
  "targetProviderInstanceId",
  "stickyActiveProvider",
  "activeProvider",
]);
const recordFields = new Set([
  "modelSelection",
  "defaultModelSelection",
  "textGenerationModelSelection",
  "runtime",
  "thread",
  "run",
  "attempt",
  "session",
  "providerThread",
  "request",
  "payload",
  "stickyModelSelection",
  "fallbackModelSelection",
  "sourceControlWriterModelSelection",
  "reviewGuideModelSelection",
  "speechPostProcessingModelSelection",
]);
const collectionFields = new Set([
  "modelSelections",
  "multipleModelSelections",
  "importedTranscripts",
  "codexMcpToolApprovals",
]);

function mapUnchanged(items: readonly unknown[], transform: (item: unknown) => unknown) {
  const next = items.map(transform);
  return next.every((item, index) => item === items[index]) ? items : next;
}

/** Walk owned DTO fields, never message text, tool input, model IDs, or driver names. */
export function migrateExecutionRecord(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  let result: Record<string, unknown> | undefined;
  for (const [key, item] of Object.entries(value)) {
    const next = identityFields.has(key)
      ? migrateExecutionInstanceId(item)
      : recordFields.has(key)
        ? migrateExecutionRecord(item)
        : collectionFields.has(key) && Array.isArray(item)
          ? mapUnchanged(item, migrateExecutionRecord)
          : item;
    if (next !== item) {
      result ??= { ...value };
      result[key] = next;
    }
  }
  return result ?? value;
}

function migrateExecutionInstanceMap(value: unknown): unknown {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return value;
  const entries = Object.entries(value);
  if (!entries.some(([key]) => migrateExecutionInstanceId(key) !== key)) return value;
  const result: Record<string, unknown> = {};
  for (const [key, item] of entries) {
    const next = String(migrateExecutionInstanceId(key));
    if (Object.hasOwn(result, next)) throw new Error(`Conflicting execution instance: ${next}`);
    result[next] = item;
  }
  return result;
}

export function migrateExecutionSettings(value: unknown): unknown {
  const migrated = migrateExecutionRecord(value);
  if (migrated === null || typeof migrated !== "object" || Array.isArray(migrated)) return migrated;
  let result: Record<string, unknown> | undefined;
  for (const [key, item] of Object.entries(migrated)) {
    const next = [
      "providerInstances",
      "managedUsageAccess",
      "providerModelPreferences",
      "textGenerators",
    ].includes(key)
      ? migrateExecutionInstanceMap(item)
      : key === "projectSettingsOverrides" && item !== null && typeof item === "object"
        ? mapOverrides(item)
        : ["favorites", "modelFavorites"].includes(key) && Array.isArray(item)
          ? mapUnchanged(item, (favorite: unknown) => {
              if (favorite === null || typeof favorite !== "object" || !("provider" in favorite))
                return favorite;
              const provider = migrateExecutionInstanceId(favorite.provider);
              return provider === favorite.provider ? favorite : { ...favorite, provider };
            })
          : item;
    if (next !== item) {
      result ??= { ...migrated };
      result[key] = next;
    }
  }
  return result ?? migrated;
}

/** The storage owner calls this before decoding and persists the result before adoption. */
export function migrateExecutionDrafts(value: unknown): unknown {
  const migrated = migrateExecutionRecord(value);
  if (migrated === null || typeof migrated !== "object" || Array.isArray(migrated)) return migrated;
  let result: Record<string, unknown> | undefined;
  for (const [key, item] of Object.entries(migrated)) {
    let next = item;
    if (
      [
        "draftsByThreadKey",
        "draftThreadsByThreadKey",
        "drafts",
        "signedOutDrafts",
        "signedOut",
      ].includes(key) &&
      item !== null &&
      typeof item === "object"
    ) {
      const entries = Object.entries(item);
      const mapped = entries.map(([id, draft]) => [id, migrateExecutionDrafts(draft)] as const);
      if (mapped.some(([, draft], index) => draft !== entries[index]?.[1]))
        next = Object.fromEntries(mapped);
    } else if (["modelSelectionByProvider", "stickyModelSelectionByProvider"].includes(key)) {
      const entries = migrateExecutionInstanceMap(item);
      if (entries !== null && typeof entries === "object") {
        const mapped = Object.entries(entries).map(
          ([id, selection]) => [id, migrateExecutionRecord(selection)] as const,
        );
        next =
          entries !== item ||
          mapped.some(([id, selection]) => selection !== (entries as Record<string, unknown>)[id])
            ? Object.fromEntries(mapped)
            : item;
      }
    } else if (
      [
        "modelOptionMemory",
        "modelOptionsByProvider",
        "modelOptionsByModelByProvider",
        "stickyOptionsByModelByProvider",
      ].includes(key)
    ) {
      next = migrateExecutionInstanceMap(item);
    } else if (key === "state") {
      next = migrateExecutionDrafts(item);
    } else if (
      ["unreadableDrafts", "queuedMessages", "unreadableQueuedMessages"].includes(key) &&
      Array.isArray(item)
    ) {
      next = mapUnchanged(item, migrateExecutionDrafts);
    } else if (["draft", "message"].includes(key)) {
      next = migrateExecutionDrafts(item);
    }
    if (next !== item) {
      result ??= { ...migrated };
      result[key] = next;
    }
  }
  return result ?? migrated;
}

function mapOverrides(value: object): unknown {
  const entries = Object.entries(value);
  const next = entries.map(([id, overrides]) => [id, migrateExecutionSettings(overrides)] as const);
  return next.every(([, item], index) => item === entries[index]?.[1])
    ? value
    : Object.fromEntries(next);
}
