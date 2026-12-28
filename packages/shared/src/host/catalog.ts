import { t3ModelTarget } from "./modelIdentity.ts";
import { Ajv } from "ajv";
import type {
  HostAgentInfo as AgentInfo,
  HostModelDetails,
  T3ProviderOptionDescriptor,
} from "./catalogTypes.ts";
import type { T3ProviderOptionSelection } from "./runtime.ts";

type ProviderCatalog = {
  providers: Array<{
    instanceId: string;
    driver: string;
    displayName?: string;
    enabled: boolean;
    installed: boolean;
    version: string | null;
    status: "ready" | "warning" | "error" | "disabled";
    auth: { status: "authenticated" | "unauthenticated" | "unknown" };
    availability?: "available" | "unavailable";
    message?: string;
    unavailableReason?: string;
    setup?: { documentationUrl?: string };
    models: Array<{
      slug: string;
      name: string;
      supportsTextGeneration?: boolean;
      capabilities?: { optionDescriptors?: T3ProviderOptionDescriptor[] } | null;
      details?: {
        channel?: {
          bindingId: string;
          providerId: string;
          displayName: string;
          modelId: string;
          logoUrl?: string;
        };
        contextWindowTokens?: number;
        description?: string;
        abilities?: string[];
        pricing?: HostModelDetails["pricing"];
        reasoningProbe?: HostModelDetails["reasoningProbe"];
        reasoningLevels?: string[];
        verbosityLevels?: string[];
      };
    }>;
  }>;
};

type ReasoningConfig = { supported: string[]; default?: string };

function nativeReasoningConfig(
  model: ProviderCatalog["providers"][number]["models"][number],
): ReasoningConfig | undefined {
  const descriptor = model.capabilities?.optionDescriptors?.find(
    (option) => option.type === "select" && (option.id === "effort" || option.role === "reasoning"),
  );
  if (!descriptor || descriptor.type !== "select" || descriptor.options.length === 0)
    return undefined;
  const supported = descriptor.options.map((option) => option.id);
  const defaultValue =
    descriptor.currentValue ?? descriptor.options.find((option) => option.isDefault)?.id;
  return { supported, ...(defaultValue ? { default: defaultValue } : {}) };
}

export type T3ChatModelSelection = {
  instanceId: string;
  model: string;
  options: T3ProviderOptionSelection[];
};
type AvailableT3ChatModel = T3ChatModelSelection & {
  label: string;
  details?: ProviderCatalog["providers"][number]["models"][number]["details"];
};
export type T3OntoScienceProviderModes = { codex: boolean; claude: boolean };
const DEFAULT_ONTOSCIENCE_PROVIDER_MODES: T3OntoScienceProviderModes = {
  codex: true,
  claude: true,
};

export const T3_HOST_DEFAULT_AGENT_ID = "default";
export const T3_ONTOSCIENCE_AGENT_ID = "ontoscience";

const HOSTED_INSTANCE_IDS = new Set(["codex-managed", "claude-managed", "hostOntoScience"]);
const LOCAL_AGENT_IDS = new Set(["codex", "claude"]);

function isHostedProvider(provider: ProviderCatalog["providers"][number]): boolean {
  return HOSTED_INSTANCE_IDS.has(provider.instanceId);
}

function isAvailableProvider(provider: ProviderCatalog["providers"][number]): boolean {
  return (
    provider.enabled &&
    provider.installed &&
    provider.status !== "error" &&
    provider.status !== "disabled" &&
    (isHostedProvider(provider) || provider.auth.status !== "unauthenticated") &&
    provider.availability !== "unavailable"
  );
}

function logicalAgentIds(
  provider: ProviderCatalog["providers"][number],
  modes: T3OntoScienceProviderModes,
): string[] {
  if (provider.instanceId === "codex-managed") {
    return modes.codex ? ["codex"] : [];
  }
  if (provider.instanceId === "claude-managed") {
    return modes.claude ? ["claude"] : [];
  }
  if (provider.instanceId === "hostOntoScience") return [T3_ONTOSCIENCE_AGENT_ID];
  if (
    provider.instanceId === "claude-local" ||
    provider.driver === "claudeAgent" ||
    provider.instanceId.startsWith("claude")
  )
    return ["claude"];
  if (
    provider.instanceId === "codex-local" ||
    provider.driver === "codex" ||
    provider.instanceId.startsWith("codex")
  )
    return ["codex"];
  return [provider.instanceId];
}

