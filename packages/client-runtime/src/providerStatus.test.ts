import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import {
  getManagedProviderInstanceSummary,
  getProviderSummary,
  managedProviderStatusTone,
} from "./providerStatus.ts";

const provider: ServerProvider = {
  instanceId: ProviderInstanceId.make("codex-local"),
  driver: ProviderDriverKind.make("codex"),
  enabled: true,
  installed: true,
  version: "1.0.0",
  status: "ready",
  auth: { status: "authenticated", label: "ChatGPT" },
  checkedAt: "2026-08-23T00:00:00.000Z",
  models: [],
  slashCommands: [],
  skills: [],
};

describe("getProviderSummary", () => {
  it("does not hide a provider error behind a previous authenticated state", () => {
    expect(
      getProviderSummary({
        ...provider,
        status: "error",
        message: "The provider process failed to start.",
      }),
    ).toEqual({
      headline: "Unavailable",
      detail: "The provider process failed to start.",
    });
  });

  it("keeps authentication failures actionable when their provider status is error", () => {
    expect(
      getProviderSummary({
        ...provider,
        status: "error",
        auth: { status: "unauthenticated" },
        message: "Run codex login.",
      }),
    ).toEqual({
      headline: "Not signed in",
      detail: "Run codex login.",
    });
  });
});

describe("getManagedProviderInstanceSummary", () => {
  it("does not report a healthy managed provider as not checked yet", () => {
    const managed = {
      ...provider,
      status: "disabled" as const,
      auth: { status: "unknown" as const },
      models: [{} as ServerProvider["models"][number]],
    };

    expect(getManagedProviderInstanceSummary(managed, true)).toEqual({
      headline: "Ready",
      detail: "Managed by OntoScience",
    });
    expect(managedProviderStatusTone(managed, true)).toBe("success");
  });

  it("keeps an empty managed catalog actionable", () => {
    const managed = { ...provider, status: "disabled" as const, models: [] };

    expect(getManagedProviderInstanceSummary(managed, true)).toEqual({
      headline: "Unavailable",
      detail: "No managed models are currently available.",
    });
    expect(managedProviderStatusTone(managed, true)).toBe("warning");
  });
});
