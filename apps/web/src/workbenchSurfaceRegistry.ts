import * as SecureRandom from "effect/crypto/SecureRandom";
import { createContext, useContext, useSyncExternalStore } from "react";
import {
  readWorkbenchHost,
  type CapturedHostTurn,
  type ComposerHostSlot,
  type ComposerHostState,
  type ConversationHostCommand,
  type NativeHostTurn,
  type NativeSurfaceEvent,
  type NativeSurfaceSnapshot,
  type NativeSurfacePresentation,
} from "./workbenchHost";

/** Native views and command admission share this owner, including while parked. */
export class WorkbenchSurfaceSession {
  readonly id = SecureRandom.uuidV4Unsafe();
  private resolveMounted!: () => void;
  private rejectMounted!: (error: unknown) => void;
  readonly mounted = new Promise<void>((resolve, reject) => {
    this.resolveMounted = resolve;
    this.rejectMounted = reject;
  });
  confirmMounted() {
    this.resolveMounted();
  }
  private readonly controller = new AbortController();
  readonly signal: AbortSignal;
  private state: NativeSurfaceSnapshot;
  private readonly listeners = new Set<() => void>();
  private readonly observers = new Set<(event: NativeSurfaceEvent) => void>();
  private readonly consumers = new Map<
    string,
    {
      primary: boolean;
      receive(command: ConversationHostCommand): void;
    }
  >();
  private readonly workingThreads = new Set<string>();
  get working() {
    return this.workingThreads.size > 0;
  }
  setWorking(threadId: string, working: boolean) {
    if (working) this.workingThreads.add(threadId);
    else this.workingThreads.delete(threadId);
  }
  private latestState: NativeSurfaceEvent | undefined;
  private latestMessage: NativeSurfaceEvent | undefined;
  constructor(
    readonly container: HTMLElement,
    readonly path: string,
    readonly layout: "workbench" | "conversation" | "compact",
    readonly workspaceId: string,
    workspaceSignal: AbortSignal,
    readonly bindingId?: string,
  ) {
    this.signal = AbortSignal.any([workspaceSignal, this.controller.signal]);
    void this.mounted.catch(() => {});
    this.state = {
      id: this.id,
      workspaceId,
      bindingId,
      status: "preparing",
      attached: false,
      active: false,
      hostEmptyContent: false,
      composers: [],
      regions: {},
    };
  }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  observe = (listener: (event: NativeSurfaceEvent) => void) => {
    this.observers.add(listener);
    if (this.latestState) listener(this.latestState);
    if (this.latestMessage) listener(this.latestMessage);
    return () => {
      this.observers.delete(listener);
    };
  };
  private update(change: Partial<NativeSurfaceSnapshot>) {
    this.state = { ...this.state, ...change };
    for (const listener of this.listeners) listener();
  }
  setPresentation = (presentation: NativeSurfacePresentation | undefined) => {
    this.update({ presentation });
  };
  setRegion(name: "header-actions" | "empty", element: HTMLElement) {
    this.update({ regions: { ...this.state.regions, [name]: element } });
    return () => {
      if (this.state.regions[name] !== element) return;
      const regions = { ...this.state.regions };
      delete regions[name];
      this.update({ regions });
    };
  }
  setHostEmptyContent(hostEmptyContent: boolean) {
    if (hostEmptyContent !== this.state.hostEmptyContent) this.update({ hostEmptyContent });
  }
  setActive(active: boolean) {
    this.update({ active });
  }
  setAttached(attached: boolean) {
    this.assertLive();
    this.update({ attached });
  }
  assertLive() {
    this.signal.throwIfAborted();
    if (this.state.status === "disposed" || this.state.status === "failed")
      throw new Error("Native surface was released.");
  }
  connect(threadId: string, receive: (command: ConversationHostCommand) => void, primary: boolean) {
    this.assertLive();
    if (this.consumers.has(threadId))
      throw new Error("A native thread cannot own two conversation inputs in the same surface.");
    if (primary && [...this.consumers.values()].some((consumer) => consumer.primary))
      throw new Error("A native surface cannot own two primary conversation inputs.");
    const consumer = { primary, receive };
    this.consumers.set(threadId, consumer);
    this.update({ ...(primary ? { threadId } : {}), status: "ready", error: undefined });
    return () => {
      if (this.consumers.get(threadId) !== consumer) return;
      this.consumers.delete(threadId);
      this.workingThreads.delete(threadId);
      this.update({
        ...(primary ? { threadId: undefined } : {}),
        status:
          this.state.status === "ready"
            ? this.consumers.size > 0
              ? "ready"
              : "preparing"
            : this.state.status,
      });
    };
  }
  dispatch = (command: ConversationHostCommand) => {
    this.assertLive();
    if (
      !this.state.attached ||
      this.state.status !== "ready" ||
      !this.consumers.has(command.threadId)
    )
      throw new Error("The requested native conversation is not attached and ready.");
    this.consumers.get(command.threadId)!.receive(command);
  };
  removeComposer(id: string) {
    this.update({ composers: this.state.composers.filter((item) => item.id !== id) });
  }
  setComposer(id: string, container: HTMLElement, state: ComposerHostState) {
    this.assertLive();
    const slot: ComposerHostSlot = { id, surfaceId: this.id, container, state };
    this.update({ composers: [...this.state.composers.filter((item) => item.id !== id), slot] });
  }
  captureTurn(
    turn: Omit<NativeHostTurn, "surfaceId" | "workspaceId" | "bindingId">,
  ): CapturedHostTurn | undefined {
    this.assertLive();
    if (!this.state.attached || this.state.status !== "ready" || !this.consumers.has(turn.threadId))
      throw new Error("The conversation changed before this turn was accepted.");
    return readWorkbenchHost()?.conversation?.captureTurn({
      ...turn,
      workspaceId: this.workspaceId,
      surfaceId: this.id,
      bindingId: this.bindingId,
      signal: AbortSignal.any([this.signal, turn.signal]),
    });
  }
  publish(event: NativeSurfaceEvent) {
    if (this.signal.aborted || this.state.status === "failed" || this.state.status === "disposed")
      return;
    if (event.type === "state") {
      this.setWorking(event.state.threadId, event.state.streaming);
      this.latestState = event;
    } else this.latestMessage = event;
    for (const observer of this.observers) observer(event);
  }
  fail(error: unknown, restartRequired = false) {
    if (this.state.status === "disposed") return;
    this.controller.abort(error);
    this.rejectMounted(error);
    this.update({
      status: "failed",
      restartRequired,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  dispose() {
    if (this.state.status === "disposed") return;
    this.controller.abort(new DOMException("surface-disposed", "AbortError"));
    this.rejectMounted(new Error("Native surface was released."));
    this.consumers.clear();
    this.workingThreads.clear();
    this.update({
      status: "disposed",
      attached: false,
      active: false,
      threadId: undefined,
      presentation: undefined,
      hostEmptyContent: false,
      composers: [],
      regions: {},
    });
    this.latestState = undefined;
    this.latestMessage = undefined;
    this.listeners.clear();
    this.observers.clear();
  }
}

const listeners = new Set<() => void>();
let surfaces: readonly WorkbenchSurfaceSession[] = [];
export function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function snapshot() {
  return surfaces;
}
export function attachWorkbenchSurface(surface: WorkbenchSurfaceSession) {
  if (surfaces.includes(surface)) throw new Error("Native surface is already registered.");
  if (surface.layout === "workbench" && surfaces.some((value) => value.layout === "workbench"))
    throw new Error("The native workbench is already mounted.");
  surfaces = [...surfaces, surface];
  for (const listener of listeners) listener();
  return () => {
    surfaces = surfaces.filter((value) => value !== surface);
    for (const listener of listeners) listener();
  };
}
export const WorkbenchSurfaceContext = createContext<WorkbenchSurfaceSession | undefined>(
  undefined,
);
export function useWorkbenchSurface() {
  return useContext(WorkbenchSurfaceContext);
}

const noSubscribe = () => () => {};
const emptyPresentation = () => undefined;
export function useSurfacePresentation() {
  const surface = useWorkbenchSurface();
  return useSyncExternalStore(
    surface?.subscribe ?? noSubscribe,
    () => surface?.getSnapshot().presentation,
    emptyPresentation,
  );
}

const emptySnapshot = () => undefined;
export function useNativeSurfaceSnapshot() {
  const surface = useWorkbenchSurface();
  return useSyncExternalStore(
    surface?.subscribe ?? noSubscribe,
    surface?.getSnapshot ?? emptySnapshot,
    emptySnapshot,
  );
}
