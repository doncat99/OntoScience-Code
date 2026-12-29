import type { Plugin } from "vite-plus";

// Office previews load whole CJK faces; progressive slices duplicate those fonts and are never fetched.
const CJK_SLICE_ENTRY = /^[ \t]*"[^"\n/]+\/[^"\n]*": \(\) => new URL\([^\n]*\),?[ \t]*$/gm;

export function wholeCjkFontsOnlyPlugin(): Plugin {
  return {
    name: "t3code:whole-cjk-fonts-only",
    transform(code, id) {
      if (!/[/\\]@betteroffice[/\\]fonts-cjk[/\\]dist[/\\]index\.js$/.test(id)) return;
      const stripped = code.replace(CJK_SLICE_ENTRY, "");
      if (stripped === code) this.warn("found no CJK font slice entries to drop");
      return { code: stripped, map: null };
    },
  };
}

export function externalWorkerAssetsPlugin(): Plugin {
  return {
    name: "conversation-external-worker-assets",
    enforce: "pre",
    transform(code, id) {
      if (!/\.[cm]?js$/.test(id)) return;
      // Vite library mode ignores assetsInlineLimit; no-inline preserves the native asset graph.
      const external = code.replace(
        /new URL\((['"])([^'"\n]+\.(?:wasm|zst|json))\1,\s*import\.meta\.url\)/g,
        (_match, quote, file) => `new URL(${quote}${file}?no-inline${quote}, import.meta.url)`,
      );
      if (external !== code) return { code: external, map: null };
    },
    renderChunk: {
      order: "post",
      handler(code) {
        const normalized = code.replace(
          /new URL\(\s*new URL\(\s*(['"`])([^'"`\n$]+)\1,\s*import\.meta\.url\)\.href,\s*(['"`])\3\s*\+\s*import\.meta\.url\s*\)/g,
          (_match, _quote, file) =>
            `new URL(${JSON.stringify(file.startsWith(".") ? file : `./${file}`)}, import.meta.url)`,
        );
        if (normalized !== code) return { code: normalized, map: null };
      },
    },
  };
}
