import { afterEach, describe, expect, it, vi } from "vite-plus/test";

function createLocalStorageStub(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

function getTestWindow(): Window & typeof globalThis {
  const localStorage = createLocalStorageStub();
  const testWindow = {
    localStorage,
  } as Window & typeof globalThis;
  vi.stubGlobal("window", testWindow);
  vi.stubGlobal("localStorage", localStorage);
  return testWindow;
}

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("clientPersistenceStorage", () => {
  it("persists renamed favorites and provider preferences before adopting saved settings", async () => {
    const testWindow = getTestWindow();
    const key = "t3code:client-settings:v1";
    testWindow.localStorage.setItem(
      key,
      JSON.stringify({
        favorites: [{ provider: "codex", model: "sol" }],
        providerModelPreferences: { hostClaude: { hiddenModels: ["fable"], modelOrder: [] } },
      }),
    );
    const { readBrowserClientSettings } = await import("./clientPersistenceStorage");
    expect(readBrowserClientSettings()).toMatchObject({
      favorites: [{ provider: "codex-local", model: "sol" }],
      providerModelPreferences: { "claude-managed": { hiddenModels: ["fable"] } },
    });
    const saved = testWindow.localStorage.getItem(key);
    expect(JSON.parse(saved!)).toMatchObject({ favorites: [{ provider: "codex-local" }] });
    readBrowserClientSettings();
    expect(testWindow.localStorage.getItem(key)).toBe(saved);
  });

  it("does not adopt a migrated selection when durable storage refuses the write", async () => {
    const testWindow = getTestWindow();
    const key = "t3code:client-settings:v1";
    const original = JSON.stringify({ favorites: [{ provider: "codex", model: "sol" }] });
    testWindow.localStorage.setItem(key, original);
    vi.spyOn(testWindow.localStorage, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    const { readBrowserClientSettings } = await import("./clientPersistenceStorage");
    expect(() => readBrowserClientSettings()).toThrow(
      expect.objectContaining({ operation: "write" }),
    );
    expect(testWindow.localStorage.getItem(key)).toBe(original);
  });

  it.each(['{"wordWrap":"invalid"}'])(
    "does not treat invalid saved settings as absent: %s",
    async (value) => {
      const testWindow = getTestWindow();
      testWindow.localStorage.setItem("t3code:client-settings:v1", value);
      const { readBrowserClientSettings } = await import("./clientPersistenceStorage");

      expect(() => readBrowserClientSettings()).toThrow(
        expect.objectContaining({
          _tag: "LocalStorageOperationError",
          operation: "decode",
          storageKey: "t3code:client-settings:v1",
        }),
      );
      expect(testWindow.localStorage.getItem("t3code:client-settings:v1")).toBe(value);
    },
  );
});
