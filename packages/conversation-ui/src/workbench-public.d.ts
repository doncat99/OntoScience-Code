export interface ConversationHostCommand {
  readonly type: "draft" | "send" | "stop";
  readonly threadId: string;
  readonly text?: string;
  readonly requestId?: string;
  readonly files?: File[];
}
export interface ConversationHostState {
  readonly threadId: string;
  readonly requestId: string;
  readonly runId: string | null;
  readonly content: string;
  readonly streaming: boolean;
  readonly error: string | null;
}
/** Exact native identity, supplied by T3 rather than inferred from mounted controls. */
export interface NativeTurnIdentity {
  readonly workspaceId: string;
  readonly surfaceId: string;
  readonly bindingId?: string | undefined;
  readonly threadId: string;
  readonly requestId: string;
  readonly projectId: string;
  readonly draft: boolean;
  readonly draftId?: string | undefined;
}
export interface NativeHostTurn extends NativeTurnIdentity {
  readonly signal: AbortSignal;
  readonly text: string;
  readonly files: readonly File[];
  readonly attachmentCount: number;
  readonly modelSelection: {
    readonly instanceId: string;
    readonly model: string;
    readonly options: ReadonlyArray<{ id: string; value: string | boolean }>;
  };
}
export interface CapturedHostTurn {
  readContext(): Promise<string | null>;
  submitTurn?(): Promise<boolean>;
}
export interface ConversationHost {
  /** Capture business selections synchronously, before native transport/preparation awaits. */
  captureTurn(turn: NativeHostTurn): CapturedHostTurn;
  onSendTiming?(event: {
    threadId: string;
    messageId: string;
    stage: "accepted" | "displayed" | "context-ready" | "failed";
    durationMs: number;
  }): void;
  readMessageFeedback?(event: {
    threadId: string;
    messageId: string;
    itemId: string;
  }): Promise<"up" | "down" | null>;
  onMessageAction?(event: {
    threadId: string;
    messageId: string;
    itemId: string;
    action: "rate-up" | "rate-down" | "clear";
  }): void | Promise<void>;
}
export interface ComposerHostState {
  readonly threadId: string;
  readonly draftId?: string | undefined;
  readonly prompt: string;
  readonly attachmentCount: number;
  readonly modelSelection: { readonly instanceId: string; readonly model: string };
  readonly contextWindow: { readonly usedTokens: number; readonly maxTokens: number | null } | null;
}
export interface ComposerHostSlot {
  readonly id: string;
  readonly surfaceId: string;
  readonly container: HTMLElement;
  readonly state: ComposerHostState;
}
export interface NativeSurfacePresentation {
  getRegionContainer(region: "sidebar" | "panel"): HTMLElement | null;
  onToggleSidebar(): void;
  onPanelStateChange(
    state: { open: boolean; maximized: boolean },
    setOpen: (open: boolean) => void,
  ): void;
}
export interface NativeSurfaceSnapshot {
  readonly id: string;
  readonly workspaceId: string;
  readonly bindingId?: string | undefined;
  readonly status: "preparing" | "ready" | "failed" | "disposed";
  readonly attached: boolean;
  readonly active: boolean;
  readonly hostEmptyContent: boolean;
  readonly threadId?: string | undefined;
  readonly error?: string | undefined;
  readonly restartRequired?: boolean | undefined;
  readonly composers: readonly ComposerHostSlot[];
  readonly regions: Readonly<Partial<Record<"header-actions" | "empty", HTMLElement>>>;
  readonly presentation?: NativeSurfacePresentation | undefined;
}
export type NativeSurfaceEvent =
  | { readonly type: "state"; readonly state: ConversationHostState }
  | {
      readonly type: "assistant-message";
      readonly message: { threadId: string; messageId: string; updatedAt: string; text: string };
    };
export interface NativeSurface {
  readonly id: string;
  readonly Component: import("react").ComponentType;
  readonly mounted: Promise<void>;
  getSnapshot(): NativeSurfaceSnapshot;
  subscribe(listener: () => void): () => void;
  observe(listener: (event: NativeSurfaceEvent) => void): () => void;
  dispatch(command: ConversationHostCommand): void;
  setPresentation(presentation: NativeSurfacePresentation | undefined): void;
  dispose(): void;
}
export interface NativeSurfaceOptions {
  readonly bindingId?: string | undefined;
  readonly hostEmptyContent?: boolean;
}

