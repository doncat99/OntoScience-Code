// oxlint-disable effecttsgo/node-builtin-import -- Rolldown's load hook reads standalone artifact resources.
import * as NodeFSP from "node:fs/promises";

export const rawTextImportPlugin = () => ({
  name: "ontoscience-raw-text-imports",
  async load(id: string) {
    if (!id.endsWith("?raw")) return null;
    const source = await NodeFSP.readFile(id.slice(0, -"?raw".length), "utf8");
    return `export default ${JSON.stringify(source)};`;
  },
});
