import { readWorkbenchHost } from "../../workbenchHost";

const pendingRows = new Map<string, () => void>();

export function trackSendDisplay(threadId: string, messageId: string, startedAt: number) {
  const report = readWorkbenchHost()?.conversation?.onSendTiming;
  const stage = (stage: "accepted" | "displayed" | "context-ready" | "failed") => {
    try {
      report?.({ threadId, messageId, stage, durationMs: performance.now() - startedAt });
    } catch {
      // Host diagnostics must not change whether a message is sent.
    }
  };
  stage("accepted");
  pendingRows.set(messageId, () => stage("displayed"));
  if (pendingRows.size > 128) pendingRows.delete(pendingRows.keys().next().value!);
  return {
    stage,
    finish: (failed: boolean) => {
      if (failed) pendingRows.delete(messageId);
    },
  };
}

export function observeSendRow(messageId: string, element: HTMLElement | null) {
  const report = pendingRows.get(messageId);
  if (!element || !report) return;
  pendingRows.delete(messageId);
  requestAnimationFrame(() => {
    if (element.isConnected && element.getClientRects().length > 0) report();
  });
}
