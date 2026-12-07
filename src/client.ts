import { IntentError, toIntentError } from "./errors.js";
import { createMockBridge, type MockBridge, type MockBridgeOptions } from "./mock.js";
import { base64ToBytes, textToBase64 } from "./base64.js";
import { BRIDGE_CALLS, BRIDGE_VERSION, type FsWriteOptions, type IntentBridge } from "./types.js";

export interface ConnectOptions {
  /**
   * What to do when the page has no `window.intent` (a plain browser):
   * - `"auto"` (default): use the mock bridge and log a warning.
   * - `"never"`: throw `not-supported`.
   * - `"always"`: use the mock bridge even inside the app host (tests).
   */
  mock?: "auto" | "never" | "always";
  /** Options for the mock bridge, when it is used. */
  mockOptions?: MockBridgeOptions;
}

/** Extra helpers on `fs` (SDK only, built on `fs.read` / `fs.write`). */
export interface FsTextHelpers {
  /** Read a whole file as UTF-8 text (bad sequences become U+FFFD). Reads in 16 MiB pages until `eof`. */
  readText(path: string): Promise<string>;
  /** Write UTF-8 text. Same options as `fs.write`. */
  writeText(path: string, text: string, opts?: FsWriteOptions): Promise<{ sizeBytes: number }>;
}

/** The typed client: the bridge with every rejection turned into an `IntentError`. */
export type IntentClient = Omit<IntentBridge, "fs"> & {
  fs: IntentBridge["fs"] & FsTextHelpers;
  /** True when the client talks to the mock bridge, not the app host. */
  readonly isMock: boolean;
  /** The mock controls, when `isMock`. */
  readonly mock: MockBridge["mock"] | null;
};

function globalBridge(): unknown {
  return (globalThis as { intent?: unknown }).intent;
}

/** True when the app host injected `window.intent`. */
export function hasBridge(): boolean {
  const b = globalBridge();
  return b !== null && typeof b === "object";
}

function wrapAsync<A extends unknown[], R>(fn: (...a: A) => Promise<R>): (...a: A) => Promise<R> {
  return async (...a: A) => {
    try {
      return await fn(...a);
    } catch (e) {
      throw toIntentError(e);
    }
  };
}

type Group = Record<string, (...a: never[]) => Promise<unknown>>;

/**
 * Wrap each method of a bridge group. Trailing `undefined` arguments are
 * dropped, so the host sees `storage.list()` and not `storage.list(undefined)`.
 * A group the host does not have (an older host) rejects with `not-supported`.
 */
function wrapGroup<T extends object>(b: IntentBridge, name: string, methods: readonly string[]): T {
  const out: Record<string, unknown> = {};
  for (const m of methods) {
    out[m] = wrapAsync(async (...a: unknown[]) => {
      const g = (b as unknown as Record<string, Group | undefined>)[name];
      const fn = g?.[m] as ((...x: unknown[]) => Promise<unknown>) | undefined;
      if (typeof fn !== "function") throw new IntentError("not-supported", `intent.${name}.${m} is not supported by this host`);
      while (a.length > 0 && a[a.length - 1] === undefined) a.pop();
      return fn.apply(g, a);
    });
  }
  return out as T;
}

/** Bridge call names by group: `{ storage: ["get", "set", …], … }`. */
const GROUPS: Record<string, string[]> = {};
for (const call of BRIDGE_CALLS) {
  const [g, m] = call.split(".") as [string, string];
  (GROUPS[g] ??= []).push(m);
}

/** Wrap a bridge object (host or mock) as an `IntentClient`. */
export function wrapBridge(bridge: IntentBridge, isMock = false): IntentClient {
  if (bridge.bridgeVersion !== BRIDGE_VERSION) {
    throw new IntentError("not-supported", `Unsupported bridge version ${String(bridge.bridgeVersion)}`);
  }
  const b = bridge;
  const g = <K extends keyof IntentBridge>(k: K): IntentBridge[K] => wrapGroup<IntentBridge[K] & object>(b, k, GROUPS[k]!);
  const fs = g("fs");
  const readText = async (path: string): Promise<string> => {
    const chunks: Uint8Array[] = [];
    let offset = 0;
    for (;;) {
      const r = await fs.read(path, offset === 0 ? undefined : { offset });
      const bytes = base64ToBytes(r.contentBase64);
      chunks.push(bytes);
      offset += r.bytesRead;
      if (r.eof || r.bytesRead === 0) break;
    }
    const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let i = 0;
    for (const c of chunks) {
      all.set(c, i);
      i += c.length;
    }
    return new TextDecoder("utf-8").decode(all);
  };
  return {
    bridgeVersion: BRIDGE_VERSION,
    isMock,
    mock: isMock ? ((bridge as MockBridge).mock ?? null) : null,
    app: g("app"),
    storage: g("storage"),
    notifications: g("notifications"),
    models: g("models"),
    workspaces: g("workspaces"),
    window: g("window"),
    shortcuts: g("shortcuts"),
    network: g("network"),
    exec: g("exec"),
    fs: {
      ...fs,
      readText: wrapAsync(readText),
      writeText: wrapAsync((path: string, text: string, opts?: FsWriteOptions) =>
        opts === undefined ? fs.write(path, textToBase64(text)) : fs.write(path, textToBase64(text), opts),
      ),
    },
    clipboard: g("clipboard"),
    secrets: g("secrets"),
    os: g("os"),
    tray: g("tray"),
    on(type, listener) {
      try {
        return b.on(type, listener);
      } catch (e) {
        throw toIntentError(e);
      }
    },
  };
}

let cached: IntentClient | null = null;

/**
 * Get the `window.intent` client. Inside the Intent app host this wraps the
 * injected bridge; in a plain browser it falls back to the mock bridge
 * (unless `mock: "never"`). The first call decides; later calls return the
 * same client.
 */
export function connect(opts: ConnectOptions = {}): IntentClient {
  if (cached !== null) return cached;
  const mode = opts.mock ?? "auto";
  if (mode !== "always" && hasBridge()) {
    cached = wrapBridge(globalBridge() as IntentBridge, false);
  } else if (mode === "never") {
    throw new IntentError("not-supported", "window.intent is missing: open this app in Intent");
  } else {
    if (mode === "auto") {
      console.warn("[intent] window.intent is missing; using the mock bridge (plain browser).");
    }
    cached = wrapBridge(createMockBridge(opts.mockOptions), true);
  }
  return cached;
}

/** Forget the cached client (tests). */
export function resetConnection(): void {
  cached = null;
}
