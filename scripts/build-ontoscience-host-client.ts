// oxlint-disable effecttsgo/node-builtin-import -- The standalone artifact builder owns Node filesystem operations.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import ts from "typescript-legacy";
import { Rolldown } from "vite-plus/pack";

const root = NodePath.resolve(import.meta.dirname, "..");
const source = NodePath.join(root, "packages/shared/src/host");
const out = NodePath.join(root, "packages/conversation-ui/dist-host");
await NodeFSP.rm(out, { recursive: true, force: true });
await NodeFSP.mkdir(out, { recursive: true });
const bundle = await Rolldown.rolldown({
  input: NodePath.join(source, "index.ts"),
  platform: "node",
  external: (id) => id.startsWith("node:"),
});
try {
  await bundle.write({ file: NodePath.join(out, "index.js"), format: "es", codeSplitting: false });
} finally {
  await bundle.close();
}
const files = (await NodeFSP.readdir(source)).filter(
  (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
);
const program = ts.createProgram(
  files.map((file) => NodePath.join(source, file)),
  {
    declaration: true,
    emitDeclarationOnly: true,
    outDir: out,
    rootDir: source,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    rewriteRelativeImportExtensions: true,
    skipLibCheck: true,
    strict: true,
    types: ["node"],
  },
);
const result = program.emit();
const diagnostics = [...ts.getPreEmitDiagnostics(program), ...result.diagnostics];
if (diagnostics.length) {
  throw new Error(
    ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCanonicalFileName: (file) => file,
      getCurrentDirectory: () => root,
      getNewLine: () => "\n",
    }),
  );
}
