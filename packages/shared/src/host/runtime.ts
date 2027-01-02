// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date, effecttsgo/global-timers -- This Promise-based Node embedding SDK owns child process IO, expiry checks and deadlines outside an Effect runtime.
export type T3ProviderOptionSelection = { id: string; value: string | boolean };
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import type * as NodeStream from "node:stream";
import * as NodeNet from "node:net";
import { T3RuntimeError, type T3RuntimeBundle } from "./runtimeTypes.ts";

// Drain native diagnostics while retaining only a bounded tail, never request bodies.
function nativeDiagnostics(stream: NodeJS.ReadableStream): () => string {
  let tail = Buffer.alloc(0);
  stream.on("data", (chunk: Buffer) => {
    tail = Buffer.concat([tail, chunk]).subarray(-4096);
  });
  return () =>
    tail
      .toString("utf8")
      .trim()
      .replace(/(Bearer\s+)[^\s"']+/gi, "$1[redacted]")
      .replace(
        /((?:token|api[_-]?key|password|secret|authorization)["']?\s*[:=]\s*["']?)[^\s,"'}]+/gi,
        "$1[redacted]",
      )
      .replace(/https?:\/\/[^\s"'<>]+/gi, (value) => {
        try {
          const url = new URL(value);
          return url.origin + url.pathname;
        } catch {
          return "[url]";
        }
      });
}

function waitForExit(child: NodeChildProcess.ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve) => child.once("close", () => resolve()));
}

async function terminate(child: NodeChildProcess.ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  const exited = waitForExit(child);
  child.kill("SIGTERM");
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }, 5_000);
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}

export type T3Runtime = {
  origin: string;
  browserEvent(event: Record<string, unknown>): Promise<void>;
  subscribeBrowserCommands(listener: (command: Record<string, unknown>) => void): () => void;
  openMedia(): Promise<{ origin: string; ticket: string; close(): void }>;
  deviceStreamAsset(): string;
  providers(): Promise<unknown>;
  rpc(
    method: string,
    params: Record<string, unknown>,
    options?: { signal?: AbortSignal; deadlineMs?: number },
  ): Promise<unknown>;
  clientSession(): Promise<{ token: string; expiresAt: string }>;
  registerProject(
    workspaceRoot: string,
    options?: { signal?: AbortSignal; deadlineMs?: number; title?: string; projectId?: string },
  ): Promise<string>;
  registerProjects(
    projects: ReadonlyArray<{
      readonly projectId: string;
      readonly title: string;
      readonly workspaceRoot: string;
      readonly deletedAt?: string | null;
    }>,
    options?: { signal?: AbortSignal; deadlineMs?: number },
  ): Promise<ReadonlyArray<string>>;
  deleteProject(
    projectId: string,
    options?: { signal?: AbortSignal; deadlineMs?: number },
  ): Promise<void>;
  call(
    tool: string,
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal; deadlineMs?: number },
  ): Promise<unknown>;
  run(
    prompt: string,
    options?: {
      signal?: AbortSignal;
      deadlineMs?: number;
      model?: string;
      sendMode?: "auto" | "queue" | "steer" | "restart";
      modelOptions?: T3ProviderOptionSelection[];
      providerInstanceId?: string;
      thread?: { threadId: string; projectId: string };
      workspaceRoot?: string;
      attachments?: Array<{ absolutePath: string; name: string }>;
      onStarted?: (identity: {
        threadId: string;
        runId: string;
        projectId: string;
        delivery?: T3ThreadDelivery;
      }) => void;
      onActivity?: (item: T3RuntimeActivity) => void;
    },
  ): Promise<{ threadId: string; runId: string; projectId: string; text: string }>;
  resume(
    threadId: string,
    runId: string,
    options?: {
      signal?: AbortSignal;
      deadlineMs?: number;
      projectId?: string;
      onActivity?: (item: T3RuntimeActivity) => void;
    },
  ): Promise<{ threadId: string; runId: string; projectId: string; text: string }>;
  interrupt(threadId: string, runId: string): Promise<void>;
  stop(): Promise<void>;
};

export type T3ThreadDelivery = "started" | "queued" | "steered" | "restarted";

export type T3RuntimeQuestion = {
  id: string;
  header: string;
  question: string;
  options: Array<{
    label: string;
    description: string;
    value?: string | undefined;
    preview?: string | undefined;
  }>;
  multiSelect?: boolean | undefined;
  allowCustomAnswer?: boolean | undefined;
  initialAnswer?: string | undefined;
  required?: boolean | undefined;
};

export type T3RuntimeActivity = {
  itemId: string;
  type: string;
  status: string;
  title?: string | null;
  text?: string | null;
  requestId?: string;
  runtimeRequestStatus?: "pending" | "resolved" | "expired" | "cancelled";
  responseCapability?:
    | { type: "live"; providerSessionId: string }
    | { type: "message" }
    | { type: "not_resumable"; reason: string };
  requestKind?: string;
  prompt?: string;
  options?: Array<{ decision: string; label: string; warning?: string | undefined }> | undefined;
  questions?: Array<T3RuntimeQuestion> | undefined;
  answers?: Record<string, unknown>;
};

type T3ActivityItem = T3RuntimeActivity & {
  updatedAt: string;
  runId: string | null;
  position: number;
  textTruncated: boolean;
  nextTextOffset: number | null;
};
type T3ActivityPage = {
  thread: { projectId: string };
  items: T3ActivityItem[];
  nextPosition: number | null;
  hasMore: boolean;
};
const MAX_ACTIVITY_BYTES = 8 * 1024 * 1024;
const terminalActivity = new Set(["completed", "failed", "cancelled", "interrupted"]);