export interface OntoScienceWorkbenchPreferences {
  readonly timestampFormat?: "locale" | "12-hour" | "24-hour";
  readonly screenReaderAnnouncements?: "off" | "status" | "messages" | "everything";
  readonly confirmThreadArchive?: boolean;
  readonly confirmThreadDelete?: boolean;
  readonly confirmThreadUnpin?: boolean;
  readonly confirmTerminalClose?: boolean;
}

export interface HostProject {
  readonly projectId: string;
  readonly title: string;
  readonly workspaceRoot: string;
}
export interface WorkbenchProjectHost {
  createNamedProject(input: {
    readonly title: string;
    readonly signal?: AbortSignal;
  }): Promise<HostProject>;
  importWorkspace(input: {
    readonly workspaceRoot: string;
    readonly title?: string;
    readonly signal?: AbortSignal;
  }): Promise<HostProject>;
  refreshCatalog?(input?: { readonly signal?: AbortSignal }): Promise<void>;
  subscribeCatalog?(listener: () => void): () => void;
  onCatalogRefreshError?(error: unknown): void;
}

export interface WorkbenchHostOptions {
  readonly workspaceId: string;
  readonly signal: AbortSignal;
  /** The host application's logical agent identity (for example, Codex or Claude). */
  readonly readCurrentProviderAgentId?: () => string | null;
  readonly subscribeCurrentProviderAgentId?: (listener: () => void) => () => void;
  /** The execution instance selected by the current managed/local mode. */
  readonly readCurrentExecutionProviderInstanceId?: () => string | null;
  readonly subscribeCurrentExecutionProviderInstanceId?: (listener: () => void) => () => void;
  /** Resolve the current execution instance for a logical agent retained by a thread. */
  readonly resolveProviderExecutionInstanceId?: (agentId: string) => string | null;
  /** Persist a deliberate provider/model choice in the host's canonical preference owner. */
  readonly onModelSelectionChange?: (selection: {
    readonly providerInstanceId: string;
    readonly model: string;
    readonly options: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }>;
  }) => void | Promise<void>;
  /** Project app-owned preferences into this embedded workbench without persisting a second copy. */
  readonly readOntoSciencePreferences?: () => OntoScienceWorkbenchPreferences;
  readonly subscribeOntoSciencePreferences?: (listener: () => void) => () => void;
  readonly projects?: WorkbenchProjectHost;
  /** Read and update the independent Codex credential source in provider settings. */
  readonly isOntoScienceProviderForCodexEnabled?: () => boolean;
  readonly setOntoScienceProviderForCodexEnabled?: (enabled: boolean) => Promise<void>;
  /** Read and update the independent Claude credential source in provider settings. */
  readonly isOntoScienceProviderForClaudeEnabled?: () => boolean;
  readonly setOntoScienceProviderForClaudeEnabled?: (enabled: boolean) => Promise<void>;
  readonly conversation?: ConversationHost;
  readonly branding?: {
    readonly appName: string;
    readonly markUrl?: string;
  };
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
  readonly getPortalContainer?: () => HTMLElement;
  readonly readBearerToken: () => Promise<string>;
  readonly initialPath?: string;
  readonly onPathChange?: (path: string) => void;
  readonly layout?: "workbench" | "conversation" | "compact";
}

export interface NativeI18nOptions {
  readonly locale?: string;
  readonly defaultLocale?: string;
  readonly locales?: readonly string[];
  /** A URL or `{locale}` URL template returning the compiled translation catalog. */
  readonly translationEndpoint?: string;
}

export interface NativeWorkbenchOptions extends WorkbenchHostOptions {
  readonly i18n?: NativeI18nOptions;
}
export interface NativeWorkbench {
  navigate(path: string): Promise<void>;
  createSurface(
    path: string,
    layout?: WorkbenchHostOptions["layout"],
    options?: NativeSurfaceOptions,
  ): Promise<NativeSurface>;
  dispose(): void;
}
export class NativeWorkbenchInitializationError extends Error {
  readonly code: "NATIVE_WORKBENCH_INITIALIZATION_FAILED";
}
export function ensureNativeI18nInitialized(options?: NativeI18nOptions): Promise<void>;
export function createNativeWorkbench(options: NativeWorkbenchOptions): Promise<NativeWorkbench>;
