import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../test/render";
import { createWorkbenchSurfaceOwner } from "./workbenchSurfaceOwner";
import { snapshot } from "./workbenchSurfaceRegistry";
import type { WorkbenchHostOptions, NativeSurfaceOptions } from "./workbenchHost";

const receive = vi.fn();
function options(signal: AbortSignal): WorkbenchHostOptions {
  return {
    signal,
    workspaceId: "workspace",
    httpBaseUrl: "http://localhost",
    wsBaseUrl: "ws://localhost",
    readBearerToken: async () => "test",
  };
}
async function readySurface(
  native: ReturnType<typeof createWorkbenchSurfaceOwner>,
  path: string,
  binding?: NativeSurfaceOptions,
) {
  const surface = await native.createSurface(path, "compact", binding);
  if (surface.getSnapshot().status === "preparing") {
    const session = snapshot().find((item) => item.id === surface.id)!;
    const input = document.createElement("textarea");
    input.value = "retained draft";
    session.container.append(input);
    session.connect(path.split("/").at(-1)!, receive, true);
    session.confirmMounted();
  }
  return surface;
}

it("owns retained DOM and exact attachment handoff, including late detach", async () => {
  const controller = new AbortController();
  const native = await act(() =>
    createWorkbenchSurfaceOwner(options(controller.signal), document.body, async () => {}),
  );
  try {
    const surface = await act(() =>
      readySurface(native, "/environment/thread", { bindingId: "mail:a" }),
    );
    await surface.mounted;
    expect(surface.getSnapshot()).toMatchObject({
      status: "ready",
      attached: false,
      bindingId: "mail:a",
    });
    expect(() => surface.dispatch({ type: "stop", threadId: "thread" })).toThrow();
    await using first = await render(<surface.Component />, { router: false, locale: false });
    const input = first.container.querySelector("textarea")!;
    input.value = "user draft";
    await using second = await render(<surface.Component />, { router: false, locale: false });
    expect(second.container.querySelector("textarea")).toBe(input);
    await first.unmount();
    expect(surface.getSnapshot().attached).toBe(true);
    surface.dispatch({ type: "stop", threadId: "thread" });
    expect(receive).toHaveBeenCalledWith({ type: "stop", threadId: "thread" });
    await second.unmount();
    expect(surface.getSnapshot().attached).toBe(false);
    expect(await readySurface(native, "/environment/thread", { bindingId: "mail:a" })).toBe(
      surface,
    );
    await using third = await render(<surface.Component />, { router: false, locale: false });
    expect(third.container.querySelector("textarea")).toBe(input);
    expect(input.value).toBe("user draft");
    await act(() => controller.abort());
    expect(surface.getSnapshot()).toMatchObject({ status: "disposed", attached: false });
    expect(() => surface.dispatch({ type: "stop", threadId: "thread" })).toThrow();
  } finally {
    await act(() => native.dispose());
  }
});

it("isolates equal thread paths by business binding and preserves attachment drafts during eviction", async () => {
  const native = await act(() =>
    createWorkbenchSurfaceOwner(
      options(new AbortController().signal),
      document.body,
      async () => {},
    ),
  );
  try {
    const protectedSurface = await act(() =>
      readySurface(native, "/environment/thread", { bindingId: "mail:a" }),
    );
    const another = await act(() =>
      readySurface(native, "/environment/thread", { bindingId: "mail:b" }),
    );
    expect(another.id).not.toBe(protectedSurface.id);
    const { snapshot } = await import("./workbenchSurfaceRegistry");
    const session = snapshot().find((item) => item.id === protectedSurface.id)!;
    session.setComposer("attachment-draft", document.createElement("div"), {
      threadId: "thread",
      prompt: "",
      attachmentCount: 1,
      modelSelection: { instanceId: "provider", model: "model" },
      contextWindow: null,
    });
    for (let index = 0; index < 6; index++) {
      const surface = await act(() => readySurface(native, `/environment/thread-${index}`));
      await using _view = await render(<surface.Component />, { router: false, locale: false });
    }
    expect(protectedSurface.getSnapshot().status).toBe("ready");
    expect(another.getSnapshot().status).toBe("disposed");
  } finally {
    await act(() => native.dispose());
  }
});

it("replaces a failed surface without letting late detach touch its replacement", async () => {
  const native = createWorkbenchSurfaceOwner(
    options(new AbortController().signal),
    document.body,
    async () => {},
  );
  try {
    const old = await act(() => readySurface(native, "/environment/thread"));
    await using first = await render(<old.Component />, { router: false, locale: false });
    await act(() =>
      snapshot()
        .find((item) => item.id === old.id)!
        .fail(new Error("view failed")),
    );
    const next = await act(() => readySurface(native, "/environment/thread"));
    await using second = await render(<next.Component />, { router: false, locale: false });
    await first.unmount();
    expect(old.getSnapshot().status).toBe("disposed");
    expect(next.getSnapshot()).toMatchObject({ status: "ready", attached: true });
    await act(() => native.fail(new Error("runtime failed")));
    expect(next.getSnapshot()).toMatchObject({ status: "failed", restartRequired: true });
    await expect(native.createSurface("/environment/thread")).rejects.toThrow("runtime failed");
    await second.unmount();
  } finally {
    await act(() => native.dispose());
  }
});
