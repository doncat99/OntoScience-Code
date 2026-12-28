/** Only conflicting mutations share a key. Aborted waiters leave before admission. */
export class T3OperationQueue {
  private readSlot = 0;
  private readonly pending = new Map<string, Array<{ start(): void }>>();

  read<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    let key = `read:${this.readSlot}`;
    for (let offset = 0; offset < 4; offset++) {
      const candidate = `read:${(this.readSlot + offset) % 4}`;
      if ((this.pending.get(candidate)?.length ?? 0) < (this.pending.get(key)?.length ?? 0))
        key = candidate;
    }
    this.readSlot = (this.readSlot + 1) % 4;
    return this.run(key, operation, signal);
  }

  run<T>(
    key: string,
    operation: () => Promise<T>,
    signal?: AbortSignal,
    onWait?: (ms: number) => void,
  ): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise<T>((resolve, reject) => {
      const startedAt = performance.now();
      const queue = this.pending.get(key) ?? [];
      const cancel = () => {
        const index = queue.indexOf(task);
        if (index < 0) return;
        queue.splice(index, 1);
        signal?.removeEventListener("abort", cancel);
        reject(signal?.reason);
      };
      const task = {
        start: () => {
          signal?.removeEventListener("abort", cancel);
          onWait?.(performance.now() - startedAt);
          void Promise.resolve()
            .then(() => {
              signal?.throwIfAborted();
              return operation();
            })
            .then(resolve, reject)
            .finally(() => {
              queue.shift();
              if (queue.length) queue[0]!.start();
              else this.pending.delete(key);
            });
        },
      };
      if (queue.length >= 128) {
        reject(new Error("Too many pending T3 operations for this resource."));
        return;
      }
      this.pending.set(key, queue);
      queue.push(task);
      if (queue.length === 1) task.start();
      else signal?.addEventListener("abort", cancel, { once: true });
    });
  }
}
