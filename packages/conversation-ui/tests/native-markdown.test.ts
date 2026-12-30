import * as NodeTest from "node:test";
import * as NodeAssert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
// Source checks use the shipped declarations; runtime acceptance still requires the built artifact.
const {
  NativeChatMarkdown,
  ConversationComposer,
}: Pick<typeof import("../src/public"), "NativeChatMarkdown" | "ConversationComposer"> =
  await import(new URL("../dist/index.js", import.meta.url).href);

NodeTest.test("workbench artifact retains native layout and responsive utilities", async () => {
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../dist-workbench/style.css", import.meta.url), "utf8");
  for (const selector of [
    ".hidden{",
    ".size-4{",
    ".justify-between{",
    ".bg-sidebar{",
    ".w-full{",
  ]) {
    NodeAssert.ok(css.includes(selector), `native workbench CSS requires ${selector}`);
  }
  NodeAssert.ok(css.includes("@media"), "native responsive layouts must be emitted");
  NodeAssert.ok(css.includes("@scope(.t3-native-workbench)"), "native CSS must stay host-scoped");
  NodeAssert.doesNotMatch(css, /@layer\b/, "host element rules must not outrank native utilities");
  NodeAssert.doesNotMatch(
    css,
    /:is\(\)/,
    "compiled selectors must not contain empty dark variants",
  );
  NodeAssert.match(css, /--find-match-foreground:/, "find highlights require theme-owned colors");
});

