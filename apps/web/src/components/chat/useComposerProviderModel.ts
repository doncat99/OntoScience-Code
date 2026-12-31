import { useSyncExternalStore } from "react";
import {
  type DraftId,
  deriveEffectiveComposerModelState,
  useComposerDraftModelState,
} from "../../composerDraftStore";
import { draftModelSelectionApplies } from "../../lib/chatThreadActions";
import type { ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  NO_PROVIDER_MODEL_SELECTION,
  providerInstanceEntriesFor,
  type ProviderInstanceEntry,
} from "../../providerInstances";
import { type UnifiedSettings } from "@t3tools/contracts/settings";
import { getComposerPromptInjectionState, getComposerProviderState } from "./composerProviderState";
import {
  composerProviderCandidates,
  logicalAgentIdForProviderDriver,
  resolveComposerProviderSelection,
} from "../ChatView.logic";
import { readWorkbenchHost } from "../../workbenchHost";

const NO_PROVIDER_MODELS: ServerProvider["models"] = [];
const noHostSubscription = () => () => undefined;

/**
 * The provider instances the composer offers, which one is selected, and the model and options
 * the draft resolves to on it. The draft store is read first so every derivation follows the only
 * hook here; in the composer body they would straddle its later hooks and lose their cache.
 */
export function useComposerProviderModel(
  input: Omit<Parameters<typeof resolveComposerProviderSelection>[0], "entries"> & {
    readonly providerStatuses: ReadonlyArray<ServerProvider>;
    readonly settings: UnifiedSettings;
    readonly activeProjectId: ProjectId | null;
    readonly threadRef: ScopedThreadRef | DraftId;
    readonly threadModelSelection: ModelSelection | null | undefined;
    readonly projectModelSelection: ModelSelection | null | undefined;
    readonly promptInjectionState: ReturnType<typeof getComposerPromptInjectionState>;
    readonly threadStarted: boolean;
  },
) {
  const {
    providerStatuses,
    settings,
    activeProjectId,
    threadRef,
    threadModelSelection,
    projectModelSelection,
    promptInjectionState,
    candidateInstanceIds,
    lockedProvider,
    lockedInstanceId,
    threadStarted,
  } = input;
  const draftModelState = useComposerDraftModelState(threadRef);
  const host = readWorkbenchHost();
  const hostInstanceId = useSyncExternalStore(
    host?.subscribeCurrentExecutionProviderInstanceId ?? noHostSubscription,
    () => {
      const instanceId = host?.readCurrentExecutionProviderInstanceId?.();
      return instanceId ? ProviderInstanceId.make(instanceId) : null;
    },
    () => null,
  );
  const hostExecutionProviderInstanceIdForThread = logicalAgentIdForProviderDriver(lockedProvider)
    ? host?.resolveProviderExecutionInstanceId?.(logicalAgentIdForProviderDriver(lockedProvider)!)
      ? ProviderInstanceId.make(
          host.resolveProviderExecutionInstanceId(
            logicalAgentIdForProviderDriver(lockedProvider)!,
          )!,
        )
      : hostInstanceId
    : hostInstanceId;
  const providerInstanceEntries: ReadonlyArray<ProviderInstanceEntry> = providerInstanceEntriesFor(
    providerStatuses,
    settings,
    activeProjectId,
  );
  const selection = resolveComposerProviderSelection({
    entries: providerInstanceEntries,
    candidateInstanceIds: composerProviderCandidates({
      hostExecutionProviderInstanceId: hostExecutionProviderInstanceIdForThread,
      draftActiveProvider: draftModelState.activeProvider,
      draftModelSelectionApplies: draftModelSelectionApplies(draftModelState, threadStarted),
      draftModelSelectionExplicit: draftModelState.modelSelectionExplicit,
      threadStarted,
      fallbackInstanceIds: candidateInstanceIds,
    }),
    lockedProvider,
    lockedInstanceId,
  });
  const selectedInstanceId =
    selection.selectedProviderEntry?.instanceId ?? NO_PROVIDER_MODEL_SELECTION.instanceId;
  const selectedProvider: ProviderDriverKind =
    selection.selectedProviderEntry?.driverKind ?? selection.requestedDriverKind;
  const modelState = deriveEffectiveComposerModelState({
    draft: draftModelState,
    threadStarted,
    providers: providerStatuses,
    selectedProvider,
    selectedInstanceId,
    requestedInstanceId: selection.requestedInstanceId,
    threadModelSelection,
    projectModelSelection,
    settings,
  });
  const selectedProviderModels = selection.selectedProviderEntry?.models ?? NO_PROVIDER_MODELS;
  const composerProviderState = getComposerProviderState({
    provider: selectedProvider,
    model: modelState.selectedModel,
    models: selectedProviderModels,
    promptInjectionState,
    modelOptions: modelState.modelOptions?.[selectedInstanceId],
  });
  return {
    providerInstanceEntries,
    ...selection,
    selectedInstanceId,
    selectedProvider,
    selectedProviderModels,
    composerModelOptions: modelState.modelOptions,
    selectedModel: modelState.selectedModel,
    composerProviderState,
  };
}
