import { expect, it } from "vite-plus/test";
import {
  t3ModelIdentity,
  t3ModelTarget,
  availableT3ChatModels,
  projectT3Providers,
  projectT3ExecutionAgent,
  requireT3ChatModelSelection,
  resolveT3ProviderInstanceId,
} from "./index.ts";
const provider = (instanceId: string, overrides = {}) => ({
  instanceId,
  driver: "codex",
  displayName: instanceId,
  enabled: true,
  installed: true,
  version: "1",
  status: "ready",
  auth: { status: "authenticated", account: { email: "private@example.test" } },
  runtimePaths: { home: "/private/account" },
  models: [{ slug: "native", name: "Native" }],
  ...overrides,
});
it("keeps channel-qualified identities lossless and distinct for the same model", () => {
  const ids = ["default", "openrouter", "local:/ollama"].map((binding) =>
    t3ModelIdentity(binding, "vendor/gpt-6-sol"),
  );
  expect(new Set(ids).size).toBe(3);
  expect(ids.map(t3ModelTarget)).toEqual(
    ["default", "openrouter", "local:/ollama"].map((bindingId) => ({
      bindingId,
      modelId: "vendor/gpt-6-sol",
    })),
  );
  for (const invalid of [
    "",
    "model-bank:default:model",
    "model-bank::model",
    "model-bank:local:",
    "model-bank:local:a:b",
    "model-bank:%ZZ:a",
  ]) {
    expect(() => t3ModelTarget(invalid)).toThrow();
  }
});

it("validates the exact saved provider and model against the T3 catalog", () => {
  const catalog = { providers: [provider("hostOntoScience"), provider("personal")] };
  expect(requireT3ChatModelSelection(catalog, "default", { model: "native" })).toEqual({
    instanceId: "hostOntoScience",
    model: "native",
    options: [],
  });
  expect(requireT3ChatModelSelection(catalog, "personal", { model: "native" }).instanceId).toBe(
    "personal",
  );
});

it("routes OntoScience only through its independent native provider", () => {
  const catalog = {
    providers: [
      provider("codex-managed", { models: [{ slug: "responses", name: "Responses" }] }),
      provider("claude-managed", { models: [{ slug: "tool-use", name: "Tool use" }] }),
      provider("hostOntoScience", { models: [{ slug: "native-chat", name: "Native chat" }] }),
    ],
  };
  expect(
    requireT3ChatModelSelection(catalog, "ontoscience", { model: "native-chat" }).instanceId,
  ).toBe("hostOntoScience");
  expect(() =>
    requireT3ChatModelSelection(catalog, "ontoscience", { model: "responses" }),
  ).toThrow();
  expect(() =>
    requireT3ChatModelSelection(catalog, "ontoscience", { model: "tool-use" }),
  ).toThrow();
});

it("keeps a shared OntoScience model on its independent provider", () => {
  const catalog = {
    providers: [provider("hostOntoScience", { models: [{ slug: "shared", name: "Shared" }] })],
  };
  expect(requireT3ChatModelSelection(catalog, "ontoscience", { model: "shared" }).instanceId).toBe(
    "hostOntoScience",
  );
});

it.each([
  ["missing", { model: "native" }],
  ["codex-managed", { model: "missing" }],
  ["codex-managed", undefined],
  ["codex-managed", { model: "" }],
] as const)(
  "rejects an unusable saved selection without substituting another model: %s",
  (id, prefs) => {
    expect(() =>
      requireT3ChatModelSelection({ providers: [provider("codex-managed")] }, id, prefs),
    ).toThrow();
  },
);

it("rejects unavailable and ambiguous providers even when another provider is ready", () => {
  expect(() =>
    requireT3ChatModelSelection(
      { providers: [provider("offline", { installed: false }), provider("ready")] },
      "offline",
      { model: "native" },
    ),
  ).toThrow();
  expect(() =>
    requireT3ChatModelSelection({ providers: [provider("same"), provider("same")] }, "same", {
      model: "native",
    }),
  ).toThrow();
});

it("projects independent OntoScience, Codex, and Claude provider entries", () => {
  const agents = projectT3Providers({
    providers: [
      provider("codexWork"),
      provider("codex-managed"),
      provider("claude-managed"),
      provider("hostOntoScience"),
      provider("claude-local"),
      provider("codexPersonal"),
    ],
  });
  expect(agents.map((agent) => agent.id)).toEqual(["codex", "claude", "ontoscience"]);
  expect(agents.every((agent) => agent.available)).toBe(true);
  expect(agents[0]?.models).toEqual([{ id: "native", label: "Native" }]);
  expect(agents.find((agent) => agent.id === "ontoscience")).toMatchObject({
    name: "OntoScience",
    runtimeKind: "builtin",
  });
  expect(agents.find((agent) => agent.id === "codex")?.name).toBe("Codex");
  expect(agents.find((agent) => agent.id === "claude")?.name).toBe("Claude");
  expect(JSON.stringify(agents)).not.toMatch(/private|email|runtimePaths/);
});

