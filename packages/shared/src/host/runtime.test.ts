// oxlint-disable t3code/no-global-process-runtime -- Promise SDK integration tests execute real Node child processes without an Effect runtime.
// oxlint-disable effecttsgo/node-builtin-import -- Tests own temporary fake native executables and isolated state.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, expect, test } from "vite-plus/test";
import { startT3Runtime, type T3RuntimeActivity } from "./index.ts";
const roots: string[] = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => NodeFSP.rm(root, { recursive: true, force: true })),
  );
});
async function fixture() {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "onto-t3-runtime-"));
  roots.push(root);
  const executable = "bin.mjs";
  const files = [
    executable,
    "client/index.html",
    "resource-monitor/monitor",
    "node_modules/package/index.js",
    "electron-browser-host/ontoscienceBrowserHost.cjs",
    "browser-client/deviceStream.js",
    "electron-snapshot-host/ontoscienceSnapShotHost.cjs",
  ];
  const entries = [];
  for (const file of files) {
    await NodeFSP.mkdir(NodePath.dirname(NodePath.join(root, file)), { recursive: true });
    const content = file;
    await NodeFSP.writeFile(NodePath.join(root, file), content);
    entries.push({
      path: file,
      size: Buffer.byteLength(content),
      sha256: NodeCrypto.createHash("sha256").update(content).digest("hex"),
    });
  }
  const manifest = JSON.stringify({
    schemaVersion: 1,
    target: `${NodeOS.platform() === "win32" ? "win" : NodeOS.platform()}-${NodeOS.arch()}`,
    executable,
    files: entries,
  });
  await NodeFSP.writeFile(NodePath.join(root, "t3-runtime.json"), manifest);
  return {
    root,
    executable,
    manifestSha256: NodeCrypto.createHash("sha256").update(manifest).digest("hex"),
  };
}
test("startup failure cleans up the owned child without accepting stale runtime state", async () => {
  const input = await fixture();
  const baseDir = NodePath.join(input.root, "state");
  await NodeFSP.mkdir(NodePath.join(baseDir, "userdata"), { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(baseDir, "userdata/server-runtime.json"),
    JSON.stringify({ pid: process.pid, port: 12345, origin: "http://127.0.0.1:12345" }),
  );
  await expect(
    startT3Runtime({
      bundle: {
        root: input.root,
        executable: NodePath.join(input.root, input.executable),
        manifestSha256: input.manifestSha256,
      },
      baseDir,
      workspaceRoot: input.root,
      startupDeadlineMs: 1_000,
    }),
  ).rejects.toMatchObject({ code: "T3_START_FAILED" });
});

test("startup reports native early exit diagnostics with credentials redacted", async () => {
  const input = await fixture();
  const executable = NodePath.join(input.root, input.executable);
  await NodeFSP.writeFile(
    executable,
    '#!/usr/bin/env node\nconsole.error("installation failed token=private-value"); process.exit(7);\n',
  );
  await NodeFSP.chmod(executable, 0o755);
  await expect(
    startT3Runtime({
      bundle: { root: input.root, executable, manifestSha256: input.manifestSha256 },
      baseDir: NodePath.join(input.root, "state"),
      workspaceRoot: input.root,
    }),
  ).rejects.toThrow("T3 process exited before readiness (7). installation failed token=[redacted]");
});

test.each(["stable", "changed-once"])(
  "reads native paginated requests consistently (%s), refreshes live positions, and retains answers through recovery",
  async (snapshotMode) => {
    const input = await fixture();
    const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "onto-t3-cli-"));
    roots.push(root);
    const stateDir = NodePath.join(root, "state");
    await NodeFSP.mkdir(NodePath.join(stateDir, "userdata"), { recursive: true });
    await NodeFSP.writeFile(NodePath.join(stateDir, "calls.json"), "[]");
    const executable = NodePath.join(input.root, input.executable);
    await NodeFSP.writeFile(
      executable,
      `#!/usr/bin/env node
import * as NodeFSP from 'node:fs/promises';
import * as NodePath from 'node:path';
const args = process.argv.slice(2);
if (args.includes('start') || args.includes('send')) { await NodeFSP.readFile(NodePath.join(args[args.indexOf('--base-dir') + 1], 'project.json')); await NodeFSP.writeFile(NodePath.join(args[args.indexOf('--base-dir') + 1], 'launch.json'), JSON.stringify(args)); console.log(JSON.stringify(args.includes('send') ? { threadId: 'thread-a', runId: 'run-a', delivery: 'queued' } : { threadId: 'thread-a', projectId: 'project-a', runId: null })); process.exit(0); }
if (args[0] === 'auth') { console.log(JSON.stringify({ token: 'isolated-session', expiresAt: new Date(Date.now() + 600000).toISOString() })); process.exit(0); }
if (args.includes('host-providers')) { console.log(JSON.stringify({ providers: [{ instanceId: 'native-account' }] })); process.exit(0); }
if (args.includes('host-call')) {
  let input = ''; for await (const chunk of process.stdin) input += chunk;
  const { tool, arguments: params } = JSON.parse(input);
  if (tool === 't3_thread_read' && !['messages', 'activity'].includes(params.view)) { console.error('Invalid parameters: view must be messages or activity'); process.exit(1); }
  const base = args[args.indexOf('--base-dir') + 1];
  const callsFile = NodePath.join(base, 'calls.json');
  const calls = JSON.parse(await NodeFSP.readFile(callsFile, 'utf8'));
  calls.push(tool);
  if (tool === 't3_thread_configure') await NodeFSP.writeFile(NodePath.join(base, 'configured.json'), JSON.stringify(params));
  await NodeFSP.writeFile(callsFile, JSON.stringify(calls));
  const done = calls.filter(call => call === 't3_thread_wait').length >= 2;
  const revisionFile = NodePath.join(base, 'revision');
  let revision = await NodeFSP.readFile(revisionFile, 'utf8').catch(() => '1');
  if (${JSON.stringify(snapshotMode)} === 'changed-once' && params.itemId === 'request-item' && params.textOffset > 0 && revision === '1') {
    revision = '2'; await NodeFSP.writeFile(revisionFile, revision);
  }
  const questions = [{ id: 'target', header: revision === '2' ? 'Target environment' : 'Target', question: 'Where?', required: false, allowCustomAnswer: false, initialAnswer: '', options: [{ label: 'Staging', description: 'Test', value: ' staging ', preview: 'deployment preview' }] }];
  const rows = [
    { itemId: 'tool-1', type: 'dynamic_tool', status: done ? 'completed' : 'running', title: 'Read file' },
    { itemId: 'request-item', type: 'user_input_request', status: done ? 'completed' : 'waiting', requestId: 'request-a',
      runtimeRequestStatus: done ? 'resolved' : 'pending', responseCapability: { type: 'message' },
      text: JSON.stringify(done ? { answers: { target: 'staging' }, questions } : questions) },
    { itemId: 'approval-item', type: 'approval_request', status: 'waiting', requestId: 'approval-a',
      runtimeRequestStatus: done ? 'expired' : 'pending',
      responseCapability: done ? { type: 'not_resumable', reason: 'Session stopped' } : { type: 'live', providerSessionId: 'session-a' },
      text: JSON.stringify({ requestKind: 'command', prompt: 'Write file?', options: [{ decision: 'accept', label: 'Allow' }, { decision: 'decline', label: 'Deny' }] }) },
    { itemId: 'user-input', type: 'user_message', status: 'completed', text: 'Long grounding context '.repeat(10000) },
    { itemId: 'message-1', type: 'assistant_message', status: done ? 'completed' : 'running', text: done ? 'T3 assistant output' : 'T3 assistant' },
    { itemId: 'message-2', type: 'assistant_message', status: 'completed', text: ' retained' },
  ].map((item, position) => ({ ...item, position, runId: 'run-a', updatedAt: revision === '2' ? '2026-12-02T00:00:01.000Z' : '2026-12-02T00:00:00.000Z', textTruncated: false, nextTextOffset: null }));
  let result = {};
  if (tool === 't3_project_list') {
    const project = await NodeFSP.readFile(NodePath.join(base, 'project.json'), 'utf8').then(JSON.parse).catch(() => null);
    result = params.cursor === 100
      ? { projects: project ? [{ id: project.projectId ?? 'project-a', workspaceRoot: project.workspaceRoot, title: project.title }] : [], nextCursor: null }
      : { projects: [{ id: 'unrelated', workspaceRoot: NodePath.join(base, 'missing-root') }, { id: 'mcp:legacy-conversation', workspaceRoot: NodePath.join(base, 'legacy-conversation'), title: 'Default Project' }], nextCursor: 100 };
  }
  if (tool === 't3_project_read') { const saved = JSON.parse(await NodeFSP.readFile(NodePath.join(base, 'project.json'), 'utf8')); result = { id: saved.projectId ?? 'project-a', workspaceRoot: saved.workspaceRoot }; }
  if (tool === 't3_project_create') { await NodeFSP.writeFile(NodePath.join(base, 'project.json'), JSON.stringify(params)); result = { id: params.projectId ?? 'project-a', workspaceRoot: params.workspaceRoot }; }
  if (tool === 't3_project_update') { if (params.archived === true) { const archived = await NodeFSP.readFile(NodePath.join(base, 'archived.json'), 'utf8').then(JSON.parse).catch(() => []); archived.push(params.projectId); await NodeFSP.writeFile(NodePath.join(base, 'archived.json'), JSON.stringify(archived)); } else { const file = NodePath.join(base, 'project.json'); const project = JSON.parse(await NodeFSP.readFile(file, 'utf8')); await NodeFSP.writeFile(file, JSON.stringify({ ...project, title: params.title })); } }
  if (tool === 't3_thread_wait') result = { timedOut: !done, status: done ? 'completed' : 'running' };
  if (tool === 't3_thread_read') {
    if (params.itemId === 'user-input') throw new Error('Run activity must not reread the submitted user context.');
    const matches = params.itemId ? rows.filter(row => row.itemId === params.itemId) : rows.filter(row => row.position > (params.afterPosition ?? -1));
    const selected = matches.slice(0, params.itemId ? 1 : 2);
    const items = selected.map(item => {
      if (!item.text) return item;
      const offset = params.textOffset ?? 0;
      const end = Math.min(item.text.length, offset + 40);
      return { ...item, text: item.text.slice(offset, end), textTruncated: end < item.text.length, nextTextOffset: end < item.text.length ? end : null };
    });
    result = { thread: { projectId: 'project-a' }, recentRuns: [{ runId: 'run-a', status: done ? 'completed' : 'running' }], items,
      nextPosition: items.at(-1)?.position ?? null, hasMore: !params.itemId && selected.length < matches.length };
  }
  console.log(JSON.stringify(result)); process.exit(0);
}
if (args[0] === '--base-dir') {
  const base = args[1]; await NodeFSP.writeFile(NodePath.join(base, 'startup.json'), JSON.stringify(args)); await NodeFSP.mkdir(NodePath.join(base, 'userdata'), { recursive: true });
  await NodeFSP.writeFile(NodePath.join(base, 'userdata/server-runtime.json'), JSON.stringify({ pid: process.pid, port: 43191, origin: 'http://127.0.0.1:43191' }));
  setInterval(() => {}, 1000);
}
`,
    );
    await NodeFSP.chmod(executable, 0o755);
    const events: T3RuntimeActivity[] = [];
    const started: Array<{
      threadId: string;
      runId: string;
      projectId: string;
      delivery?: string;
    }> = [];
    const runtime = await startT3Runtime({
      bundle: { root: input.root, executable, manifestSha256: input.manifestSha256 },
      baseDir: stateDir,
      workspaceRoot: root,
    });
    try {
      await expect(runtime.providers()).resolves.toEqual({
        providers: [{ instanceId: "native-account" }],
      });
      const startupArgs = JSON.parse(
        await NodeFSP.readFile(NodePath.join(stateDir, "startup.json"), "utf8"),
      ) as string[];
      const portArgument = startupArgs.indexOf("--port");
      expect(portArgument).toBeGreaterThanOrEqual(0);
      expect(Number(startupArgs[portArgument + 1])).toBeGreaterThan(1_024);
      expect(Number(startupArgs[portArgument + 1])).toBeLessThan(65_536);
      const sessions = await Promise.all([runtime.clientSession(), runtime.clientSession()]);
      expect(sessions[0]).toEqual({ token: "isolated-session", expiresAt: expect.any(String) });
      expect(sessions[1]).toBe(sessions[0]);
      expect(await runtime.clientSession()).toBe(sessions[0]);
      const result = await runtime.run("hello", {
        attachments: [
          { absolutePath: NodePath.join(root, "hash-one"), name: "first.png" },
          { absolutePath: NodePath.join(root, "hash-two"), name: "second.pdf" },
        ],
        model: "model-a",
        providerInstanceId: "codex-managed",
        onStarted: (identity) => started.push(identity),
        onActivity: (item) => events.push(item),
      });
      await expect(
        runtime.call("t3_thread_read", { threadId: "thread-a", view: "summary" }),
      ).rejects.toThrow("Invalid parameters: view must be messages or activity");
      expect(result).toEqual({
        threadId: "thread-a",
        runId: "run-a",
        projectId: "project-a",
        text: "T3 assistant output retained",
      });
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(stateDir, "startup.json"), "utf8")),
      ).not.toContain("--auto-bootstrap-project-from-cwd");
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(stateDir, "project.json"), "utf8")),
      ).toEqual({
        workspaceRoot: await NodeFSP.realpath(root),
        title: NodePath.basename(root),
      });
      expect(events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            itemId: "request-item",
            status: "waiting",
            requestId: "request-a",
            questions: [
              {
                id: "target",
                header: snapshotMode === "changed-once" ? "Target environment" : "Target",
                question: "Where?",
                required: false,
                allowCustomAnswer: false,
                initialAnswer: "",
                options: [
                  {
                    label: "Staging",
                    description: "Test",
                    value: " staging ",
                    preview: "deployment preview",
                  },
                ],
              },
            ],
          }),
          expect.objectContaining({
            itemId: "request-item",
            status: "completed",
            runtimeRequestStatus: "resolved",
            answers: { target: "staging" },
          }),
          expect.objectContaining({
            itemId: "approval-item",
            prompt: "Write file?",
            options: [
              { decision: "accept", label: "Allow" },
              { decision: "decline", label: "Deny" },
            ],
          }),
          expect.objectContaining({
            itemId: "approval-item",
            runtimeRequestStatus: "expired",
            responseCapability: { type: "not_resumable", reason: "Session stopped" },
          }),
        ]),
      );
      expect(
        events.filter((item) => item.type === "assistant_message").map((item) => item.text),
      ).toEqual(["T3 assistant retained", "T3 assistant output retained"]);
      const resumedEvents: typeof events = [];
      await expect(
        runtime.resume("thread-a", "run-a", {
          projectId: "project-a",
          onActivity: (item) => resumedEvents.push(item),
        }),
      ).resolves.toEqual(result);
      expect(resumedEvents).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            itemId: "request-item",
            status: "completed",
            requestId: "request-a",
            answers: { target: "staging" },
          }),
          expect.objectContaining({ itemId: "approval-item", runtimeRequestStatus: "expired" }),
        ]),
      );
      const launchArgs = JSON.parse(
        await NodeFSP.readFile(NodePath.join(stateDir, "launch.json"), "utf8"),
      );
      expect(launchArgs.slice(0, 5)).toEqual([
        "thread",
        "start",
        "--base-dir",
        stateDir,
        "project-a",
      ]);
      expect(launchArgs.slice(-8)).toEqual([
        "--attach",
        NodePath.join(root, "hash-one"),
        "--attachment-name",
        "first.png",
        "--attach",
        NodePath.join(root, "hash-two"),
        "--attachment-name",
        "second.pdf",
      ]);
      expect(resumedEvents.at(-1)?.text).toBe("T3 assistant output retained");
      await expect(
        runtime.resume("thread-a", "run-a", { projectId: "another-project" }),
      ).rejects.toThrow("another project");
      await expect(
        runtime.run("next turn", {
          thread: { threadId: "thread-a", projectId: "another-project" },
          model: "model-b",
          providerInstanceId: "claudePersonal",
        }),
      ).rejects.toThrow("another project");
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(stateDir, "launch.json"), "utf8"))[1],
      ).toBe("start");
      await expect(
        runtime.run("next turn", {
          sendMode: "queue",
          thread: { threadId: "thread-a", projectId: "project-a" },
          model: "model-b",
          providerInstanceId: "claudePersonal",
          attachments: [{ absolutePath: NodePath.join(root, "hash-three"), name: "next.pdf" }],
          onStarted: (identity) => started.push(identity),
        }),
      ).resolves.toEqual(result);
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(stateDir, "configured.json"), "utf8")),
      ).toEqual({
        threadId: "thread-a",
        modelSelection: { instanceId: "claudePersonal", model: "model-b", options: [] },
      });
      expect(started.at(-1)).toEqual({
        threadId: "thread-a",
        runId: "run-a",
        projectId: "project-a",
        delivery: "queued",
      });
      const sendArgs = JSON.parse(
        await NodeFSP.readFile(NodePath.join(stateDir, "launch.json"), "utf8"),
      );
      expect(sendArgs.slice(0, 6)).toEqual([
        "thread",
        "send",
        "--base-dir",
        stateDir,
        "thread-a",
        "next turn",
      ]);
      expect(sendArgs.slice(-4)).toEqual([
        "--attach",
        NodePath.join(root, "hash-three"),
        "--attachment-name",
        "next.pdf",
      ]);
      expect(sendArgs.slice(6, 8)).toEqual(["--mode", "queue"]);
      await expect(
        runtime.run("adjust direction", {
          thread: { threadId: "thread-a", projectId: "project-a" },
          model: "model-b",
          providerInstanceId: "claudePersonal",
          sendMode: "steer",
        }),
      ).resolves.toEqual(result);
      const steerArgs = JSON.parse(
        await NodeFSP.readFile(NodePath.join(stateDir, "launch.json"), "utf8"),
      );
      expect(steerArgs.slice(6, 8)).toEqual(["--mode", "steer"]);
      await expect(
        runtime.run("invalid delivery", {
          thread: { threadId: "thread-a", projectId: "project-a" },
          model: "model-b",
          providerInstanceId: "claudePersonal",
          sendMode: "restart",
          attachments: [{ absolutePath: NodePath.join(root, "hash-three"), name: "next.pdf" }],
        }),
      ).rejects.toThrow("require queue");
      await expect(
        runtime.run("new thread in existing workspace", {
          model: "model-a",
          providerInstanceId: "codex-managed",
        }),
      ).resolves.toEqual(result);
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(stateDir, "calls.json"), "utf8")).filter(
          (call: string) => call === "t3_project_create",
        ),
      ).toHaveLength(1);
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(stateDir, "launch.json"), "utf8"))[4],
      ).toBe("project-a");
      expect(
        await runtime.registerProject(root, {
          title: "Research workspace",
          projectId: "project-a",
        }),
      ).toBe("project-a");
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(stateDir, "project.json"), "utf8")),
      ).toEqual({
        workspaceRoot: await NodeFSP.realpath(root),
        title: "Research workspace",
      });
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(stateDir, "calls.json"), "utf8")).filter(
          (call: string) => call === "t3_project_create",
        ),
      ).toHaveLength(1);
      await runtime.registerProjects([
        { projectId: "project-a", title: "Canonical research", workspaceRoot: root },
      ]);
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(stateDir, "archived.json"), "utf8")),
      ).toContain("mcp:legacy-conversation");
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(stateDir, "project.json"), "utf8")),
      ).toMatchObject({ title: "Canonical research" });
      await expect(
        runtime.registerProjects([
          { projectId: "project-a", title: "Wrong root", workspaceRoot: stateDir },
        ]),
      ).rejects.toThrow("another workspace root");
      await expect(
        runtime.registerProjects([
          { projectId: "duplicate", title: "First", workspaceRoot: root },
          { projectId: "duplicate", title: "Second", workspaceRoot: stateDir },
        ]),
      ).rejects.toThrow("duplicate identity or workspace roots");
      await runtime.interrupt("thread-a", "run-a");
      expect(
        JSON.parse(await NodeFSP.readFile(NodePath.join(stateDir, "calls.json"), "utf8")),
      ).toContain("t3_thread_interrupt");
    } finally {
      await runtime.stop();
    }
  },
);