function requestDetails(item: T3ActivityItem): T3RuntimeActivity {
  if (item.type !== "user_input_request" && item.type !== "approval_request") return item;
  if (!item.requestId)
    throw new T3RuntimeError("T3_CALL_FAILED", "T3 request has no native identity.");
  try {
    const payload: unknown = JSON.parse(item.text ?? "");
    if (item.type === "user_input_request") {
      const questions: unknown = Array.isArray(payload)
        ? payload
        : payload && typeof payload === "object" && "questions" in payload
          ? payload.questions
          : undefined;
      if (
        !Array.isArray(questions) ||
        !questions.every(
          (question) =>
            question &&
            typeof question.id === "string" &&
            typeof question.header === "string" &&
            typeof question.question === "string" &&
            Array.isArray(question.options) &&
            question.options.every(
              (option: {
                label?: unknown;
                description?: unknown;
                value?: unknown;
                preview?: unknown;
              }) =>
                option &&
                typeof option.label === "string" &&
                typeof option.description === "string" &&
                (option.value === undefined || typeof option.value === "string") &&
                (option.preview === undefined || typeof option.preview === "string"),
            ) &&
            (question.multiSelect === undefined || typeof question.multiSelect === "boolean") &&
            (question.required === undefined || typeof question.required === "boolean") &&
            (question.allowCustomAnswer === undefined ||
              typeof question.allowCustomAnswer === "boolean") &&
            (question.initialAnswer === undefined || typeof question.initialAnswer === "string"),
        )
      )
        throw new Error("questions");
      const answers: unknown =
        payload && typeof payload === "object" && "answers" in payload
          ? payload.answers
          : undefined;
      if (
        answers !== undefined &&
        (!answers || typeof answers !== "object" || Array.isArray(answers))
      )
        throw new Error("answers");
      return {
        ...item,
        questions,
        ...(answers ? { answers: answers as Record<string, unknown> } : {}),
      };
    }
    if (
      !payload ||
      typeof payload !== "object" ||
      !("requestKind" in payload) ||
      typeof payload.requestKind !== "string"
    )
      throw new Error("approval");
    const prompt = "prompt" in payload ? payload.prompt : undefined;
    const options = "options" in payload ? payload.options : undefined;
    if (prompt !== undefined && typeof prompt !== "string") throw new Error("prompt");
    if (
      options !== undefined &&
      (!Array.isArray(options) ||
        !options.every(
          (option) =>
            option &&
            typeof option.decision === "string" &&
            typeof option.label === "string" &&
            (option.warning === undefined || typeof option.warning === "string"),
        ))
    )
      throw new Error("options");
    return {
      ...item,
      requestKind: payload.requestKind,
      ...(prompt === undefined ? {} : { prompt }),
      ...(options === undefined ? {} : { options }),
    };
  } catch {
    throw new T3RuntimeError("T3_CALL_FAILED", `T3 request ${item.requestId} has invalid details.`);
  }
}

