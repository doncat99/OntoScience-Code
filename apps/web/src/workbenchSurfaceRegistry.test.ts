import { describe, expect, it, vi } from "vite-plus/test";
import { configureWorkbenchHost, type NativeHostTurn } from "./workbenchHost";
import {
  attachWorkbenchSurface,
  snapshot,
  subscribe,
  WorkbenchSurfaceSession,
} from "./workbenchSurfaceRegistry";

const captureTurn = vi.fn((_turn: NativeHostTurn) => ({ readContext: async () => null }));
configureWorkbenchHost({
  workspaceId: "workspace",
  signal: new AbortController().signal,
  httpBaseUrl: "http://localhost",
  wsBaseUrl: "ws://localhost",
  readBearerToken: async () => "",
  conversation: { captureTurn },
});
const surface = (
  layout: "workbench" | "compact" | "conversation" = "compact",
  signal = new AbortController().signal,
) =>
  new WorkbenchSurfaceSession(
    {} as HTMLElement,
    "/environment/thread",
    layout,
    "workspace",
    signal,
    "material-one",
  );
const turn = (signal = new AbortController().signal) => ({
  threadId: "thread",
  projectId: "project",
  draft: false,
  requestId: "request",
  text: "Question",
  files: [],
  attachmentCount: 0,
  modelSelection: { instanceId: "codex-managed", model: "model", options: [] },
  signal,
});

describe("native surface ownership", () => {
  it("retains independent surfaces and releases exactly the registered surface", () => {
    const a = surface();
    const b = surface();
    const releaseA = attachWorkbenchSurface(a);
    const releaseB = attachWorkbenchSurface(b);
    try {
      expect(snapshot()).toEqual([a, b]);
      releaseA();
      releaseA();
      expect(snapshot()).toEqual([b]);
    } finally {
      releaseA();
      releaseB();
    }
  });
  it("permits only one full workbench without disturbing business surfaces", () => {
    const full = surface("workbench");
    const side = surface();
    const release = attachWorkbenchSurface(full);
    const releaseSide = attachWorkbenchSurface(side);
    try {
      expect(() => attachWorkbenchSurface(surface("workbench"))).toThrow("already mounted");
      expect(snapshot()).toEqual([full, side]);
    } finally {
      release();
      releaseSide();
    }
  });
  it("unsubscribes registry observers", () => {
    const changed = vi.fn();
    const stop = subscribe(changed);
    const release = attachWorkbenchSurface(surface());
    stop();
    release();
    expect(changed).toHaveBeenCalledTimes(1);
  });
  it("admits commands only to the exact attached ready native input", () => {
    const session = surface();
    const receive = vi.fn();
    expect(() => session.dispatch({ type: "stop", threadId: "thread" })).toThrow(
      "not attached and ready",
    );
    const disconnect = session.connect("thread", receive, true);
    session.setAttached(true);
    expect(() => session.dispatch({ type: "stop", threadId: "other" })).toThrow();
    session.dispatch({ type: "stop", threadId: "thread" });
    expect(receive).toHaveBeenCalledTimes(1);
    session.setAttached(false);
    expect(() => session.captureTurn(turn())).toThrow("changed");
    disconnect();
    session.dispose();
  });
  it("does not infer main thread from subscription order", () => {
    const a = surface();
    const b = surface();
    const receiveA = vi.fn();
    const receiveB = vi.fn();
    a.connect("thread", receiveA, true);
    b.connect("thread", receiveB, true);
    a.setAttached(true);
    b.setAttached(true);
    a.dispatch({ type: "draft", threadId: "thread", text: "Only A" });
    expect(receiveA).toHaveBeenCalledTimes(1);
    expect(receiveB).not.toHaveBeenCalled();
    expect(() => a.connect("second", vi.fn(), true)).toThrow("two primary conversation inputs");
    a.dispose();
    b.dispose();
  });
  it("keeps native nested inputs separate without changing the primary thread", () => {
    const session = surface();
    const primary = vi.fn();
    const nested = vi.fn();
    session.connect("nested", nested, false);
    expect(session.getSnapshot().threadId).toBeUndefined();
    session.connect("thread", primary, true);
    session.setAttached(true);
    session.setWorking("nested", true);
    session.setWorking("thread", false);
    expect(session.working).toBe(true);
    expect(session.getSnapshot().threadId).toBe("thread");
    session.dispatch({ type: "stop", threadId: "nested" });
    expect(nested).toHaveBeenCalledOnce();
    expect(primary).not.toHaveBeenCalled();
    session.captureTurn({ ...turn(), threadId: "nested" });
    expect(captureTurn.mock.calls.at(-1)![0].threadId).toBe("nested");
    session.dispose();
  });
  it("provides exact workspace surface binding draft and request identity to capture", () => {
    const session = surface();
    session.connect("thread", vi.fn(), true);
    session.setAttached(true);
    session.captureTurn({ ...turn(), draft: true, draftId: "draft-one" });
    const received = captureTurn.mock.calls.at(-1)![0];
    expect(received).toMatchObject({
      workspaceId: "workspace",
      surfaceId: session.id,
      bindingId: "material-one",
      threadId: "thread",
      draftId: "draft-one",
      requestId: "request",
    });
    expect(received.signal.aborted).toBe(false);
    session.dispose();
    expect(received.signal.aborted).toBe(true);
  });
  it("keeps a stable composer slot while content changes", () => {
    const session = surface();
    const container = {} as HTMLElement;
    const state = {
      threadId: "thread",
      prompt: "First",
      attachmentCount: 1,
      modelSelection: { instanceId: "provider", model: "model" },
      contextWindow: null,
    };
    session.setComposer("slot", container, state);
    session.setComposer("slot", container, { ...state, prompt: "Second" });
    expect(session.getSnapshot().composers).toHaveLength(1);
    expect(session.getSnapshot().composers[0]?.container).toBe(container);
    session.removeComposer("slot");
    expect(session.getSnapshot().composers).toHaveLength(0);
    session.dispose();
  });
  it("replays native run state to a newly attached host observer", () => {
    const session = surface();
    const event = {
      type: "state" as const,
      state: {
        threadId: "thread",
        requestId: "request",
        runId: "run",
        content: "",
        streaming: true,
        error: null,
      },
    };
    session.publish(event);
    const observe = vi.fn();
    session.observe(observe);
    expect(observe).toHaveBeenCalledWith(event);
    expect(session.working).toBe(true);
    session.dispose();
  });
  it("rejects late work after workspace cancellation without routing to another surface", () => {
    const controller = new AbortController();
    const session = surface("compact", controller.signal);
    session.connect("thread", vi.fn(), true);
    session.setAttached(true);
    controller.abort();
    expect(() => session.dispatch({ type: "stop", threadId: "thread" })).toThrow();
    expect(() => session.captureTurn(turn())).toThrow();
    session.dispose();
  });
  it("reports late native errors and cannot accept more turns", async () => {
    const session = surface();
    session.confirmMounted();
    await session.mounted;
    session.fail(new Error("Native rendering failed"));
    expect(session.signal.aborted).toBe(true);
    expect(session.getSnapshot()).toMatchObject({
      status: "failed",
      error: "Native rendering failed",
    });
    expect(() => session.captureTurn(turn())).toThrow();
    session.dispose();
  });
});
