// oxlint-disable effecttsgo/extends-native-error -- Public Promise-based embedding errors must be consumable without an Effect runtime.
export class T3RuntimeError extends Error {
  readonly code: "T3_BUNDLE_INVALID" | "T3_START_FAILED" | "T3_CALL_FAILED";
  constructor(code: "T3_BUNDLE_INVALID" | "T3_START_FAILED" | "T3_CALL_FAILED", message: string) {
    super(message);
    this.name = "T3RuntimeError";
    this.code = code;
  }
}

// The embedded entry runs with the host's Node; the standalone CLI owns its separate executable.
export type T3RuntimeBundle = { root: string; executable: string; manifestSha256: string };
