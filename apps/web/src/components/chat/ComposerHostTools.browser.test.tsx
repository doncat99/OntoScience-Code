import { expect, it } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { WorkbenchSurfaceContext, WorkbenchSurfaceSession } from "../../workbenchSurfaceRegistry";
import { ComposerHostTools } from "./ComposerHostTools";
import { useState } from "react";

it("publishes a stable slot to its exact native surface and removes only that slot", async () => {
  const surface = new WorkbenchSurfaceSession(
    document.createElement("div"),
    "/env/thread",
    "compact",
    "workspace",
    new AbortController().signal,
  );
  const first = {
    threadId: "thread-a",
    prompt: "Draft",
    attachmentCount: 1,
    modelSelection: { instanceId: "provider", model: "model" },
    contextWindow: { usedTokens: 120, maxTokens: 1000 },
  };
  let update = (_state: typeof first) => {};
  function Harness() {
    const [state, setState] = useState(first);
    update = setState;
    return (
      <WorkbenchSurfaceContext value={surface}>
        <ComposerHostTools state={state} />
      </WorkbenchSurfaceContext>
    );
  }
  const screen = await render(<Harness />, { router: false, locale: false });
  const node = screen.container.querySelector("[data-chat-composer-host-tools]");
  const original = surface.getSnapshot().composers[0]!;
  expect(original.container).toBe(node);
  expect(original.state).toEqual(first);
  const next = { ...first, threadId: "thread-b", prompt: "Other draft" };
  await act(async () => update(next));
  expect(surface.getSnapshot().composers[0]).toMatchObject({
    id: original.id,
    container: node,
    state: next,
  });
  await screen[Symbol.asyncDispose]();
  expect(surface.getSnapshot().composers).toHaveLength(0);
  surface.dispose();
});
