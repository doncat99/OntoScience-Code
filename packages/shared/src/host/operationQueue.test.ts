import { expect, it } from "vite-plus/test";
import { T3OperationQueue } from "./operationQueue.ts";

it("keeps conflicting mutations ordered while unrelated resources proceed", async () => {
  const queue = new T3OperationQueue();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const events: string[] = [];
  const first = queue.run("project-a", async () => {
    events.push("first");
    await gate;
  });
  const second = queue.run("project-a", async () => {
    events.push("second");
  });
  await queue.run("project-b", async () => {
    events.push("independent");
  });
  expect(events).toEqual(["first", "independent"]);
  release();
  await Promise.all([first, second]);
  expect(events).toEqual(["first", "independent", "second"]);
});

it("removes a cancelled waiter before admitting another mutation", async () => {
  const queue = new T3OperationQueue();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const first = queue.run("object", async () => gate);
  const controller = new AbortController();
  let called = false;
  const waiting = queue.run(
    "object",
    async () => {
      called = true;
    },
    controller.signal,
  );
  controller.abort("route-left");
  await expect(waiting).rejects.toBe("route-left");
  release();
  await first;
  await queue.run("object", async () => {});
  expect(called).toBe(false);
});