it("keeps the Model Bank channel identity when projecting the agent listing", () => {
  const agents = projectT3Providers(
    {
      providers: [
        provider("hostOntoScience", {
          models: [
            {
              slug: "model-bank:opencc:gpt-6-sol",
              name: "GPT-6 Sol",
              details: {
                channel: {
                  bindingId: "opencc",
                  providerId: "opencc",
                  displayName: "OpenCC",
                  modelId: "gpt-6-sol",
                  logoUrl:
                    "/api/model-bank/logos/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                },
              },
            },
          ],
        }),
      ],
    },
    { codex: false, claude: false },
  );
  expect(agents.find((agent) => agent.id === "ontoscience")?.models).toEqual([
    {
      id: "model-bank:opencc:gpt-6-sol",
      label: "GPT-6 Sol",
      metadata: { id: "model-bank:opencc:gpt-6-sol", displayName: "GPT-6 Sol" },
      channel: {
        bindingId: "opencc",
        providerId: "opencc",
        displayName: "OpenCC",
        modelId: "gpt-6-sol",
        logoUrl:
          "/api/model-bank/logos/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      },
    },
  ]);
});

it("routes each logical provider selection to the native instance owning that model", () => {
  const catalog = {
    providers: [
      provider("codex-managed", { models: [{ slug: "managed", name: "Managed" }] }),
      provider("codexWork", { models: [{ slug: "local-codex", name: "Codex" }] }),
      provider("claude-managed", { models: [{ slug: "managed-claude", name: "Hosted Claude" }] }),
      provider("hostOntoScience", {
        models: [{ slug: "standalone-onto", name: "Standalone OntoScience" }],
      }),
      provider("claudePersonal", {
        driver: "claudeAgent",
        models: [{ slug: "local-claude", name: "Claude" }],
      }),
    ],
  };
  expect(
    requireT3ChatModelSelection(catalog, "ontoscience", { model: "standalone-onto" }).instanceId,
  ).toBe("hostOntoScience");
  expect(
    requireT3ChatModelSelection(
      catalog,
      "codex",
      { model: "local-codex" },
      { codex: false, claude: true },
    ).instanceId,
  ).toBe("codexWork");
  expect(
    requireT3ChatModelSelection(
      catalog,
      "claude",
      { model: "local-claude" },
      { codex: true, claude: false },
    ).instanceId,
  ).toBe("claudePersonal");
});

it("uses OntoScience models and broker authorization for Codex and Claude while enabled", () => {
  const catalog = {
    providers: [
      provider("codex-managed", {
        auth: { status: "unauthenticated" },
        models: [{ slug: "managed-codex", name: "Managed Codex" }],
      }),
      provider("codex-local", { models: [{ slug: "local-codex", name: "Local Codex" }] }),
      provider("claude-managed", {
        auth: { status: "unauthenticated" },
        models: [{ slug: "managed-claude", name: "Managed Claude" }],
      }),
      provider("hostOntoScience", {
        models: [{ slug: "standalone-onto", name: "Standalone OntoScience" }],
      }),
      provider("claude-local", {
        driver: "claudeAgent",
        models: [{ slug: "local-claude", name: "Local Claude" }],
      }),
    ],
  };
  const agents = projectT3Providers(catalog, { codex: true, claude: true });
  expect(agents.find((agent) => agent.id === "codex")).toMatchObject({
    authStatus: "ok",
    available: true,
    models: [{ id: "managed-codex", label: "Managed Codex" }],
  });
  expect(agents.find((agent) => agent.id === "claude")).toMatchObject({
    authStatus: "ok",
    available: true,
    models: [{ id: "managed-claude", label: "Managed Claude" }],
  });
  expect(agents.find((agent) => agent.id === "ontoscience")?.models).toEqual([
    { id: "standalone-onto", label: "Standalone OntoScience" },
  ]);
  expect(
    requireT3ChatModelSelection(catalog, "ontoscience", { model: "standalone-onto" }).instanceId,
  ).toBe("hostOntoScience");
  expect(
    requireT3ChatModelSelection(
      catalog,
      "codex",
      { model: "managed-codex" },
      { codex: true, claude: false },
    ).instanceId,
  ).toBe("codex-managed");
  expect(
    requireT3ChatModelSelection(
      catalog,
      "claude",
      { model: "local-claude" },
      { codex: true, claude: false },
    ).instanceId,
  ).toBe("claude-local");
  expect(() =>
    requireT3ChatModelSelection(
      catalog,
      "codex",
      { model: "local-codex" },
      { codex: true, claude: false },
    ),
  ).toThrow();
});

it("uses native Codex and Claude models and reports their local authentication when disabled", () => {
  const catalog = {
    providers: [
      provider("codex-managed", { models: [{ slug: "managed-codex", name: "Managed Codex" }] }),
      provider("codex-local", {
        auth: { status: "unauthenticated" },
        models: [{ slug: "local-codex", name: "Local Codex" }],
      }),
      provider("claude-managed", { models: [{ slug: "managed-claude", name: "Managed Claude" }] }),
      provider("hostOntoScience", {
        models: [{ slug: "standalone-onto", name: "Standalone OntoScience" }],
      }),
      provider("claude-local", {
        driver: "claudeAgent",
        auth: { status: "unauthenticated" },
        models: [{ slug: "local-claude", name: "Local Claude" }],
      }),
    ],
  };
  const agents = projectT3Providers(catalog, { codex: false, claude: false });
  expect(agents.find((agent) => agent.id === "codex")).toMatchObject({
    authStatus: "missing",
    available: false,
    models: [],
  });
  expect(agents.find((agent) => agent.id === "claude")).toMatchObject({
    authStatus: "missing",
    available: false,
    models: [],
  });
  expect(agents.find((agent) => agent.id === "ontoscience")?.models).toEqual([
    { id: "standalone-onto", label: "Standalone OntoScience" },
  ]);
  expect(() =>
    requireT3ChatModelSelection(
      catalog,
      "codex",
      { model: "managed-codex" },
      { codex: false, claude: true },
    ),
  ).toThrow();
  expect(() =>
    requireT3ChatModelSelection(
      catalog,
      "claude",
      { model: "managed-claude" },
      { codex: false, claude: false },
    ),
  ).toThrow();
});

it.each([
  { enabled: false },
  { installed: false },
  { status: "disabled" },
  { status: "error" },
  { auth: { status: "unauthenticated" } },
  { availability: "unavailable" },
])("preserves native unavailability %j", (override) => {
  expect(projectT3Providers({ providers: [provider("codexWork", override)] })[0]?.available).toBe(
    false,
  );
});

it.each([
  {},
  { providers: [{}] },
  { providers: [provider("same"), provider("same")] },
  { providers: [provider("default")] },
  { providers: [provider("work", { models: [{ slug: 1, name: "invalid" }] })] },
])("rejects malformed or ambiguous catalogs rather than discovering another source %j", (value) => {
  expect(() => projectT3Providers(value)).toThrow();
});

it("preserves session models that are not available for application text generation", () => {
  expect(
    projectT3Providers(
      {
        providers: [
          provider("work", {
            models: [{ slug: "session-only", name: "Session only", supportsTextGeneration: false }],
          }),
        ],
      },
      { codex: false, claude: false },
    )[0]?.models,
  ).toEqual([{ id: "session-only", label: "Session only" }]);
});

it("switches Codex and Claude OntoScience credential sources independently", () => {
  const catalog = {
    providers: [
      provider("codex-managed", { models: [{ slug: "managed-codex", name: "Managed Codex" }] }),
      provider("codex-local", { models: [{ slug: "local-codex", name: "Local Codex" }] }),
      provider("claude-managed", { models: [{ slug: "managed-claude", name: "Managed Claude" }] }),
      provider("claude-local", {
        driver: "claudeAgent",
        models: [{ slug: "local-claude", name: "Local Claude" }],
      }),
    ],
  };
  const modes = { codex: true, claude: false };
  const agents = projectT3Providers(catalog, modes);
  expect(agents.find((agent) => agent.id === "codex")?.models).toEqual([
    { id: "managed-codex", label: "Managed Codex" },
  ]);
  expect(agents.find((agent) => agent.id === "claude")?.models).toEqual([
    { id: "local-claude", label: "Local Claude" },
  ]);
  expect(
    requireT3ChatModelSelection(catalog, "codex", { model: "managed-codex" }, modes).instanceId,
  ).toBe("codex-managed");
  expect(
    requireT3ChatModelSelection(catalog, "claude", { model: "local-claude" }, modes).instanceId,
  ).toBe("claude-local");
});

it("offers all available chat models without implicitly choosing one", () => {
  expect(
    availableT3ChatModels({
      providers: [
        provider("codex-local", {
          models: [
            { slug: "embedding", name: "Embedding", supportsTextGeneration: false },
            { slug: "chat-first", name: "Chat first", supportsTextGeneration: true },
          ],
        }),
        provider("later", { models: [{ slug: "later-chat", name: "Later chat" }] }),
      ],
    }).map(({ instanceId, model }) => ({ instanceId, model })),
  ).toEqual([
    { instanceId: "codex-local", model: "chat-first" },
    { instanceId: "later", model: "later-chat" },
  ]);
});

it("preserves native T3 model details in the agent contract", () => {
  const [agent] = projectT3Providers({
    providers: [
      provider("codex-managed", {
        models: [
          {
            slug: "native-detail",
            name: "Native detail",
            details: {
              contextWindowTokens: 500_000,
              description: "Native description",
              abilities: ["vision", "toolUse"],
              verbosityLevels: ["low", "high"],
            },
          },
        ],
      }),
    ],
  });
  expect(agent?.models).toEqual([
    {
      id: "native-detail",
      label: "Native detail",
      metadata: {
        id: "native-detail",
        displayName: "Native detail",
        contextWindowTokens: 500_000,
        description: "Native description",
        abilities: { vision: true, toolUse: true },
        config: { outputTextDetail: { supported: ["low", "high"] } },
      },
    },
  ]);
});

it("projects native Claude effort descriptors into model config", () => {
  const [agent] = projectT3Providers(
    {
      providers: [
        provider("claude-local", {
          driver: "claudeAgent",
          models: [
            {
              slug: "claude-native",
              name: "Claude native",
              capabilities: {
                optionDescriptors: [
                  {
                    id: "effort",
                    label: "Reasoning",
                    type: "select",
                    options: [
                      { id: "default", label: "Default", isDefault: true },
                      { id: "low", label: "Low" },
                      { id: "high", label: "High" },
                    ],
                  },
                ],
              },
            },
          ],
        }),
      ],
    },
    { codex: true, claude: false },
  );
  expect(agent?.models).toEqual([
    {
      id: "claude-native",
      label: "Claude native",
      metadata: {
        id: "claude-native",
        displayName: "Claude native",
        config: {
          reasoningIntensity: { supported: ["default", "low", "high"], default: "default" },
        },
      },
      capabilities: {
        optionDescriptors: [
          {
            id: "effort",
            label: "Reasoning",
            type: "select",
            options: [
              { id: "default", label: "Default", isDefault: true },
              { id: "low", label: "Low" },
              { id: "high", label: "High" },
            ],
          },
        ],
      },
    },
  ]);
});

it("rejects provider catalogs with option roles outside the T3 contract", () => {
  expect(() =>
    availableT3ChatModels({
      providers: [
        provider("codex-managed", {
          models: [
            {
              slug: "chat",
              name: "Chat",
              capabilities: {
                optionDescriptors: [
                  {
                    id: "verbosity",
                    label: "Output detail",
                    type: "select",
                    role: "verbosity",
                    options: [{ id: "low", label: "Low" }],
                  },
                ],
              },
            },
          ],
        }),
      ],
    }),
  ).toThrow("T3 returned an invalid provider catalog.");
});

it("does not select an unavailable provider or a provider with only non-chat models", () => {
  expect(
    availableT3ChatModels({
      providers: [
        provider("embedding-only", {
          models: [{ slug: "vector", name: "Vector", supportsTextGeneration: false }],
        }),
        provider("offline", { status: "error" }),
      ],
    }),
  ).toEqual([]);
});

it("preserves an explicit execution identity across mode changes and rejects a borrowed catalog", () => {
  const catalog = { providers: [provider("codex-local"), provider("codex-managed")] };
  expect(
    resolveT3ProviderInstanceId(
      catalog,
      "codex",
      "native",
      { codex: true, claude: true },
      "codex-local",
    ),
  ).toBe("codex-local");
  expect(
    resolveT3ProviderInstanceId(
      catalog,
      "codex",
      "native",
      { codex: false, claude: false },
      "codex-managed",
    ),
  ).toBe("codex-managed");
  expect(
    projectT3ExecutionAgent(
      { providers: [provider("codex-local"), provider("codex-managed", { installed: false })] },
      "codex-local",
    ),
  ).toMatchObject({ id: "codex", available: true });
  expect(() =>
    resolveT3ProviderInstanceId(catalog, "claude", "native", undefined, "codex-local"),
  ).toThrow("unavailable");
  expect(() =>
    resolveT3ProviderInstanceId(
      { providers: [provider("codex-local", { models: [] }), provider("codex-managed")] },
      "codex",
      "native",
      undefined,
      "codex-local",
    ),
  ).toThrow("unavailable");
});
