import type { ComponentType } from "react";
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
export interface ConversationHost {
  onSendTiming?(event: {
    threadId: string;
    messageId: string;
    stage: "accepted" | "displayed" | "context-ready" | "failed";
    durationMs: number;
  }): void;
  submitTurn?(event: {
    signal?: AbortSignal;
    threadId: string;
    requestId?: string;
    text: string;
    files?: File[];
    attachmentCount: number;
    modelSelection: {
      instanceId: string;
      model: string;
      options: ReadonlyArray<{ id: string; value: string | boolean }>;
    };
  }): Promise<boolean>;
  readContext(
    threadId: string,
    prompt?: string,
    scope?: { projectId: string; draft: boolean; signal?: AbortSignal },
  ): Promise<string | null>;
  subscribe(threadId: string, listener: (command: ConversationHostCommand) => void): () => void;
  onState(state: ConversationHostState): void;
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
  onAssistantMessage?(message: {
    readonly threadId: string;
    readonly messageId: string;
    readonly updatedAt: string;
    readonly text: string;
  }): void;
}

export interface ComposerHostState {
  readonly threadId: string;
  readonly prompt: string;
  readonly modelSelection: { readonly instanceId: string; readonly model: string };
  readonly contextWindow: { readonly usedTokens: number; readonly maxTokens: number | null } | null;
}

export interface OntoScienceWorkbenchPreferences {
  readonly timestampFormat?: "locale" | "12-hour" | "24-hour";
  readonly screenReaderAnnouncements?: "off" | "status" | "messages" | "everything";
  readonly confirmThreadArchive?: boolean;
  readonly confirmThreadDelete?: boolean;
  readonly confirmThreadUnpin?: boolean;
  readonly confirmTerminalClose?: boolean;
}

export interface WorkbenchHostOptions {
  readonly readCurrentProviderInstanceId?: () => string | null;
  readonly subscribeCurrentProviderInstanceId?: (listener: () => void) => () => void;
  readonly onModelSelectionChange?: (selection: {
    readonly providerInstanceId: string;
    readonly model: string;
    readonly options: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }>;
  }) => void | Promise<void>;
  readonly readOntoSciencePreferences?: () => OntoScienceWorkbenchPreferences;
  readonly subscribeOntoSciencePreferences?: (listener: () => void) => () => void;
  readonly isOntoScienceProviderForCodexEnabled?: () => boolean;
  readonly setOntoScienceProviderForCodexEnabled?: (enabled: boolean) => Promise<void>;
  readonly isOntoScienceProviderForClaudeEnabled?: () => boolean;
  readonly setOntoScienceProviderForClaudeEnabled?: (enabled: boolean) => Promise<void>;
  readonly onComposerToolsChange?: (container: HTMLElement, state: ComposerHostState) => void;
  readonly onComposerToolsUnmount?: (container: HTMLElement) => void;
  readonly conversation?: ConversationHost;
  readonly branding?: {
    readonly appName: string;
    readonly markUrl?: string;
  };
  readonly httpBaseUrl: string;
  readonly wsBaseUrl: string;
  readonly getPortalContainer?: () => HTMLElement;
  readonly onToggleSidebar?: () => void;
  readonly getRegionContainer?: (region: "sidebar" | "panel") => HTMLElement | null;
  readonly onPanelStateChange?: (
    state: { open: boolean; maximized: boolean },
    setOpen: (open: boolean) => void,
  ) => void;
  readonly readBearerToken: () => Promise<string>;
  readonly initialPath?: string;
  readonly onPathChange?: (path: string) => void;
  readonly layout?: "workbench" | "conversation" | "compact";
  readonly i18n?: NativeI18nOptions;
}
export interface NativeI18nOptions {
  readonly locale?: string;
  readonly defaultLocale?: string;
  readonly locales?: readonly string[];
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
  ): Promise<{ readonly Component: ComponentType }>;
}
export class NativeWorkbenchInitializationError extends Error {
  readonly code: "NATIVE_WORKBENCH_INITIALIZATION_FAILED";
}
export function ensureNativeI18nInitialized(options?: NativeI18nOptions): Promise<void>;
export function createNativeWorkbench(options: NativeWorkbenchOptions): Promise<NativeWorkbench>;
