import { useId, useLayoutEffect, useRef } from "react";
import type { ComposerHostState } from "../../workbenchHost";
import { useWorkbenchSurface, useNativeSurfaceSnapshot } from "../../workbenchSurfaceRegistry";

export function ComposerHostTools({ state }: { state: ComposerHostState }) {
  const container = useRef<HTMLDivElement>(null);
  const surface = useWorkbenchSurface();
  const id = useId();
  const {
    threadId,
    draftId,
    prompt,
    attachmentCount,
    modelSelection: { instanceId, model },
    contextWindow,
  } = state;
  const usedTokens = contextWindow?.usedTokens;
  const maxTokens = contextWindow?.maxTokens;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Publish this native slot to its explicit surface, never to a global DOM registry.
  useLayoutEffect(() => {
    if (!surface || !container.current) return;
    surface.setComposer(id, container.current, {
      threadId,
      draftId,
      prompt,
      attachmentCount,
      modelSelection: { instanceId, model },
      contextWindow: usedTokens === undefined ? null : { usedTokens, maxTokens: maxTokens ?? null },
    });
  }, [
    surface,
    id,
    threadId,
    draftId,
    prompt,
    attachmentCount,
    instanceId,
    model,
    usedTokens,
    maxTokens,
  ]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Remove the exact native slot when its composer unmounts.
  useLayoutEffect(() => () => surface?.removeComposer(id), [surface, id]);
  return surface ? (
    <div
      ref={container}
      data-chat-composer-host-tools="true"
      className="flex min-w-0 shrink-0 items-center"
    />
  ) : null;
}

export function NativeHostRegion({ name }: { name: "header-actions" | "empty" }) {
  const snapshot = useNativeSurfaceSnapshot();
  const surface = useWorkbenchSurface();
  const regionRef = (element: HTMLDivElement | null) => {
    if (surface && element) return surface.setRegion(name, element);
  };
  return surface?.bindingId && (name !== "empty" || snapshot?.hostEmptyContent) ? (
    <div
      ref={regionRef}
      data-native-host-region={name}
      className={
        name === "empty" ? "absolute inset-0 flex items-center justify-center p-6" : "min-w-0"
      }
    />
  ) : null;
}
