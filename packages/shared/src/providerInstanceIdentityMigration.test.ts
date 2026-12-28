import { describe, expect, it } from "vite-plus/test";
import {
  migrateExecutionDrafts,
  migrateExecutionRecord,
  migrateExecutionSettings,
} from "./providerInstanceIdentityMigration.ts";

describe("execution instance identity migration", () => {
  it("migrates owned settings and nested project selections without changing credentials or driver configs", () => {
    const config = {
      driver: "codex",
      config: { providerInstanceId: "codex", model: "hostDefault" },
      env: [{ name: "TOKEN", value: "codex" }],
    };
    const old = {
      providerInstances: { codex: config },
      managedUsageAccess: { hostClaude: "allowed" },
      defaultModelSelection: { instanceId: "hostDefault", model: "codex" },
      fallbackModelSelection: { instanceId: "claudeAgent", model: "hostClaude" },
      textGenerators: { codex: { enabled: true } },
      sourceControlWriterModelSelection: { instanceId: "codex", model: "sol" },
      favorites: [{ provider: "codex", model: "sol" }],
      projectSettingsOverrides: {
        project: {
          providerInstances: { hostDefault: config },
          reviewGuideModelSelection: { instanceId: "hostClaude", model: "fable" },
        },
      },
      custom: { instanceId: "codex" },
    };
    const next = migrateExecutionSettings(old) as any;
    expect(next.providerInstances["codex-local"]).toBe(config);
    expect(next.managedUsageAccess).toEqual({ "claude-managed": "allowed" });
    expect(next.defaultModelSelection).toEqual({ instanceId: "codex-managed", model: "codex" });
    expect(next.fallbackModelSelection).toEqual({
      instanceId: "claude-local",
      model: "hostClaude",
    });
    expect(next.sourceControlWriterModelSelection.instanceId).toBe("codex-local");
    expect(next.textGenerators).toEqual({ "codex-local": { enabled: true } });
    expect(next.favorites).toEqual([{ provider: "codex-local", model: "sol" }]);
    expect(next.projectSettingsOverrides.project.reviewGuideModelSelection.instanceId).toBe(
      "claude-managed",
    );
    expect(next.custom).toBe(old.custom);
    expect(migrateExecutionSettings(next)).toBe(next);
    expect(old.providerInstances.codex).toBe(config);
  });
  it("preserves drafts, option memory and signed-out account drafts with exact execution identities", () => {
    const draft = {
      text: "hostDefault",
      activeProvider: "codex",
      modelSelectionByProvider: { codex: { instanceId: "codex", model: "sol" } },
      modelSelection: { instanceId: "hostClaude", model: "fable" },
    };
    const old = {
      version: 9,
      state: {
        draftsByThreadKey: { "import:codex:native": draft },
        stickyActiveProvider: "claudeAgent",
        stickyOptionsByModelByProvider: { claudeAgent: { fable: [] } },
      },
      signedOutDrafts: {
        account: {
          drafts: { thread: draft },
          queuedMessages: [
            { modelSelection: { instanceId: "hostDefault", model: "sol" }, text: "codex" },
          ],
        },
      },
    };
    const next = migrateExecutionDrafts(old) as any;
    expect(next.state.draftsByThreadKey["import:codex:native"].activeProvider).toBe("codex-local");
    expect(
      next.state.draftsByThreadKey["import:codex:native"].modelSelectionByProvider["codex-local"]
        .instanceId,
    ).toBe("codex-local");
    expect(next.state.stickyOptionsByModelByProvider).toEqual({ "claude-local": { fable: [] } });
    expect(next.signedOutDrafts.account.drafts.thread.modelSelection.instanceId).toBe(
      "claude-managed",
    );
    expect(next.signedOutDrafts.account.queuedMessages[0]).toEqual({
      modelSelection: { instanceId: "codex-managed", model: "sol" },
      text: "codex",
    });
    expect(migrateExecutionDrafts(next)).toBe(next);
  });
  it("does not rewrite native IDs, message text, model IDs or tool input", () => {
    const old = {
      providerInstanceId: "hostDefault",
      driver: "codex",
      nativeThreadRef: { driver: "codex", nativeId: "hostDefault" },
      input: { instanceId: "codex" },
      text: "claudeAgent",
      modelSelection: { instanceId: "codex", model: "hostDefault" },
    };
    expect(migrateExecutionRecord(old)).toEqual({
      ...old,
      providerInstanceId: "codex-managed",
      modelSelection: { instanceId: "codex-local", model: "hostDefault" },
    });
  });
  it("rejects conflicting old and current settings instead of silently discarding either", () => {
    expect(() =>
      migrateExecutionSettings({ providerInstances: { codex: {}, "codex-local": {} } }),
    ).toThrow("Conflicting execution instance");
  });
});