function modelOwnerInstanceId(
  catalog: ProviderCatalog,
  agentId: string,
  model: string,
  modes: T3OntoScienceProviderModes,
): string | undefined {
  const useOntoScienceProvider = agentId === "claude" ? modes.claude : modes.codex;
  const matches = availableT3ChatModels(catalog).filter((entry) => {
    if (entry.model !== model) return false;
    if (agentId === T3_ONTOSCIENCE_AGENT_ID && entry.instanceId !== "hostOntoScience") return false;
    const provider = catalog.providers.find(
      (candidate) => candidate.instanceId === entry.instanceId,
    );
    if (!provider || !logicalAgentIds(provider, modes).includes(agentId)) return false;
    return !useOntoScienceProvider || !LOCAL_AGENT_IDS.has(agentId) || isHostedProvider(provider);
  });
  if (matches.length === 0) return undefined;
  if (agentId === T3_ONTOSCIENCE_AGENT_ID || useOntoScienceProvider) {
    const preferred =
      agentId === T3_ONTOSCIENCE_AGENT_ID
        ? "hostOntoScience"
        : agentId === "claude"
          ? "claude-managed"
          : "codex-managed";
    const hosted = matches.find((entry) => entry.instanceId === preferred);
    if (hosted) return hosted.instanceId;
  }
  return matches[0]!.instanceId;
}

const optionSelectionSchema = {
  type: "array",
  maxItems: 64,
  items: {
    type: "object",
    required: ["id", "value"],
    additionalProperties: false,
    properties: {
      id: { type: "string", minLength: 1 },
      value: { anyOf: [{ type: "string", minLength: 1 }, { type: "boolean" }] },
    },
  },
};
const validateOptions = new Ajv().compile<T3ProviderOptionSelection[]>(optionSelectionSchema);

export function parseT3ModelOptions(value: unknown): T3ProviderOptionSelection[] {
  if (value === undefined) return [];
  if (!validateOptions(value) || new Set(value.map((option) => option.id)).size !== value.length) {
    throw new Error("Invalid T3 model options.");
  }
  return value;
}

const descriptorBase = {
  id: { type: "string", minLength: 1 },
  label: { type: "string", minLength: 1 },
  description: { type: "string" },
};
const descriptorSchema = {
  oneOf: [
    {
      type: "object",
      required: ["id", "label", "type", "options"],
      properties: {
        ...descriptorBase,
        type: { const: "select" },
        currentValue: { type: "string", minLength: 1 },
        role: { enum: ["reasoning", "mode"] },
        promptInjectedValues: { type: "array", items: { type: "string" } },
        options: {
          type: "array",
          items: {
            type: "object",
            required: ["id", "label"],
            properties: {
              ...descriptorBase,
              isDefault: { type: "boolean" },
            },
          },
        },
      },
    },
    {
      type: "object",
      required: ["id", "label", "type"],
      properties: {
        ...descriptorBase,
        type: { const: "boolean" },
        currentValue: { type: "boolean" },
        role: { const: "mode" },
      },
    },
  ],
};

