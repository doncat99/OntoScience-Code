import { useLayoutEffect, useRef } from "react";
import { attachWorkbenchSurface, WorkbenchSurfaceSession } from "./workbenchSurfaceRegistry";
import type { WorkbenchHostOptions, NativeSurface, NativeSurfaceOptions } from "./workbenchHost";

export function createWorkbenchSurfaceOwner(
  options: Pick<WorkbenchHostOptions, "workspaceId" | "signal">,
  container: HTMLElement,
  navigate: (path: string) => Promise<void>,
) {
  options.signal.throwIfAborted();
  const parking = document.createElement("div");
  parking.hidden = true;
  parking.inert = true;
  container.append(parking);
  const entries = new Map<
    string,
    { surface: NativeSurface; session: WorkbenchSurfaceSession; lastUsed: number }
  >();
  let disposed = false;
  let runtimeFailure: Error | undefined;
  let useOrder = 0;
  const activate = (target?: WorkbenchSurfaceSession) => {
    for (const entry of entries.values()) entry.session.setActive(entry.session === target);
  };
  const assertLive = () => {
    options.signal.throwIfAborted();
    if (disposed) throw new Error("Native workbench was released.");
    if (runtimeFailure) throw runtimeFailure;
  };
  const trim = () => {
    const inactive = [...entries]
      .filter(
        ([, entry]) =>
          entry.session.layout !== "workbench" &&
          !entry.session.getSnapshot().attached &&
          !entry.session.working &&
          !entry.session
            .getSnapshot()
            .composers.some((slot) => slot.state.prompt.trim() || slot.state.attachmentCount > 0),
      )
      .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    while (entries.size > 5 && inactive.length) inactive.shift()![1].surface.dispose();
  };
  const createSurface = async (
    path: string,
    layout: WorkbenchHostOptions["layout"] = "workbench",
    binding: NativeSurfaceOptions = {},
  ): Promise<NativeSurface> => {
    assertLive();
    if (!path.startsWith("/") || path.startsWith("//"))
      throw new Error("Workbench navigation must be an internal route.");
    const key = JSON.stringify([
      layout,
      layout === "workbench" ? null : path,
      binding.bindingId ?? null,
    ]);
    const existing = entries.get(key);
    if (existing && existing.session.getSnapshot().status !== "failed") {
      existing.session.setHostEmptyContent(binding.hostEmptyContent ?? false);
      if (layout === "workbench") await navigate(path);
      return existing.surface;
    }
    existing?.surface.dispose();
    const container = document.createElement("div");
    container.className = "flex flex-1 min-w-0 min-h-0 overflow-hidden";
    parking.append(container);
    const session = new WorkbenchSurfaceSession(
      container,
      path,
      layout,
      options.workspaceId,
      options.signal,
      binding.bindingId,
    );
    const focus = () => activate(session);
    container.addEventListener("focusin", focus);
    container.addEventListener("pointerdown", focus);
    let detachView: (() => void) | undefined;
    session.setHostEmptyContent(binding.hostEmptyContent ?? false);
    let attachment: symbol | undefined;
    const surface: NativeSurface = {
      id: session.id,
      mounted: session.mounted,
      getSnapshot: session.getSnapshot,
      subscribe: session.subscribe,
      observe: session.observe,
      dispatch: session.dispatch,
      setPresentation: session.setPresentation,
      Component: function NativeWorkbenchSurface() {
        const slot = useRef<HTMLDivElement>(null);
        // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The native owner transfers one retained surface using an explicit attachment lease.
        useLayoutEffect(() => {
          assertLive();
          session.assertLive();
          const target = slot.current;
          if (!target) return;
          const lease = Symbol();
          attachment = lease;
          target.append(container);
          session.setAttached(true);
          if (![...entries.values()].some((entry) => entry.session.getSnapshot().active))
            activate(session);
          return () => {
            if (attachment !== lease || disposed || session.signal.aborted) return;
            attachment = undefined;
            session.setAttached(false);
            if (session.getSnapshot().active) activate();
            parking.append(container);
            const entry = entries.get(key);
            if (entry) entry.lastUsed = ++useOrder;
            queueMicrotask(trim);
          };
        }, []);
        return <div ref={slot} className="flex flex-1 min-w-0 min-h-0 overflow-hidden" />;
      },
      dispose() {
        if (session.getSnapshot().status === "disposed") return;
        container.removeEventListener("focusin", focus);
        container.removeEventListener("pointerdown", focus);
        detachView?.();
        session.dispose();
        container.remove();
        entries.delete(key);
      },
    };
    entries.set(key, { surface, session, lastUsed: ++useOrder });
    detachView = attachWorkbenchSurface(session);
    if (layout === "workbench") await navigate(path);
    return surface;
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const entry of entries.values()) entry.surface.dispose();
    parking.remove();
    options.signal.removeEventListener("abort", dispose);
  };
  options.signal.addEventListener("abort", dispose, { once: true });
  return {
    createSurface,
    dispose,
    fail(error: unknown) {
      runtimeFailure = error instanceof Error ? error : new Error(String(error));
      for (const entry of entries.values()) entry.session.fail(runtimeFailure, true);
    },
  };
}
