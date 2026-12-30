import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { WorkbenchSurfaceContext, WorkbenchSurfaceSession } from "../../workbenchSurfaceRegistry";
import { submitConversationHostTurn, useConversationHost } from "./conversationHost";

it("stages files-only drafts on the addressed surface and reports failures", async () => {
  const session = new WorkbenchSurfaceSession(
    document.createElement("div"),
    "/env/thread",
    "compact",
    "workspace",
    new AbortController().signal,
  );
  session.setAttached(true);
  const onEvent = vi.fn();
  session.observe(onEvent);
  const draft = vi.fn(async (_text: string | undefined, _files?: File[]) => {});
  function Harness() {
    useConversationHost({
      primary: true,
      threadId: "thread",
      draft,
      send: async () => {},
      stop: () => {},
      assistant: undefined,
      working: false,
      error: null,
      messages: [],
      runs: [],
    });
    return null;
  }
  await using _screen = await render(
    <WorkbenchSurfaceContext value={session}>
      <Harness />
    </WorkbenchSurfaceContext>,
    { router: false, locale: false },
  );
  const file = new File(["evidence"], "evidence.txt", { type: "text/plain" });
  await act(async () => session.dispatch({ type: "draft", threadId: "thread", files: [file] }));
  expect(draft).toHaveBeenCalledWith(undefined, [file]);
  expect(() => session.dispatch({ type: "draft", threadId: "other", files: [file] })).toThrow();
  draft.mockRejectedValueOnce(new Error("Attachment upload failed."));
  await act(async () =>
    session.dispatch({ type: "draft", threadId: "thread", requestId: "attach-1", files: [file] }),
  );
  expect(onEvent).toHaveBeenCalledWith({
    type: "state",
    state: {
      threadId: "thread",
      requestId: "attach-1",
      runId: null,
      content: "",
      streaming: false,
      error: "Attachment upload failed.",
    },
  });
});
it("submits the captured business turn without rereading current UI state", async () => {
  const signal = new AbortController().signal;
  expect(await submitConversationHostTurn({ readContext: async () => null }, signal)).toBe(false);
  const submitTurn = vi.fn(async () => true);
  const captured = { readContext: async () => null, submitTurn };
  expect(await submitConversationHostTurn(captured, signal)).toBe(true);
  submitTurn.mockRejectedValueOnce(new Error("Business capability is not ready."));
  await expect(submitConversationHostTurn(captured, signal)).rejects.toThrow("not ready");
});
