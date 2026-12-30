import { AuthOrchestrationReadScope } from "@t3tools/contracts/auth";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig } from "@t3tools/contracts/server";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  resolveUsageAccess,
  saveUsageAccess,
  unansweredUsageAccessRequests,
} from "./usageAccess.ts";

describe("resolveUsageAccess", () => {
  it.each(["offline"] as const)(
    "reports %s connections without a session instead of keeping totals pending",
    (connectionPhase) => {
      expect(
        resolveUsageAccess({ connectionPhase, session: null, hasSessionError: false }),
      ).toEqual({
        canReadDiagnostics: false,
        isPending: false,
        error: "This environment is not connected.",
      });
    },
  );

  it.each(["connected"] as const)("waits for a session check while %s", (connectionPhase) => {
    expect(resolveUsageAccess({ connectionPhase, session: null, hasSessionError: false })).toEqual({
      canReadDiagnostics: false,
      isPending: true,
      error: null,
    });
  });

  it("distinguishes a failed check from a resolved grant without diagnostics access", () => {
    const denied = resolveUsageAccess({
      connectionPhase: "connected",
      session: {
        authenticated: true,
        scopes: [AuthOrchestrationReadScope],
        auth: { serverUpdateScope: "environment:maintain" },
      },
      hasSessionError: false,
    });
    const failed = resolveUsageAccess({
      connectionPhase: "connected",
      session: null,
      hasSessionError: true,
    });

    expect(denied).toEqual({
      canReadDiagnostics: false,
      isPending: false,
      error: "This connection does not have access to diagnostics and usage.",
    });
    expect(failed).toEqual({
      canReadDiagnostics: false,
      isPending: false,
      error: "Could not check this connection's access to diagnostics and usage.",
    });
  });
});

describe("unansweredUsageAccessRequests", () => {
  const codex = ProviderInstanceId.make("codex-local");
  const custom = ProviderInstanceId.make("codex_work");
  const request = (instanceId: ProviderInstanceId) => ({
    instanceId,
    driver: ProviderDriverKind.make("codex"),
    provider: "codex" as const,
    paths: [],
  });
  const summary = { accessRequests: [request(codex), request(custom)] };
  const config = (
    providerInstances: Record<string, { driver: string; usageAccess?: "allowed" | "denied" }>,
    providers: ReadonlyArray<{ instanceId: ProviderInstanceId; enabled: boolean }>,
  ) => ({ settings: { providerInstances }, providers }) as unknown as ServerConfig;
  const live = [
    { instanceId: codex, enabled: true },
    { instanceId: custom, enabled: true },
  ];

  it("asks about live agents that have no saved answer", () => {
    expect(
      unansweredUsageAccessRequests({ canAnswer: true, summary, config: config({}, live) }).map(
        (entry) => entry.instanceId,
      ),
    ).toEqual([codex, custom]);
  });

  it("drops an agent answered since the summary was scanned", () => {
    const answered = config({ [codex]: { driver: "codex", usageAccess: "denied" } }, live);
    expect(
      unansweredUsageAccessRequests({ canAnswer: true, summary, config: answered }).map(
        (entry) => entry.instanceId,
      ),
    ).toEqual([custom]);
  });

  it("uses the independent grant for a managed provider", () => {
    const managed = ProviderInstanceId.make("claude-managed");
    const managedConfig = {
      settings: {
        providerInstances: { "claude-managed": { driver: "claudeAgent" } },
        managedUsageAccess: { "claude-managed": "allowed" },
      },
      providers: [{ instanceId: managed, enabled: true }],
    } as unknown as ServerConfig;
    expect(
      unansweredUsageAccessRequests({
        canAnswer: true,
        summary: { accessRequests: [request(managed)] },
        config: managedConfig,
      }),
    ).toEqual([]);
  });
});

describe("saveUsageAccess", () => {
  it("writes one merged managed grant map per environment without overwriting revoked grants", async () => {
    const first = EnvironmentId.make("first");
    const second = EnvironmentId.make("second");
    const prompts = [
      [first, "codex-managed"],
      [first, "claude-managed"],
      [first, "hostOntoScience"],
      [second, "codex-managed"],
    ].map(([environmentId, instanceId]) => ({
      environmentId: EnvironmentId.make(environmentId!),
      environmentLabel: environmentId!,
      instanceId: ProviderInstanceId.make(instanceId!),
      driver: ProviderDriverKind.make("codex"),
    }));
    const readConfig = () =>
      ({
        settings: {
          providerInstances: {},
          managedUsageAccess: {
            "codex-managed": "allowed",
            "claude-managed": "allowed",
            hostOntoScience: "allowed",
          },
        },
      }) as unknown as Pick<ServerConfig, "settings">;
    const mutate = vi.fn(async () => AsyncResult.success(undefined));
    const updateManaged = vi.fn<Parameters<typeof saveUsageAccess>[4]>(async () =>
      AsyncResult.success(undefined),
    );
    expect(
      await saveUsageAccess(
        prompts,
        (prompt) => prompt.instanceId === "claude-managed",
        readConfig,
        mutate,
        updateManaged,
      ),
    ).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
    expect(updateManaged.mock.calls.map(([target]) => target)).toEqual([
      {
        environmentId: first,
        input: {
          patch: {
            managedUsageAccess: {
              "codex-managed": "denied",
              "claude-managed": "allowed",
              hostOntoScience: "denied",
            },
          },
        },
      },
      {
        environmentId: second,
        input: {
          patch: {
            managedUsageAccess: {
              "codex-managed": "denied",
              "claude-managed": "allowed",
              hostOntoScience: "allowed",
            },
          },
        },
      },
    ]);
  });
});