NodeTest.test("both native entries preserve the upstream React Compiler runtime", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  for (const output of ["dist", "dist-workbench"]) {
    const root = new URL(`../${output}/`, import.meta.url);
    const files = (await readdir(root)).filter((name) => name.endsWith(".js"));
    const modules = await Promise.all(files.map((name) => readFile(new URL(name, root), "utf8")));
    NodeAssert.ok(
      modules.some((code) => /from\s*["']react\/compiler-runtime["']/.test(code)),
      `${output} must retain compiler memoization required by native render state`,
    );
    if (output === "dist-workbench") {
      NodeAssert.ok(
        modules.some((code) => /from\s*["']\.\.\/dist\/i18n\/runtime\.js["']/.test(code)),
        "workbench must use the conversation entry's locale owner",
      );
      NodeAssert.ok(
        modules.some((code) => /from\s*["']\.\.\/dist\/i18n\/nativeI18n\.js["']/.test(code)),
        "workbench must use the artifact-owned i18n initializer",
      );
      NodeAssert.doesNotMatch(
        modules.join("\n"),
        /dist\/i18n\/initializeI18n\.js/,
        "workbench must not import the web app bootstrap",
      );
    }
  }
});

NodeTest.test("native Words renders headings, CJK, tables, fenced code and safe links", () => {
  const html = renderToStaticMarkup(
    createElement(NativeChatMarkdown, {
      text: "# 标题\n\n**你好。**文本\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n```ts\nconst x = 1;\n```\n\n[bad](javascript:alert(1))",
    }),
  );
  NodeAssert.match(html, /<h1/);
  NodeAssert.match(html, /<strong>你好。<\/strong>/);
  NodeAssert.match(html, /<table/);
  NodeAssert.match(html, /const x = 1/);
  NodeAssert.doesNotMatch(html, /href="javascript:/);
});
NodeTest.test("streaming preserves native block rendering and the host link handler", () => {
  const html = renderToStaticMarkup(
    createElement(NativeChatMarkdown, {
      text: "First\n\n[artifact](artifact.txt)",
      isStreaming: true,
      components: {
        a: ({ children, href }) => createElement("a", { href, "data-host-link": true }, children),
      },
    }),
  );
  NodeAssert.match(html, /data-streaming/);
  NodeAssert.match(html, /data-host-link/);
  NodeAssert.match(html, /artifact.txt/);
});
NodeTest.test("composer uses the native Shell, Host and Main", () => {
  const html = renderToStaticMarkup(createElement(ConversationComposer, null, "Draft"));
  NodeAssert.match(html, /data-slot="composer-shell"/);
  NodeAssert.match(html, /data-slot="composer-host"/);
  NodeAssert.match(html, /data-chat-composer-main-surface="true"/);
});

NodeTest.test("workbench device models remain external and byte-identical", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  const { createHash } = await import("node:crypto");
  const source = new URL("../../../apps/web/src/components/device/models/", import.meta.url);
  const models = (await readdir(source)).filter((name) => name.endsWith(".glb"));
  NodeAssert.equal(models.length, 5);
  const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  for (const output of ["dist-workbench"]) {
    const root = new URL(`../${output}/`, import.meta.url);
    const names = await readdir(root);
    const deviceChunk = names.find((name) => /^DeviceStreamView-.*\.js$/.test(name));
    NodeAssert.ok(deviceChunk, `${output} requires device streaming`);
    const code = await readFile(new URL(deviceChunk, root), "utf8");
    NodeAssert.ok(Buffer.byteLength(code) < 1_000_000, `${output} must not embed models`);
    NodeAssert.doesNotMatch(code, /data:[^,]+;base64,[A-Za-z0-9+/=]{8192}/);
    for (const name of models) {
      NodeAssert.ok(code.includes(`new URL("${name}", import.meta.url)`));
      NodeAssert.equal(
        digest(await readFile(new URL(name, root))),
        digest(await readFile(new URL(name, source))),
        `${output}/${name} must preserve the original model`,
      );
    }
  }
});

// The same immutable artifact is consumed by Next SSR and the browser.
NodeTest.test("artifact keeps React external and worker URLs statically resolvable", async () => {
  const { readdir, readFile, access } = await import("node:fs/promises");
  const root = new URL("../dist/", import.meta.url);
  const files = (await readdir(root)).filter((name) => name.endsWith(".js"));
  let workers = 0;
  for (const name of files) {
    const code = await readFile(new URL(name, root), "utf8");
    NodeAssert.doesNotMatch(code, /require\(["']react(?:-dom)?(?:\/[^"']+)?["']\)/);
    NodeAssert.doesNotMatch(code, /Symbol\.for\(["']react\.transitional\.element["']\)/);
    NodeAssert.doesNotMatch(code, /new URL\(\s*\/\* @vite-ignore \*\/\s*new URL/);
    NodeAssert.ok(
      !/new Worker\(new URL\("[^"\n]*(?:document|spreadsheet|presentation)\.worker[^"\n]*", import\.meta\.url\)\.href,/.test(
        code,
      ),
      `${name}: Office worker resources must be traced by the consumer`,
    );
    for (const match of code.matchAll(
      /new Worker\(new URL\("(\.\/assets\/[^"\n]+)", import\.meta\.url\),/g,
    )) {
      workers++;
      NodeAssert.ok(match[1]);
      await access(new URL(match[1], root));
    }
  }
  NodeAssert.ok(workers >= 2, "native worker assets must be emitted and referenced");
});

NodeTest.test(
  "both entries preserve native worker constructors for downstream asset tracing",
  async () => {
    const { readdir, readFile } = await import("node:fs/promises");
    for (const output of ["dist", "dist-workbench"]) {
      const root = new URL(`../${output}/`, import.meta.url);
      for (const name of (await readdir(root)).filter((entry) => entry.endsWith(".js"))) {
        const code = await readFile(new URL(name, root), "utf8");
        NodeAssert.ok(
          !/new Worker\(new URL\("[^"\n]*(?:document|spreadsheet|presentation)\.worker[^"\n]*", import\.meta\.url\)\.href,/.test(
            code,
          ),
          `${output}/${name}: Office worker resources must be traced by the consumer`,
        );
      }
    }
  },
);

NodeTest.test("native worker JavaScript is bundled without sibling module imports", async () => {
  const { readdir, readFile } = await import("node:fs/promises");
  for (const output of ["dist"]) {
    const root = new URL(`../${output}/assets/`, import.meta.url);
    const files = (await readdir(root)).filter((name) => /^worker-.*\.js$/.test(name));
    NodeAssert.ok(files.length > 0, "native workers must be emitted");
    for (const name of files) {
      const code = await readFile(new URL(name, root), "utf8");
      NodeAssert.doesNotMatch(
        code,
        /(?:import\s*\(\s*|from\s*)["'\x60]\.\.?\//,
        `${output}/assets/${name} must not depend on sibling modules`,
      );
    }
  }
});

NodeTest.test(
  "Office worker assets are external and shared instead of embedded per worker",
  async () => {
    const { readdir, readFile, access } = await import("node:fs/promises");
    const root = new URL("../dist/assets/", import.meta.url);
    const files = await readdir(root);
    for (const kind of ["document", "spreadsheet", "presentation"]) {
      const name = files.find((file) => file.startsWith(`${kind}.worker-`) && file.endsWith(".js"));
      NodeAssert.ok(name, `${kind} worker must be present`);
      const code = await readFile(new URL(name, root), "utf8");
      NodeAssert.ok(
        !/data:[^,]+;base64,[A-Za-z0-9+/=]{8192}/.test(code),
        `${kind} embeds binary resources`,
      );
      NodeAssert.ok(
        Buffer.byteLength(code) < 2_000_000,
        `${kind} worker must not inline engines/fonts`,
      );
      NodeAssert.doesNotMatch(code, /NotoSans[A-Za-z]+-Regular\/c\d+/);
      NodeAssert.ok(!/new URL\(\s*new URL\(/.test(code), `${kind} must expose static asset URLs`);
      const assets = [
        ...code.matchAll(/new URL\(\s*(['"`])(\.\/?[^'"`\n$]+)\1,\s*import\.meta\.url\)/g),
      ];
      NodeAssert.ok(
        assets.some((match) => match[2]?.endsWith(".wasm")),
        `${kind} requires its engine`,
      );
      NodeAssert.ok(
        assets.some((match) => match[2]?.endsWith(".zst")),
        `${kind} requires offline fonts`,
      );
      for (const match of assets) await access(new URL(match[2]!, new URL(name, root)));
    }
    NodeAssert.ok(
      files.some((name) => /\.wasm$/.test(name)),
      "engines must be emitted separately",
    );
    NodeAssert.ok(
      files.some((name) => /\.otf-.*\.zst$/.test(name)),
      "whole CJK fonts must remain offline",
    );
  },
);

NodeTest.test("workbench shared modules and workers resolve within the artifact", async () => {
  const { readdir, readFile, access } = await import("node:fs/promises");
  const root = new URL("../dist-workbench/", import.meta.url);
  const files = (await readdir(root)).filter((name) => name.endsWith(".js"));
  let shared = 0;
  for (const name of files) {
    const code = await readFile(new URL(name, root), "utf8");
    for (const match of code.matchAll(
      /new URL\(\s*["'](assets\/[^"']+)["'],\s*import\.meta\.url\s*\)/g,
    )) {
      NodeAssert.fail(`${name}: worker asset URL must use an explicit relative path: ${match[1]}`);
    }
    for (const match of code.matchAll(
      /(?:import\s*\(\s*|from\s*|new URL\s*\(\s*)["'\x60](\.\.\/dist\/assets\/[^"'\x60$]+)["'\x60]/g,
    )) {
      shared++;
      NodeAssert.ok(match[1]);
      await access(new URL(match[1], root));
    }
  }
  NodeAssert.ok(shared > 0, "workbench must reference shared conversation assets");
});