export async function startT3Runtime(input: {
  bundle: T3RuntimeBundle;
  baseDir: string;
  workspaceRoot: string;
  hostedDefaultManifest?: string;
  providerBrokerFile?: string;
  startupDeadlineMs?: number;
  observe?: (record: Record<string, unknown>) => void;
  signal?: AbortSignal;
}): Promise<T3Runtime> {
  if (!NodePath.isAbsolute(input.baseDir) || !NodePath.isAbsolute(input.workspaceRoot)) {
    throw new T3RuntimeError("T3_START_FAILED", "T3 state and workspace paths must be absolute.");
  }
  const startupDeadlineMs = input.startupDeadlineMs ?? 60_000;
  if (
    !Number.isSafeInteger(startupDeadlineMs) ||
    startupDeadlineMs < 1 ||
    startupDeadlineMs > 2_147_483_647
  ) {
    throw new T3RuntimeError("T3_START_FAILED", "Invalid T3 startup deadline.");
  }
  input.signal?.throwIfAborted();
  const userdata = NodePath.join(input.baseDir, "userdata");
  await NodeFSP.mkdir(userdata, { recursive: true, mode: 0o700 });
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    T3CODE_DESKTOP_BROWSER_FD: "3",
    T3CODE_DESKTOP_BROWSER_CONTROL_FD: "4",
    T3CODE_HOSTED_DEFAULT: input.hostedDefaultManifest,
    T3CODE_HOST_PROVIDER_BROKER: input.providerBrokerFile,
  };
  delete env.NODE_OPTIONS;
  delete env.NODE_PATH;
  const port = await new Promise<number>((resolve, reject) => {
    const reservation = NodeNet.createServer();
    reservation.once("error", reject);
    reservation.listen(0, "127.0.0.1", () => {
      const address = reservation.address();
      if (!address || typeof address === "string") {
        reservation.close();
        reject(new Error("T3 port allocation failed."));
        return;
      }
      reservation.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
  input.signal?.throwIfAborted();
  const child = NodeChildProcess.spawn(
    process.execPath,
    [
      input.bundle.executable,
      "--base-dir",
      input.baseDir,
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--no-browser",
    ],
    { cwd: input.workspaceRoot, env, stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"] },
  );
  const spawnedAt = performance.now();
  input.observe?.({ event: "client_t3_workbench", stage: "runtime-file", status: "started" });
  const startupDiagnostics = nativeDiagnostics(child.stderr!);
  const browserInput = child.stdio[3] as NodeStream.Duplex;
  const browserOutput = child.stdio[4] as NodeStream.Duplex;
  const browserListeners = new Set<(command: Record<string, unknown>) => void>();
  let browserBuffer = "";
  let browserFailed = false;
  browserInput.on("error", () => {
    browserFailed = true;
  });
  browserOutput.on("error", () => {
    browserFailed = true;
  });
  browserOutput.setEncoding("utf8");
  browserOutput.on("data", (chunk: string) => {
    browserBuffer += chunk;
    if (Buffer.byteLength(browserBuffer) > 8 * 1024 * 1024) {
      browserFailed = true;
      browserOutput.destroy();
      return;
    }
    let newline: number;
    while ((newline = browserBuffer.indexOf("\n")) >= 0) {
      const line = browserBuffer.slice(0, newline);
      browserBuffer = browserBuffer.slice(newline + 1);
      try {
        const command = JSON.parse(line) as Record<string, unknown>;
        for (const listener of browserListeners) listener(command);
      } catch {
        browserFailed = true;
        browserOutput.destroy();
        return;
      }
    }
  });
  const browserEvent: T3Runtime["browserEvent"] = (event) =>
    new Promise((resolve, reject) => {
      const line = JSON.stringify(event) + "\n";
      if (browserFailed || !browserInput.writable || Buffer.byteLength(line) > 8 * 1024 * 1024) {
        reject(new T3RuntimeError("T3_CALL_FAILED", "Native browser channel unavailable."));
        return;
      }
      browserInput.write(line, (error) => (error ? reject(error) : resolve()));
    });
  const subscribeBrowserCommands: T3Runtime["subscribeBrowserCommands"] = (listener) => {
    if (browserFailed)
      throw new T3RuntimeError("T3_CALL_FAILED", "Native browser channel unavailable.");
    browserListeners.add(listener);
    return () => {
      browserListeners.delete(listener);
    };
  };
  let processError: Error | undefined;
  child.on("error", (error) => {
    processError = error;
  });
  let stopping: Promise<void> | undefined;
  const activeCalls = new Set<NodeChildProcess.ChildProcess>();
  const stop = () =>
    (stopping ??= (async () => {
      input.signal?.removeEventListener("abort", onAbort);
      await Promise.all([...activeCalls].map(terminate));
      await terminate(child);
    })());
  const onAbort = () => {
    controller.abort();
    void stop();
  };

  const invokeHost = (
    hostCommand: "host-call" | "host-providers" | "host-rpc" | readonly string[],
    body: string,
    options: { signal?: AbortSignal; deadlineMs?: number } = {},
  ): Promise<unknown> => {
    if (stopping || processError || child.exitCode !== null || child.signalCode !== null) {
      return Promise.reject(new T3RuntimeError("T3_CALL_FAILED", "T3 runtime is not running."));
    }
    const deadlineMs = options.deadlineMs ?? 30_000;
    if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 1 || deadlineMs > 2_147_483_647) {
      return Promise.reject(new T3RuntimeError("T3_CALL_FAILED", "Invalid T3 call deadline."));
    }
    if (
      Buffer.byteLength(body) >
      (hostCommand === "host-rpc" && JSON.parse(body).method === "voice.transcribe"
        ? 32 * 1024 * 1024
        : 1024 * 1024)
    )
      return Promise.reject(new T3RuntimeError("T3_CALL_FAILED", "T3 request exceeds 1 MiB."));
    if (options.signal?.aborted) return Promise.reject(options.signal.reason);
    const started = performance.now();
    let operation = "client-session";
    if (typeof hostCommand === "string") {
      operation = hostCommand;
      if (hostCommand === "host-call") operation = JSON.parse(body).tool;
      if (hostCommand === "host-rpc") operation = JSON.parse(body).method;
    }
    input.observe?.({
      event: "client_t3_workbench",
      stage: "native-command",
      operation,
      status: "started",
    });
    return new Promise((resolve, reject) => {
      const command = NodeChildProcess.spawn(
        process.execPath,
        [
          input.bundle.executable,
          ...(Array.isArray(hostCommand)
            ? [...hostCommand, "--base-dir", input.baseDir]
            : [hostCommand as string, "--base-dir", input.baseDir]),
        ],
        {
          cwd: input.workspaceRoot,
          env,
          stdio: ["pipe", "pipe", "pipe"],
        },
      );
      activeCalls.add(command);
      const diagnostics = nativeDiagnostics(command.stderr);
      const chunks: Buffer[] = [];
      let bytes = 0;
      let failure: unknown;
      const abort = () => {
        failure =
          options.signal?.reason ?? new T3RuntimeError("T3_CALL_FAILED", "T3 call canceled.");
        void terminate(command);
      };
      const timer = setTimeout(() => {
        failure = new T3RuntimeError("T3_CALL_FAILED", "T3 call deadline exceeded.");
        void terminate(command);
      }, deadlineMs);
      options.signal?.addEventListener("abort", abort, { once: true });
      command.stdout.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 8 * 1024 * 1024) {
          failure = new T3RuntimeError("T3_CALL_FAILED", "T3 response exceeds 8 MiB.");
          void terminate(command);
        } else chunks.push(chunk);
      });
      command.stdin.on("error", () => {});
      command.once("error", () => {
        failure = new T3RuntimeError("T3_CALL_FAILED", "Could not start T3 call.");
      });
      command.once("close", (code) => {
        input.observe?.({
          event: "client_t3_workbench",
          stage: "native-command",
          operation,
          status: failure || code !== 0 ? "failed" : "completed",
          durationMs: performance.now() - started,
          exitCode: code,
        });
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", abort);
        activeCalls.delete(command);
        if (failure) {
          reject(failure);
          return;
        }
        if (code !== 0) {
          reject(
            new T3RuntimeError(
              "T3_CALL_FAILED",
              `T3 ${Array.isArray(hostCommand) ? hostCommand.join(" ") : hostCommand} failed (${code ?? "terminated"}): ${diagnostics() || "No native diagnostic."}`,
            ),
          );
          return;
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch {
          reject(new T3RuntimeError("T3_CALL_FAILED", "T3 returned invalid JSON."));
        }
      });
      command.stdin.end(body);
    });
  };

  const call: T3Runtime["call"] = (tool, args, options) => {
    if (!/^(?:create_threads|t3_[a-z][a-z0-9_]*)$/u.test(tool)) {
      return Promise.reject(new T3RuntimeError("T3_CALL_FAILED", "Invalid T3 tool."));
    }
    return invokeHost("host-call", JSON.stringify({ tool, arguments: args }), options);
  };
  const rpc: T3Runtime["rpc"] = (method, params, options) =>
    invokeHost("host-rpc", JSON.stringify({ method, params }), options);
  const openMedia: T3Runtime["openMedia"] = () =>
    new Promise((resolve, reject) => {
      if (stopping || child.exitCode !== null || child.signalCode !== null) {
        reject(new T3RuntimeError("T3_CALL_FAILED", "T3 runtime is not running."));
        return;
      }
      const media = NodeChildProcess.spawn(
        process.execPath,
        [input.bundle.executable, "host-media", "--base-dir", input.baseDir],
        {
          cwd: input.workspaceRoot,
          env,
          stdio: ["pipe", "pipe", "ignore"],
        },
      );
      activeCalls.add(media);
      let text = "";
      let ready = false;
      const close = () => {
        media.stdin.end();
      };
      const timer = setTimeout(() => {
        close();
        reject(new T3RuntimeError("T3_CALL_FAILED", "Native media authorization timed out."));
      }, 15_000);
      media.on("error", () => {
        clearTimeout(timer);
        activeCalls.delete(media);
        reject(new T3RuntimeError("T3_CALL_FAILED", "Native media authorization failed."));
      });
      media.on("close", () => {
        clearTimeout(timer);
        activeCalls.delete(media);
        if (!ready)
          reject(new T3RuntimeError("T3_CALL_FAILED", "Native media authorization closed."));
      });
      media.stdout.on("data", (chunk: Buffer) => {
        if (ready) return;
        text += chunk.toString("utf8");
        if (text.length > 8192) {
          close();
          clearTimeout(timer);
          reject(new T3RuntimeError("T3_CALL_FAILED", "Invalid native media authorization."));
          return;
        }
        if (!text.includes("\n")) return;
        try {
          const grant = JSON.parse(text.slice(0, text.indexOf("\n"))) as {
            origin?: unknown;
            ticket?: unknown;
          };
          if (grant.origin !== origin || typeof grant.ticket !== "string" || !grant.ticket)
            throw new Error("Invalid grant");
          ready = true;
          clearTimeout(timer);
          resolve({ origin, ticket: grant.ticket, close });
        } catch {
          close();
          clearTimeout(timer);
          reject(new T3RuntimeError("T3_CALL_FAILED", "Invalid native media authorization."));
        }
      });
    });
  let session: { token: string; expiresAt: string } | undefined;
  let issuingSession: Promise<{ token: string; expiresAt: string }> | undefined;
  const clientSession = (): Promise<{ token: string; expiresAt: string }> => {
    if (stopping || processError || child.exitCode !== null || child.signalCode !== null) {
      return Promise.reject(new T3RuntimeError("T3_CALL_FAILED", "T3 runtime is unavailable."));
    }
    if (session && Date.parse(session.expiresAt) > Date.now() + 60_000)
      return Promise.resolve(session);
    if (issuingSession) return issuingSession;
    issuingSession = (async () => {
      const issued = (await invokeHost(
        ["auth", "session", "issue", "--ttl", "10m", "--label", "OntoScience workbench", "--json"],
        "",
      )) as { token?: unknown; expiresAt?: unknown };
      if (
        typeof issued.token !== "string" ||
        !issued.token.trim() ||
        typeof issued.expiresAt !== "string" ||
        !Number.isFinite(Date.parse(issued.expiresAt)) ||
        Date.parse(issued.expiresAt) <= Date.now() + 60_000
      ) {
        throw new T3RuntimeError("T3_CALL_FAILED", "T3 returned an invalid client session.");
      }
      session = { token: issued.token, expiresAt: issued.expiresAt };
      return session;
    })().finally(() => {
      issuingSession = undefined;
    });
    return issuingSession;
  };
  let origin = "";
  const providers = () => invokeHost("host-providers", "");
  const resolvedProjects = new Map<string, { id: string; title: string }>();
  const projectRegistrations = new Map<string, Promise<string>>();
  const registerProject = async (
    workspaceRoot: string,
    options: { signal?: AbortSignal; deadlineMs?: number; title?: string; projectId?: string } = {},
  ) => {
    const root = await NodeFSP.realpath(workspaceRoot);
    const title = options.title?.trim() || NodePath.basename(root);
    const registration = (projectRegistrations.get(root) ?? Promise.resolve())
      .catch(() => {})
      .then(async () => {
        options.signal?.throwIfAborted();
        const cached = resolvedProjects.get(root);
        if (cached) {
          let current: { id: string; workspaceRoot: string };
          try {
            current = (await call(
              "t3_project_read",
              { projectId: cached.id },
              options,
            )) as typeof current;
          } catch (error) {
            resolvedProjects.delete(root);
            throw error;
          }
          if (
            current.id !== cached.id ||
            (await NodeFSP.realpath(current.workspaceRoot)) !== root
          ) {
            resolvedProjects.delete(root);
            throw new T3RuntimeError(
              "T3_CALL_FAILED",
              "Native project mapping changed. Resolve the current project before continuing.",
            );
          }
          if (options.projectId && current.id !== options.projectId) {
            throw new T3RuntimeError(
              "T3_CALL_FAILED",
              "Host project identity is already registered with a different native identity.",
            );
          }
          if (options.title && cached.title !== title) {
            await call("t3_project_update", { projectId: cached.id, title }, options);
            cached.title = title;
          }
          return cached.id;
        }
        let cursor = 0;
        for (;;) {
          const page = (await call("t3_project_list", { cursor, limit: 100 }, options)) as {
            projects: Array<{ id: string; workspaceRoot: string; title?: string }>;
            nextCursor: number | null;
          };
          if (!Array.isArray(page.projects) || page.projects.length > 100)
            throw new T3RuntimeError("T3_CALL_FAILED", "T3 project page is invalid.");
          for (const project of page.projects) {
            const projectRoot = await NodeFSP.realpath(project.workspaceRoot).catch(
              () => undefined,
            );
            if (options.projectId && project.id === options.projectId) {
              if (projectRoot !== root) {
                throw new T3RuntimeError(
                  "T3_CALL_FAILED",
                  "Host project identity is already registered to another workspace root.",
                );
              }
              if (options.title && project.title !== title)
                await call("t3_project_update", { projectId: project.id, title }, options);
              resolvedProjects.delete(root);
              resolvedProjects.set(root, { id: project.id, title });
              return project.id;
            }
            if (projectRoot === root) {
              if (options.projectId) {
                throw new T3RuntimeError(
                  "T3_CALL_FAILED",
                  "Host project workspace is already registered with a different identity.",
                );
              }
              if (options.title && project.title !== title)
                await call("t3_project_update", { projectId: project.id, title }, options);
              resolvedProjects.delete(root);
              resolvedProjects.set(root, { id: project.id, title });
              if (resolvedProjects.size > 128)
                resolvedProjects.delete(resolvedProjects.keys().next().value!);
              return project.id;
            }
          }
          if (page.nextCursor === null) break;
          if (!Number.isSafeInteger(page.nextCursor) || page.nextCursor <= cursor) {
            throw new T3RuntimeError("T3_CALL_FAILED", "T3 project cursor did not advance.");
          }
          cursor = page.nextCursor;
        }
        const project = (await call(
          "t3_project_create",
          {
            workspaceRoot: root,
            title,
            ...(options.projectId ? { projectId: options.projectId } : {}),
          },
          options,
        )) as { id?: string };
        if (!project.id)
          throw new T3RuntimeError(
            "T3_CALL_FAILED",
            "T3 project registration returned no identity.",
          );
        resolvedProjects.set(root, { id: project.id, title });
        if (resolvedProjects.size > 128)
          resolvedProjects.delete(resolvedProjects.keys().next().value!);
        return project.id;
      });
    projectRegistrations.set(root, registration);
    try {
      return await registration;
    } finally {
      if (projectRegistrations.get(root) === registration) projectRegistrations.delete(root);
    }
  };
  const registerProjects: T3Runtime["registerProjects"] = async (projects, options = {}) => {
    if (projects.length > 2_000) {
      throw new T3RuntimeError(
        "T3_CALL_FAILED",
        "Host Project catalog exceeds its registration limit.",
      );
    }
    const canonical = [] as Array<{
      projectId: string;
      title: string;
      workspaceRoot: string;
      deletedAt: string | null;
    }>;
    const ids = new Set<string>();
    const roots = new Set<string>();
    for (const project of projects) {
      options.signal?.throwIfAborted();
      if (
        !project.projectId.trim() ||
        project.projectId !== project.projectId.trim() ||
        !project.title.trim()
      )
        throw new T3RuntimeError(
          "T3_CALL_FAILED",
          "Host Project catalog contains an invalid identity.",
        );
      const root = await NodeFSP.realpath(project.workspaceRoot);
      if (ids.has(project.projectId) || roots.has(root))
        throw new T3RuntimeError(
          "T3_CALL_FAILED",
          "Host Project catalog contains duplicate identity or workspace roots.",
        );
      ids.add(project.projectId);
      roots.add(root);
      canonical.push({
        projectId: project.projectId,
        title: project.title.trim(),
        workspaceRoot: root,
        deletedAt: project.deletedAt ?? null,
      });
    }
    const saved = new Map<
      string,
      { id: string; workspaceRoot: string; title?: string; deletedAt?: string | null }
    >();
    let cursor = 0;
    for (;;) {
      options.signal?.throwIfAborted();
      const page = (await call(
        "t3_project_list",
        { cursor, limit: 100, includeDeleted: true },
        options,
      )) as {
        projects: Array<{
          id: string;
          workspaceRoot: string;
          title?: string;
          deletedAt?: string | null;
        }>;
        nextCursor: number | null;
      };
      if (!page || !Array.isArray(page.projects) || page.projects.length > 100)
        throw new T3RuntimeError("T3_CALL_FAILED", "T3 project page is invalid.");
      for (const project of page.projects)
        saved.set(project.id, {
          ...project,
          workspaceRoot: await NodeFSP.realpath(project.workspaceRoot).catch(
            () => project.workspaceRoot,
          ),
        });
      if (page.nextCursor === null) break;
      if (!Number.isSafeInteger(page.nextCursor) || page.nextCursor <= cursor)
        throw new T3RuntimeError("T3_CALL_FAILED", "T3 project cursor did not advance.");
      cursor = page.nextCursor;
    }
    if (saved.size > 20_000) {
      throw new T3RuntimeError(
        "T3_CALL_FAILED",
        "T3 project catalog exceeds its registration limit.",
      );
    }
    const canonicalIds = new Set(canonical.map((project) => project.projectId));
    for (const project of saved.values()) {
      options.signal?.throwIfAborted();
      // Older hosted integrations registered one native MCP project per conversation.
      // Those rows are historical projections, not user projects. Archive them during
      // authoritative host reconciliation so their threads remain readable while the
      // picker exposes only the host's canonical project objects.
      if (project.id.startsWith("mcp:") && !canonicalIds.has(project.id)) {
        await call("t3_project_update", { projectId: project.id, archived: true }, options);
        saved.delete(project.id);
      }
    }
    const savedByRoot = new Map(
      [...saved.values()].map((project) => [project.workspaceRoot, project]),
    );
    const deletedByHost = new Set<string>();
    for (const project of canonical) {
      options.signal?.throwIfAborted();
      const byId = saved.get(project.projectId);
      const byRoot = savedByRoot.get(project.workspaceRoot);
      if (byId && byId.workspaceRoot !== project.workspaceRoot)
        throw new T3RuntimeError(
          "T3_CALL_FAILED",
          "Host project identity is already registered to another workspace root.",
        );
      if (byRoot && byRoot.id !== project.projectId)
        throw new T3RuntimeError(
          "T3_CALL_FAILED",
          "Host project workspace is already registered with a different identity.",
        );
      if (project.deletedAt !== null) {
        if (byId && !("deletedAt" in byId && byId.deletedAt)) {
          await call("t3_project_delete", { projectId: project.projectId, force: true }, options);
        }
        deletedByHost.add(project.projectId);
        continue;
      }
      if (byId && "deletedAt" in byId && byId.deletedAt) {
        deletedByHost.add(project.projectId);
        continue;
      }
      if (!byId) {
        const created = (await call(
          "t3_project_create",
          {
            projectId: project.projectId,
            workspaceRoot: project.workspaceRoot,
            title: project.title,
          },
          options,
        )) as { id?: string; workspaceRoot?: string };
        if (
          created.id !== project.projectId ||
          !created.workspaceRoot ||
          (await NodeFSP.realpath(created.workspaceRoot).catch(() => undefined)) !==
            project.workspaceRoot
        ) {
          throw new T3RuntimeError(
            "T3_CALL_FAILED",
            "T3 did not confirm the canonical host Project identity.",
          );
        }
      } else if (byId.title !== project.title) {
        await call(
          "t3_project_update",
          { projectId: project.projectId, title: project.title },
          options,
        );
      }
      resolvedProjects.delete(project.workspaceRoot);
      resolvedProjects.set(project.workspaceRoot, { id: project.projectId, title: project.title });
      if (resolvedProjects.size > 128)
        resolvedProjects.delete(resolvedProjects.keys().next().value!);
    }
    return [...deletedByHost];
  };
  const deleteProject: T3Runtime["deleteProject"] = async (projectId, options = {}) => {
    if (!projectId.trim() || projectId !== projectId.trim())
      throw new T3RuntimeError("T3_CALL_FAILED", "Canonical Project identity is invalid.");
    await call("t3_project_delete", { projectId, force: true }, options);
  };

  const controller = new AbortController();
  input.signal?.addEventListener("abort", onAbort, { once: true });
  if (input.signal?.aborted) onAbort();
  const timer = setTimeout(() => controller.abort(), startupDeadlineMs);
  const exited = () => controller.abort();
  child.once("exit", exited);
  child.once("error", exited);
  try {
    // Watch before reading so an atomic runtime-file rename cannot be missed.
    const changes = NodeFSP.watch(userdata, { signal: controller.signal })[Symbol.asyncIterator]();
    let changed = changes.next();
    // Child exit can abort the pending NodeFSP.watch while startup is awaiting I/O.
    // Observe rejection immediately; awaiting changed below still propagates it.
    void changed.catch(() => {});
    try {
      while (true) {
        controller.signal.throwIfAborted();
        let state: { pid?: number; origin?: string; port?: number } | undefined;
        try {
          state = JSON.parse(
            await NodeFSP.readFile(NodePath.join(userdata, "server-runtime.json"), "utf8"),
          );
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
        if (
          state &&
          state.pid === child.pid &&
          typeof state.port === "number" &&
          state.origin === `http://127.0.0.1:${state.port}`
        ) {
          input.observe?.({
            event: "client_t3_workbench",
            stage: "runtime-file",
            status: "completed",
            durationMs: performance.now() - spawnedAt,
          });
          await call("t3_project_list", {}, { signal: controller.signal });
          const waitForRun = async (
            threadId: string,
            runId: string,
            options: {
              signal?: AbortSignal;
              deadlineMs?: number;
              projectId?: string;
              onActivity?: (item: T3RuntimeActivity) => void;
            } = {},
          ) => {
            const deadline =
              options.deadlineMs === undefined ? Infinity : Date.now() + options.deadlineMs;
            const itemsById = new Map<string, T3ActivityItem>();
            let retainedBytes = 0;
            let assistantText = "";
            let afterPosition = -1;
            let actualProjectId = options.projectId;
            const readPage = async (args: Record<string, unknown>) => {
              const page = (await call(
                "t3_thread_read",
                { threadId, view: "activity", maxCharsPerItem: 8_000, ...args },
                options,
              )) as T3ActivityPage;
              if (
                !page.thread?.projectId ||
                (actualProjectId && actualProjectId !== page.thread.projectId)
              ) {
                throw new T3RuntimeError("T3_CALL_FAILED", "T3 thread belongs to another project.");
              }
              actualProjectId = page.thread.projectId;
              if (!Array.isArray(page.items))
                throw new T3RuntimeError("T3_CALL_FAILED", "T3 activity page has no items.");
              return page;
            };
            const retain = async (initial: T3ActivityItem) => {
              if (initial.runId !== runId || initial.type === "user_message") return;
              let snapshot = initial;
              let text = "";
              for (let attempt = 0; ; attempt++) {
                let item = snapshot;
                let offset = 0;
                text = item.text ?? "";
                let changed = false;
                while (item.textTruncated) {
                  const next = item.nextTextOffset;
                  if (typeof next !== "number" || next <= offset)
                    throw new T3RuntimeError("T3_CALL_FAILED", "T3 text cursor did not advance.");
                  const page = await readPage({ itemId: item.itemId, textOffset: next, limit: 1 });
                  const chunk = page.items[0];
                  if (
                    !chunk ||
                    chunk.itemId !== snapshot.itemId ||
                    chunk.runId !== runId ||
                    chunk.position !== snapshot.position
                  ) {
                    throw new T3RuntimeError(
                      "T3_CALL_FAILED",
                      "T3 activity changed identity while reading its text.",
                    );
                  }
                  if (
                    chunk.updatedAt !== snapshot.updatedAt ||
                    chunk.status !== snapshot.status ||
                    chunk.runtimeRequestStatus !== snapshot.runtimeRequestStatus ||
                    JSON.stringify(chunk.responseCapability) !==
                      JSON.stringify(snapshot.responseCapability)
                  ) {
                    changed = true;
                    break;
                  }
                  text += chunk.text ?? "";
                  if (Buffer.byteLength(text) > MAX_ACTIVITY_BYTES)
                    throw new T3RuntimeError("T3_CALL_FAILED", "T3 activity text exceeds 8 MiB.");
                  item = chunk;
                  offset = next;
                }
                if (!changed) break;
                if (attempt >= 2)
                  throw new T3RuntimeError(
                    "T3_CALL_FAILED",
                    "T3 activity kept changing while reading its text.",
                  );
                const fresh = (await readPage({ itemId: snapshot.itemId, textOffset: 0, limit: 1 }))
                  .items[0];
                if (
                  !fresh ||
                  fresh.itemId !== snapshot.itemId ||
                  fresh.runId !== runId ||
                  fresh.position !== snapshot.position
                ) {
                  throw new T3RuntimeError(
                    "T3_CALL_FAILED",
                    "T3 activity changed identity while reading its text.",
                  );
                }
                snapshot = fresh;
              }
              const complete = {
                ...snapshot,
                text: snapshot.text === null ? null : text,
                textTruncated: false,
                nextTextOffset: null,
              };
              const previous = itemsById.get(complete.itemId);
              const serialized = JSON.stringify(complete);
              const nextBytes =
                retainedBytes +
                Buffer.byteLength(serialized) -
                (previous ? Buffer.byteLength(JSON.stringify(previous)) : 0);
              if (nextBytes > MAX_ACTIVITY_BYTES)
                throw new T3RuntimeError(
                  "T3_CALL_FAILED",
                  "T3 retained run activity exceeds 8 MiB.",
                );
              retainedBytes = nextBytes;
              itemsById.set(complete.itemId, complete);
              if (
                complete.type !== "assistant_message" &&
                serialized !== JSON.stringify(previous)
              ) {
                options.onActivity?.(requestDetails(complete));
              }
            };
            const readActivity = async () => {
              // Positions are insertion cursors; live items change without moving.
              for (const item of itemsById.values()) {
                if (terminalActivity.has(item.status)) continue;
                const page = await readPage({ itemId: item.itemId, limit: 1 });
                if (!page.items[0] || page.items[0].itemId !== item.itemId)
                  throw new T3RuntimeError("T3_CALL_FAILED", "T3 live activity disappeared.");
                await retain(page.items[0]);
              }
              while (true) {
                const page = await readPage({ afterPosition, limit: 100 });
                for (const item of page.items) await retain(item);
                if (page.nextPosition !== null) {
                  if (page.nextPosition <= afterPosition)
                    throw new T3RuntimeError(
                      "T3_CALL_FAILED",
                      "T3 activity cursor did not advance.",
                    );
                  afterPosition = page.nextPosition;
                }
                if (!page.hasMore) break;
                if (page.nextPosition === null)
                  throw new T3RuntimeError("T3_CALL_FAILED", "T3 activity page has no cursor.");
              }
              const text = [...itemsById.values()]
                .sort((a, b) => a.position - b.position)
                .filter((item) => item.type === "assistant_message")
                .map((item) => item.text ?? "")
                .join("");
              if (text !== assistantText) {
                assistantText = text;
                options.onActivity?.({
                  itemId: `assistant:${runId}`,
                  type: "assistant_message",
                  status: "running",
                  text,
                });
              }
            };
            const onAbort = () => {
              void call("t3_thread_interrupt", {
                threadId,
                runId,
                reason: "OntoScience run canceled",
              }).catch(() => undefined);
            };
            options.signal?.addEventListener("abort", onAbort, { once: true });
            let waited: unknown;
            try {
              do {
                options.signal?.throwIfAborted();
                waited = await call(
                  "t3_thread_wait",
                  {
                    threadId,
                    runId,
                    timeoutMs: Math.max(1, Math.min(5_000, deadline - Date.now())),
                  },
                  options,
                );
                await readActivity();
                if ((waited as { timedOut?: boolean }).timedOut !== true) break;
                if (Date.now() >= deadline)
                  throw new T3RuntimeError(
                    "T3_CALL_FAILED",
                    "T3 thread did not finish before its deadline.",
                  );
              } while (!options.signal?.aborted);
              options.signal?.throwIfAborted();
            } finally {
              options.signal?.removeEventListener("abort", onAbort);
            }
            const items = [...itemsById.values()];
            const text = assistantText;
            if (!actualProjectId)
              throw new T3RuntimeError("T3_CALL_FAILED", "T3 thread has no project identity.");
            const terminal = waited as {
              run?: { status?: string };
              status?: string;
              timedOut?: boolean;
            };
            const status = terminal.run?.status ?? terminal.status;
            if (status && ["failed", "cancelled", "interrupted", "rolled_back"].includes(status)) {
              const detail = items.find((item) => item.type === "error" && item.text)?.text;
              throw new T3RuntimeError(
                "T3_CALL_FAILED",
                typeof detail === "string" ? detail : `T3 run ended with ${status}.`,
              );
            }
            if (status !== "completed")
              throw new T3RuntimeError(
                "T3_CALL_FAILED",
                `T3 run ended with unexpected status ${status ?? "unknown"}.`,
              );
            return { threadId, runId, projectId: actualProjectId, text };
          };
          const resume: T3Runtime["resume"] = async (threadId, runId, options = {}) => {
            const read = (await call(
              "t3_thread_read",
              { threadId, view: "activity", limit: 100, runLimit: 5 },
              options,
            )) as { thread?: { projectId?: string } };
            if (
              !read.thread?.projectId ||
              (options.projectId && read.thread.projectId !== options.projectId)
            ) {
              throw new T3RuntimeError(
                "T3_CALL_FAILED",
                "T3 recovery thread belongs to another project.",
              );
            }
            return waitForRun(threadId, runId, { ...options, projectId: read.thread.projectId });
          };
          const interrupt: T3Runtime["interrupt"] = async (threadId, runId) => {
            await call("t3_thread_interrupt", {
              threadId,
              runId,
              reason: "OntoScience run canceled",
            });
          };
          const run: T3Runtime["run"] = async (prompt, options = {}) => {
            const {
              model,
              modelOptions = [],
              providerInstanceId,
              thread,
              workspaceRoot,
              signal,
              deadlineMs,
              onStarted,
              onActivity,
            } = options;
            if (!model || !providerInstanceId)
              throw new T3RuntimeError(
                "T3_CALL_FAILED",
                "T3 Default requires an explicit provider and model.",
              );
            signal?.throwIfAborted();
            if (
              thread &&
              options.attachments?.length &&
              options.sendMode !== undefined &&
              options.sendMode !== "queue"
            )
              throw new T3RuntimeError(
                "T3_CALL_FAILED",
                "Attachment messages require queue delivery.",
              );
            if (
              options.sendMode !== undefined &&
              !["auto", "queue", "steer", "restart"].includes(options.sendMode)
            )
              throw new T3RuntimeError("T3_CALL_FAILED", "Invalid T3 send mode.");
            const threadWorkspace = workspaceRoot ?? input.workspaceRoot;
            if (!NodePath.isAbsolute(threadWorkspace))
              throw new T3RuntimeError("T3_CALL_FAILED", "T3 project path must be absolute.");
            const projectId = thread
              ? thread.projectId
              : await registerProject(threadWorkspace, options);
            if (thread) {
              const read = (await call(
                "t3_thread_read",
                {
                  threadId: thread.threadId,
                  view: "messages",
                  limit: 1,
                  runLimit: 1,
                  maxCharsPerItem: 1,
                },
                options,
              )) as { thread?: { projectId?: string } };
              if (!thread.projectId || read.thread?.projectId !== thread.projectId) {
                throw new T3RuntimeError(
                  "T3_CALL_FAILED",
                  "T3 conversation thread belongs to another project.",
                );
              }
              await call(
                "t3_thread_configure",
                {
                  threadId: thread.threadId,
                  modelSelection: { instanceId: providerInstanceId, model, options: modelOptions },
                },
                options,
              );
            }
            const args = [
              "thread",
              thread ? "send" : "start",
              "--base-dir",
              input.baseDir,
              thread?.threadId ?? projectId,
              prompt,
              ...(thread ? ["--mode", options.sendMode ?? "queue"] : []),
              ...(!thread
                ? [
                    "--provider",
                    providerInstanceId,
                    "--model",
                    model,
                    ...modelOptions.flatMap((option) => [
                      "--option",
                      `${option.id}=${option.value}`,
                    ]),
                  ]
                : []),
              "--json",
              ...(options.attachments ?? []).flatMap((file) => [
                "--attach",
                file.absolutePath,
                "--attachment-name",
                file.name,
              ]),
            ];
            const command = NodeChildProcess.spawn(
              process.execPath,
              [input.bundle.executable, ...args],
              {
                cwd: threadWorkspace,
                env,
                stdio: ["ignore", "pipe", "pipe"],
              },
            );
            activeCalls.add(command);
            const chunks: Buffer[] = [];
            let outputBytes = 0;
            let failure: unknown;
            const abort = () => {
              failure =
                signal?.reason ?? new T3RuntimeError("T3_CALL_FAILED", "T3 thread start canceled.");
              void terminate(command);
            };
            const timer = setTimeout(() => {
              failure = new T3RuntimeError("T3_CALL_FAILED", "T3 thread start deadline exceeded.");
              void terminate(command);
            }, deadlineMs ?? 30_000);
            signal?.addEventListener("abort", abort, { once: true });
            command.stdout.on("data", (chunk: Buffer) => {
              outputBytes += chunk.length;
              if (outputBytes > 64 * 1024) {
                failure = new T3RuntimeError(
                  "T3_CALL_FAILED",
                  "T3 thread start response exceeds its byte limit.",
                );
                void terminate(command);
              } else chunks.push(chunk);
            });
            const diagnostics = nativeDiagnostics(command.stderr);
            const launchedPromise = new Promise<{
              threadId: string;
              projectId: string;
              runId: string;
              delivery?: T3ThreadDelivery;
            }>((resolve, reject) => {
              let settled = false;
              const settle = (identity: {
                threadId: string;
                projectId: string;
                runId: string;
                delivery?: T3ThreadDelivery;
              }) => {
                if (settled || failure) return;
                settled = true;
                clearTimeout(timer);
                if (identity.runId) onStarted?.(identity);
                resolve(identity);
                void terminate(command);
              };
              command.once("error", () => {
                failure = new T3RuntimeError("T3_CALL_FAILED", "Could not start T3 thread.");
              });
              command.stdout.on("data", () => {
                try {
                  const value = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
                    threadId?: string;
                    projectId?: string;
                    runId?: string | null;
                    delivery?: T3ThreadDelivery;
                  };
                  if (thread) {
                    if (value.threadId !== thread.threadId || !value.runId)
                      throw new T3RuntimeError(
                        "T3_CALL_FAILED",
                        "T3 send returned an invalid run identity.",
                      );
                    value.projectId = thread.projectId;
                  }
                  if (
                    typeof value.threadId === "string" &&
                    value.threadId &&
                    typeof value.projectId === "string" &&
                    value.projectId &&
                    (value.runId === null || typeof value.runId === "string") &&
                    (value.delivery === undefined ||
                      ["started", "queued", "steered", "restarted"].includes(value.delivery))
                  ) {
                    settle({
                      threadId: value.threadId,
                      projectId: value.projectId,
                      runId: value.runId ?? "",
                      ...(value.delivery ? { delivery: value.delivery } : {}),
                    });
                  }
                } catch {
                  /* The launch JSON may arrive in multiple chunks. */
                }
              });
              command.once("close", (code) => {
                signal?.removeEventListener("abort", abort);
                activeCalls.delete(command);
                if (failure) {
                  reject(failure);
                  return;
                }
                if (settled) return;
                if (code !== 0) {
                  reject(
                    new T3RuntimeError(
                      "T3_CALL_FAILED",
                      `T3 thread ${thread ? "send" : "start"} failed (${code ?? "terminated"}): ${diagnostics() || "No native diagnostic."}`,
                    ),
                  );
                  return;
                }
                try {
                  const value = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
                    threadId?: string;
                    projectId?: string;
                    runId?: string | null;
                    delivery?: T3ThreadDelivery;
                  };
                  if (thread) {
                    if (value.threadId !== thread.threadId || !value.runId)
                      throw new T3RuntimeError(
                        "T3_CALL_FAILED",
                        "T3 send returned an invalid run identity.",
                      );
                    value.projectId = thread.projectId;
                  }
                  if (
                    typeof value.threadId !== "string" ||
                    !value.threadId ||
                    typeof value.projectId !== "string" ||
                    !value.projectId ||
                    (value.runId !== null && typeof value.runId !== "string") ||
                    (value.delivery !== undefined &&
                      !["started", "queued", "steered", "restarted"].includes(value.delivery))
                  ) {
                    throw new Error("missing thread identity");
                  }
                  const identity = {
                    threadId: value.threadId,
                    projectId: value.projectId,
                    runId: value.runId ?? "",
                    ...(value.delivery ? { delivery: value.delivery } : {}),
                  };
                  settle(identity);
                } catch {
                  reject(
                    new T3RuntimeError("T3_CALL_FAILED", "T3 returned an invalid thread result."),
                  );
                }
              });
            });
            const launched = await launchedPromise;
            let runId = launched.runId;
            if (!runId) {
              const read = await call(
                "t3_thread_read",
                { threadId: launched.threadId, view: "activity", limit: 100, runLimit: 5 },
                {
                  ...(signal ? { signal } : {}),
                  ...(deadlineMs !== undefined ? { deadlineMs } : {}),
                },
              );
              const runs =
                (read as { recentRuns?: Array<{ runId?: string; status?: string }> }).recentRuns ??
                [];
              const latest =
                runs.find(
                  (candidate) =>
                    typeof candidate.runId === "string" &&
                    ["queued", "running"].includes(String(candidate.status)),
                ) ?? runs.find((candidate) => typeof candidate.runId === "string");
              if (!latest?.runId)
                throw new T3RuntimeError("T3_CALL_FAILED", "T3 launch returned no run identity.");
              runId = latest.runId;
              onStarted?.({ ...launched, runId });
            }
            return waitForRun(launched.threadId, runId, {
              ...(signal ? { signal } : {}),
              ...(deadlineMs !== undefined ? { deadlineMs } : {}),
              projectId: launched.projectId,
              ...(onActivity ? { onActivity } : {}),
            });
          };
          origin = state.origin;
          return {
            origin,
            browserEvent,
            subscribeBrowserCommands,
            providers,
            clientSession,
            registerProject,
            registerProjects,
            deleteProject,
            call,
            rpc,
            run,
            resume,
            interrupt,
            stop,
            openMedia,
            deviceStreamAsset: () =>
              NodePath.join(input.bundle.root, "browser-client/deviceStream.js"),
          };
        }
        await changed;
        changed = changes.next();
        void changed.catch(() => {});
      }
    } finally {
      controller.abort();
      await changed.catch(() => {});
      await changes.return?.();
    }
  } catch (error) {
    const reason = input.signal?.aborted
      ? "T3 startup was cancelled."
      : processError
        ? `T3 process could not start: ${processError.message}`
        : child.exitCode !== null || child.signalCode !== null
          ? `T3 process exited before readiness (${child.exitCode ?? child.signalCode}).`
          : controller.signal.aborted
            ? "T3 runtime did not become ready before its startup deadline."
            : `T3 readiness failed: ${error instanceof Error ? error.message : String(error)}`;
    await stop();
    const diagnostics = startupDiagnostics();
    throw new T3RuntimeError("T3_START_FAILED", `${reason}${diagnostics ? ` ${diagnostics}` : ""}`);
  } finally {
    clearTimeout(timer);
    child.removeListener("exit", exited);
    child.removeListener("error", exited);
    controller.abort();
  }
}
