export interface HostModelDetails {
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
  pricing?: Pricing;
  reasoningProbe?: {
    status:
      | "verified"
      | "unsupported"
      | "unauthorized"
      | "unavailable"
      | "timeout"
      | "error"
      | "not_configured";
    checkedAt: string;
    supported: string[];
  };
  reasoningLevels?: string[];
  verbosityLevels?: string[];
}
type ModelPriceCurrency = "CNY" | "USD";
export type PricingUnitName =
  // Text-based pricing units
  | "textInput" // corresponds to ChatModelPricing.input
  | "textOutput" // corresponds to ChatModelPricing.output
  | "textInput_cacheRead" // corresponds to ChatModelPricing.cachedInput
  | "textInput_cacheWrite" // corresponds to ChatModelPricing.writeCacheInput

  // Audio-based pricing units
  | "audioInput" // corresponds to ChatModelPricing.audioInput
  | "audioOutput" // corresponds to ChatModelPricing.audioOutput
  | "audioInput_cacheRead" // corresponds to ChatModelPricing.cachedAudioInput

  // Image-based pricing units
  | "imageGeneration" // for image generation models
  | "imageInput"
  | "imageInput_cacheRead"
  | "imageOutput"

  // Video-based pricing units
  | "videoInput"
  | "videoGeneration";

export type PricingUnitType =
  | "millionTokens" // per 1M tokens
  | "millionCharacters" // per 1M characters
  | "image" // per image
  | "video" // per video
  | "megapixel" // per megapixel
  | "second"; // per second

export type PricingStrategy =
  | "fixed"
  | "free"
  | "tiered"
  | "lookup"
  | "scheduled"
  | "promptContext";

export interface PricingUnitBase {
  name: PricingUnitName;
  strategy: PricingStrategy;
  unit: PricingUnitType;
}

export interface FixedPricingUnit extends PricingUnitBase {
  /**
   * Original display price before discounts. Billing and cost calculation use `rate`.
   */
  originalRate?: number;
  rate: number;
  strategy: "fixed";
}

export interface TieredPricingUnit extends PricingUnitBase {
  strategy: "tiered";
  tiers: Array<{
    rate: number;
    upTo: number | "infinity";
  }>;
}

export interface LookupPricingUnit extends PricingUnitBase {
  lookup: {
    prices: Record<string, number>;
    pricingParams: string[];
  };
  strategy: "lookup";
}

export interface ScheduledPricingUnit extends PricingUnitBase {
  periods: Array<{ label: string; rate: number }>;
  strategy: "scheduled";
  terms: string;
}

export interface PromptContextPricingUnit extends PricingUnitBase {
  strategy: "promptContext";
  unit: "millionTokens";
  bands: Array<
    { fromTokens: number } & ({ rate: number } | { lookup: LookupPricingUnit["lookup"] })
  >;
}

export interface FreePricingUnit extends PricingUnitBase {
  strategy: "free";
}

export type PricingUnit =
  | FixedPricingUnit
  | FreePricingUnit
  | TieredPricingUnit
  | LookupPricingUnit
  | ScheduledPricingUnit
  | PromptContextPricingUnit;

export interface Pricing {
  /**
   * Fallback approximate per-image price (USD) when detailed pricing table is unavailable
   */
  approximatePricePerImage?: number;
  /**
   * Fallback approximate per-video price (USD) when detailed pricing table is unavailable
   */
  approximatePricePerVideo?: number;
  currency?: ModelPriceCurrency;
  units: PricingUnit[];
}

export type T3ProviderOptionDescriptor = {
  id: string;
  label: string;
  description?: string;
} & (
  | {
      type: "select";
      options: Array<{ id: string; label: string; description?: string; isDefault?: boolean }>;
      currentValue?: string;
      promptInjectedValues?: string[];
      role?: "reasoning" | "mode";
    }
  | {
      type: "boolean";
      currentValue?: boolean;
      role?: "mode";
    }
);

export type AgentModelChannel = {
  bindingId: string;
  providerId: string;
  displayName: string;
  modelId: string;
  logoUrl?: string;
};

export interface AgentModelOption {
  id: string;
  label: string;
  metadata?: Omit<HostModelDetails, "abilities"> & {
    abilities?: Record<string, boolean>;
    id: string;
    displayName: string;
    config?: {
      reasoningIntensity?: { supported: string[]; default?: string };
      outputTextDetail?: { supported: string[] };
    };
  };
  channel?: AgentModelChannel;
  capabilities?: { optionDescriptors?: T3ProviderOptionDescriptor[] } | null;
}

export interface HostAgentInfo {
  id: string;
  name: string;
  runtimeKind?: "builtin" | "cli";
  /**
   * Canonical runtime-family authority projected from the runtime registry.
   * ChatHub and other consumers may compare families, but must not guess them.
   */
  runtimeFamily?: string;
  /**
   * Canonical work-item-shape authority projected from the runtime registry.
   * This remains an internal execution/lineage rule, not a user-facing noun.
   */
  workItemShape?: "task-shaped" | "case-shaped";
  /** Capabilities the installed Chat runtime can execute without changing provider. */
  chatCapabilities?: Array<"text" | "tool-use">;
  available: boolean;
  authStatus?: "ok" | "missing" | "unknown";
  authMessage?: string;
  version?: string | null;
  models?: AgentModelOption[];
  /** Optional HTTPS URL for configuration / auth / usage docs. */
  docsUrl?: string;
}
