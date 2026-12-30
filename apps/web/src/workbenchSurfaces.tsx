import { Component, useLayoutEffect, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ConversationLayoutContext } from "./conversationLayout";
import { ThreadRouteView } from "./components/ThreadRouteView";
import { SidebarProvider } from "./components/ui/sidebar";

import {
  snapshot,
  subscribe,
  WorkbenchSurfaceContext,
  type WorkbenchSurfaceSession,
} from "./workbenchSurfaceRegistry";

class SurfaceBoundary extends Component<
  { surface: WorkbenchSurfaceSession; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    this.props.surface.fail(error);
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}
function MountedSurface({
  surface,
  children,
}: {
  surface: WorkbenchSurfaceSession;
  children: ReactNode;
}) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A rendered native view acknowledges mounting separately from conversation readiness.
  useLayoutEffect(() => surface.confirmMounted(), [surface]);
  return children;
}
export function WorkbenchSurfaces({ children }: { readonly children: ReactNode }) {
  const mounted = useSyncExternalStore(subscribe, snapshot, snapshot);
  return mounted.map((surface) => {
    const wrap = (content: ReactNode) =>
      createPortal(
        <SurfaceBoundary surface={surface}>
          <WorkbenchSurfaceContext value={surface}>
            <MountedSurface surface={surface}>{content}</MountedSurface>
          </WorkbenchSurfaceContext>
        </SurfaceBoundary>,
        surface.container,
        surface.id,
      );
    if (surface.layout === "workbench") return wrap(children);
    const parts = surface.path.split("?")[0]!.split("/").filter(Boolean).map(decodeURIComponent);
    if (parts.length !== 2)
      throw new Error("A conversation surface requires a native thread route.");
    return wrap(
      <ConversationLayoutContext value={surface.layout}>
        <SidebarProvider defaultOpen={false} className="h-full! min-h-0!">
          <ThreadRouteView
            target={{
              kind: "server",
              threadRef: {
                environmentId: parts[0] as EnvironmentId,
                threadId: parts[1] as ThreadId,
              },
            }}
          />
        </SidebarProvider>
      </ConversationLayoutContext>,
    );
  });
}