const validate = new Ajv().compile<ProviderCatalog>({
  type: "object",
  required: ["providers"],
  properties: {
    providers: {
      type: "array",
      items: {
        type: "object",
        required: [
          "instanceId",
          "driver",
          "enabled",
          "installed",
          "version",
          "status",
          "auth",
          "models",
        ],
        properties: {
          instanceId: { type: "string", minLength: 1 },
          driver: { type: "string", minLength: 1 },
          displayName: { type: "string" },
          enabled: { type: "boolean" },
          installed: { type: "boolean" },
          version: { type: ["string", "null"] },
          status: { enum: ["ready", "warning", "error", "disabled"] },
          auth: {
            type: "object",
            required: ["status"],
            properties: { status: { enum: ["authenticated", "unauthenticated", "unknown"] } },
          },
          availability: { enum: ["available", "unavailable"] },
          message: { type: "string" },
          unavailableReason: { type: "string" },
          setup: { type: "object", properties: { documentationUrl: { type: "string" } } },
          models: {
            type: "array",
            items: {
              type: "object",
              required: ["slug", "name"],
              properties: {
                slug: { type: "string", minLength: 1 },
                name: { type: "string", minLength: 1 },
                supportsTextGeneration: { type: "boolean" },
                capabilities: {
                  type: ["object", "null"],
                  properties: { optionDescriptors: { type: "array", items: descriptorSchema } },
                },
                details: {
                  type: "object",
                  properties: {
                    reasoningProbe: {
                      type: "object",
                      required: ["status", "checkedAt", "supported"],
                      properties: {
                        status: {
                          enum: [
                            "verified",
                            "unsupported",
                            "unauthorized",
                            "unavailable",
                            "timeout",
                            "error",
                            "not_configured",
                          ],
                        },
                        checkedAt: { type: "string" },
                        supported: { type: "array", items: { type: "string", minLength: 1 } },
                      },
                    },
                    channel: {
                      type: "object",
                      required: ["bindingId", "providerId", "displayName", "modelId"],
                      properties: Object.fromEntries(
                        ["bindingId", "providerId", "displayName", "modelId", "logoUrl"].map(
                          (key) => [key, { type: "string", minLength: 1 }],
                        ),
                      ),
                    },
                    contextWindowTokens: { type: "integer", minimum: 1 },
                    description: { type: "string" },
                    abilities: { type: "array", items: { type: "string", minLength: 1 } },
                    pricing: { type: "object" },
                    reasoningLevels: { type: "array", items: { type: "string", minLength: 1 } },
                    verbosityLevels: { type: "array", items: { type: "string", minLength: 1 } },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
});

export function availableT3ChatModels(value: unknown): AvailableT3ChatModel[] {
  if (!validate(value)) throw new Error("T3 returned an invalid provider catalog.");
  projectT3Providers(value);
  const models: Array<T3ChatModelSelection & { label: string }> = [];
  for (const provider of value.providers) {
    if (!isAvailableProvider(provider)) continue;
    for (const model of provider.models) {
      if (model.supportsTextGeneration !== false)
        models.push({
          instanceId: provider.instanceId,
          model: model.slug,
          options: [],
          label: `${model.name} · ${model.details?.channel?.displayName ?? provider.displayName ?? provider.driver}`,
          ...(model.details ? { details: model.details } : {}),
        });
    }
  }
  return models;
}

function resolveSavedModelSlug(
  models: ReadonlyArray<AvailableT3ChatModel>,
  savedModel: string | undefined,
): string | undefined {
  if (!savedModel) return savedModel;
  if (models.some((model) => model.model === savedModel)) return savedModel;
  let target: ReturnType<typeof t3ModelTarget>;
  try {
    target = t3ModelTarget(savedModel);
  } catch {
    return savedModel;
  }
  const matches = models.filter((model) => {
    const channel = model.details?.channel;
    if (channel?.bindingId !== target.bindingId || !channel.modelId) return false;
    return (
      channel.modelId === target.modelId ||
      channel.modelId === `${target.bindingId}/${target.modelId}`
    );
  });
  return matches.length === 1 ? matches[0]!.model : savedModel;
}

export function findT3ChatModelSelection(
  catalog: unknown,
  agentId: string,
  preferences: { model?: string | null; options?: T3ProviderOptionSelection[] } | undefined,
  modes: T3OntoScienceProviderModes = DEFAULT_ONTOSCIENCE_PROVIDER_MODES,
): T3ChatModelSelection | undefined {
  if (!validate(catalog)) throw new Error("T3 returned an invalid provider catalog.");
  const requestedModel = preferences?.model;
  const availableModels = availableT3ChatModels(catalog);
  const resolvedModel = resolveSavedModelSlug(availableModels, requestedModel ?? undefined);
  const instanceId =
    agentId === T3_HOST_DEFAULT_AGENT_ID || agentId === T3_ONTOSCIENCE_AGENT_ID
      ? modelOwnerInstanceId(catalog, T3_ONTOSCIENCE_AGENT_ID, resolvedModel ?? "", modes)
      : LOCAL_AGENT_IDS.has(agentId)
        ? modelOwnerInstanceId(catalog, agentId, resolvedModel ?? "", modes)
        : agentId;
  if (!instanceId) return undefined;
  const matches = availableModels.filter(
    (model) => model.instanceId === instanceId && model.model === resolvedModel,
  );
  if (matches.length !== 1) return undefined;
  return {
    instanceId,
    model: matches[0]!.model,
    options: parseT3ModelOptions(preferences?.options),
  };
}

export function requireT3ChatModelSelection(
  catalog: unknown,
  agentId: string,
  preferences: { model?: string | null; options?: T3ProviderOptionSelection[] } | undefined,
  modes: T3OntoScienceProviderModes = DEFAULT_ONTOSCIENCE_PROVIDER_MODES,
): T3ChatModelSelection {
  const selected = findT3ChatModelSelection(catalog, agentId, preferences, modes);
  if (!selected)
    throw new Error(
      `Selected Chat model is unavailable for agent ${agentId}. Select a model in Settings.`,
    );
  return selected;
}

export function resolveT3ProviderInstanceId(
  catalog: unknown,
  agentId: string,
  model: string,
  modes: T3OntoScienceProviderModes = DEFAULT_ONTOSCIENCE_PROVIDER_MODES,
  selectedInstanceId?: string,
): string {
  if (!validate(catalog)) throw new Error("T3 returned an invalid provider catalog.");
  if (selectedInstanceId !== undefined) {
    const provider = catalog.providers.find((entry) => entry.instanceId === selectedInstanceId);
    const logicalAgentId = agentId === T3_HOST_DEFAULT_AGENT_ID ? T3_ONTOSCIENCE_AGENT_ID : agentId;
    if (
      !provider ||
      !isAvailableProvider(provider) ||
      (!logicalAgentIds(provider, { codex: true, claude: true }).includes(logicalAgentId) &&
        provider.instanceId !== logicalAgentId) ||
      !provider.models.some(
        (entry) => entry.slug === model && entry.supportsTextGeneration !== false,
      )
    )
      throw new Error(`Selected execution instance or model is unavailable: ${selectedInstanceId}`);
    return selectedInstanceId;
  }
  if (agentId === T3_HOST_DEFAULT_AGENT_ID || agentId === T3_ONTOSCIENCE_AGENT_ID) {
    const instanceId = modelOwnerInstanceId(catalog, T3_ONTOSCIENCE_AGENT_ID, model, modes);
    if (!instanceId) throw new Error(`Selected OntoScience model is unavailable: ${model}`);
    return instanceId;
  }
  if (LOCAL_AGENT_IDS.has(agentId)) {
    const instanceId = modelOwnerInstanceId(catalog, agentId, model, modes);
    if (!instanceId) throw new Error(`Selected ${agentId} model is unavailable: ${model}`);
    return instanceId;
  }
  return agentId;
}

export function projectT3ExecutionAgent(
  catalog: unknown,
  instanceId: string,
): AgentInfo | undefined {
  if (!validate(catalog)) throw new Error("T3 returned an invalid provider catalog.");
  const provider = catalog.providers.find((entry) => entry.instanceId === instanceId);
  if (!provider) return undefined;
  const managed = isHostedProvider(provider);
  return projectT3Providers({ providers: [provider] }, { codex: managed, claude: managed })[0];
}

export function projectT3Providers(
  value: unknown,
  modes: T3OntoScienceProviderModes = DEFAULT_ONTOSCIENCE_PROVIDER_MODES,
): AgentInfo[] {
  if (!validate(value)) throw new Error("T3 returned an invalid provider catalog.");
  const ids = value.providers.map((provider) => provider.instanceId);
  if (
    new Set(ids).size !== ids.length ||
    ids.includes(T3_HOST_DEFAULT_AGENT_ID) ||
    ids.includes(T3_ONTOSCIENCE_AGENT_ID)
  )
    throw new Error("T3 returned ambiguous provider identities.");

  const groups = new Map<string, ProviderCatalog["providers"]>();
  for (const provider of value.providers) {
    for (const id of logicalAgentIds(provider, modes)) {
      const group = groups.get(id) ?? [];
      group.push(provider);
      groups.set(id, group);
    }
  }
  const agents: AgentInfo[] = [...groups.entries()].map(([id, group]) => {
    const usesOntoScienceProvider =
      id === "codex" ? modes.codex : id === "claude" ? modes.claude : false;
    const sourceGroup = usesOntoScienceProvider ? group.filter(isHostedProvider) : group;
    const usable = sourceGroup.filter(isAvailableProvider);
    const models = new Map<string, (typeof group)[number]["models"][number]>();
    for (const provider of usable) {
      for (const model of provider.models) {
        if (!models.has(model.slug)) models.set(model.slug, model);
      }
    }
    const available = models.size > 0;
    const managedAuthorization = sourceGroup.length > 0 && sourceGroup.every(isHostedProvider);
    const authStatus = managedAuthorization
      ? usable.length > 0
        ? "ok"
        : "unknown"
      : sourceGroup.some((provider) => provider.auth.status === "authenticated")
        ? "ok"
        : sourceGroup.every((provider) => provider.auth.status === "unauthenticated")
          ? "missing"
          : "unknown";
    const primary = usable[0] ?? sourceGroup[0] ?? group[0]!;
    return {
      id,
      name:
        id === T3_ONTOSCIENCE_AGENT_ID
          ? "OntoScience"
          : id === "codex"
            ? "Codex"
            : id === "claude"
              ? "Claude"
              : (primary.displayName ?? primary.driver),
      runtimeKind: "cli" as const,
      runtimeFamily: "t3" as const,
      workItemShape: "task-shaped" as const,
      chatCapabilities: ["text", "tool-use"] as NonNullable<AgentInfo["chatCapabilities"]>,
      available,
      authStatus,
      ...((primary.message ?? primary.unavailableReason) !== undefined
        ? { authMessage: primary.message ?? primary.unavailableReason }
        : {}),
      version: primary.version,
      models: [...models.values()].map((model) => {
        const nativeReasoning = nativeReasoningConfig(model);
        const reasoning =
          nativeReasoning ??
          (model.details?.reasoningLevels?.length
            ? { supported: model.details.reasoningLevels }
            : undefined);
        const metadata = {
          ...(model.details?.reasoningProbe
            ? { reasoningProbe: model.details.reasoningProbe }
            : {}),
          id: model.slug,
          displayName: model.name,
          ...(model.details?.contextWindowTokens !== undefined
            ? { contextWindowTokens: model.details.contextWindowTokens }
            : {}),
          ...(model.details?.description !== undefined
            ? { description: model.details.description }
            : {}),
          ...(model.details?.pricing !== undefined ? { pricing: model.details.pricing } : {}),
          ...(model.details?.abilities?.length
            ? {
                abilities: Object.fromEntries(
                  model.details.abilities.map((ability) => [ability, true]),
                ),
              }
            : {}),
          ...(reasoning || model.details?.verbosityLevels?.length
            ? {
                config: {
                  ...(reasoning ? { reasoningIntensity: reasoning } : {}),
                  ...(model.details?.verbosityLevels?.length
                    ? { outputTextDetail: { supported: model.details.verbosityLevels } }
                    : {}),
                },
              }
            : {}),
        };
        const hasMetadata = Boolean(model.details) || Boolean(reasoning);
        return {
          id: model.slug,
          label: model.name,
          ...(model.details?.channel ? { channel: model.details.channel } : {}),
          ...(hasMetadata ? { metadata } : {}),
          ...(model.capabilities !== undefined ? { capabilities: model.capabilities } : {}),
        };
      }),
      ...(primary.setup?.documentationUrl !== undefined
        ? { docsUrl: primary.setup.documentationUrl }
        : {}),
    };
  });
  return agents.map((agent) =>
    agent.id === T3_ONTOSCIENCE_AGENT_ID ? { ...agent, runtimeKind: "builtin" as const } : agent,
  );
}
