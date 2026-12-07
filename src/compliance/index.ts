/**
 * Bridge compliance suite: checks that a `window.intent` implementation (the
 * desktop app host, or the mock bridge) follows protocol §5.60. It has no
 * test-runner dependency: run it in an app window, in a browser or in Node and
 * read the results.
 */
import { toIntentError } from "../errors.js";
import { BUNDLE_HASH_RE } from "../hash.js";
import { compareUtf8 } from "../paths.js";
import { base64ToText, textToBase64 } from "../base64.js";
import {
  BRIDGE_VERSION,
  FEATURES,
  HTTP_METHODS,
  LEVEL3_FEATURES,
  LIMITS,
  type ExecutionPolicy,
  type Feature,
  type GrantedScopes,
  type IntentBridge,
  type Level,
} from "../types.js";

export interface ComplianceOptions {
  /**
   * The approved level and features of the session under test. M3: also the
   * granted scopes and execution policy, when known (checked against
   * `app.info()`; the M3 checks read them from `app.info()` otherwise).
   */
  expect: { level: Level; features: Feature[]; grantedScopes?: GrantedScopes | null; executionPolicy?: ExecutionPolicy | null };
  /** Storage key prefix for the suite's keys. They are deleted at the end. Default `__compliance/`. */
  keyPrefix?: string;
  /** Make one real `models.complete` call (costs a model call on a real host). Default false. */
  liveModelCall?: boolean;
  /** Show one real notification. Default false. */
  showNotification?: boolean;
  /**
   * Run checks that hit limits: the notification rate limit, the model
   * in-flight limit (needs `liveModelCall`) and the storage quota (writes
   * about 10 MiB). Default false.
   */
  destructive?: boolean;
  /** Only run checks whose name contains this string. */
  filter?: string;
  /**
   * M3: an absolute directory inside a granted read and write root. When
   * set, the suite creates `<dir>/__intent-compliance-<n>/`, does a
   * write/read/list/delete round trip in it and deletes it. Default: off.
   */
  fsScratchDir?: string;
  /** M3: write to the clipboard (and read it back with clipboardRead). Default false. */
  clipboard?: boolean;
  /** M3: show a real tray item for a moment. Default false. */
  showTray?: boolean;
}

export interface ComplianceResult {
  name: string;
  status: "pass" | "fail" | "skip";
  detail?: string;
}

class CheckFailed extends Error {}
class Skip extends Error {}

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new CheckFailed(msg);
}

function eq(actual: unknown, expected: unknown, msg: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new CheckFailed(`${msg}: expected ${e}, got ${a}`);
}

async function rejects(p: () => Promise<unknown> | unknown, code: string, msg: string): Promise<Record<string, unknown> | undefined> {
  try {
    await p();
  } catch (e) {
    const err = toIntentError(e);
    if (err.code !== code) throw new CheckFailed(`${msg}: expected code ${code}, got ${err.code} (${err.message})`);
    return err.data;
  }
  throw new CheckFailed(`${msg}: expected rejection with ${code}, but it resolved`);
}

function syncThrows(fn: () => unknown, code: string, msg: string): void {
  let threw = false;
  let result: unknown;
  try {
    result = fn();
  } catch (e) {
    threw = true;
    const err = toIntentError(e);
    if (err.code !== code) throw new CheckFailed(`${msg}: expected code ${code}, got ${err.code} (${err.message})`);
  }
  if (!threw) {
    if (result instanceof Promise) result.catch(() => {});
    throw new CheckFailed(`${msg}: expected a synchronous throw with ${code}`);
  }
}

type Check = { name: string; run: () => Promise<void> };

export async function runCompliance(bridge: IntentBridge, opts: ComplianceOptions): Promise<ComplianceResult[]> {
  const pfx = opts.keyPrefix ?? "__compliance/";
  const { level } = opts.expect;
  const has = (f: Feature) => level >= 2 && opts.expect.features.includes(f);
  const checks: Check[] = [];
  const check = (name: string, run: () => Promise<void>) => checks.push({ name, run });

  check("bridgeVersion is 1", async () => {
    eq(bridge.bridgeVersion, BRIDGE_VERSION, "bridgeVersion");
  });

  check("app.info has the AppInfo shape", async () => {
    const info = await bridge.app.info();
    eq(
      Object.keys(info).sort(),
      ["appId", "bridgeVersion", "bundleHash", "executionPolicy", "features", "grantedScopes", "level", "name", "platform", "version"],
      "keys",
    );
    assert(typeof info.appId === "string" && info.appId.length >= 3, "appId");
    assert(typeof info.name === "string" && info.name.length > 0, "name");
    assert(typeof info.version === "string", "version");
    assert(BUNDLE_HASH_RE.test(info.bundleHash), `bundleHash ${info.bundleHash}`);
    eq(info.level, level, "level");
    eq([...info.features].sort(), [...opts.expect.features].sort(), "features");
    assert(info.features.every((f) => (FEATURES as readonly string[]).includes(f)), "unknown feature");
    assert(["mac", "windows", "linux", "intent-os"].includes(info.platform), `platform ${info.platform}`);
    eq(info.bridgeVersion, 1, "bridgeVersion");
    assert(info.grantedScopes === null || (typeof info.grantedScopes === "object" && !Array.isArray(info.grantedScopes)), "grantedScopes");
    if (!has("exec")) eq(info.executionPolicy, null, "executionPolicy without exec");
    else {
      assert(info.executionPolicy !== null, "executionPolicy with exec");
      assert(["auto", "prompt-each-time"].includes(info.executionPolicy.exec), `executionPolicy ${JSON.stringify(info.executionPolicy)}`);
    }
    if (opts.expect.grantedScopes !== undefined) eq(canon(info.grantedScopes), canon(opts.expect.grantedScopes), "grantedScopes");
    if (opts.expect.executionPolicy !== undefined) eq(info.executionPolicy, opts.expect.executionPolicy, "executionPolicy");
  });

  check("storage round-trips JSON values", async () => {
    const values: unknown[] = [{ a: [1, "two", { three: true }] }, [1, 2], "text ✓", 42.5, true, null, 0, ""];
    for (const [i, v] of values.entries()) {
      await bridge.storage.set(`${pfx}v${i}`, v);
      eq(await bridge.storage.get(`${pfx}v${i}`), v, `value ${i}`);
    }
  });

  check("storage.set resolves undefined", async () => {
    eq(await bridge.storage.set(`${pfx}u`, 1), undefined, "result");
  });

  check("storage.get of a missing key resolves undefined", async () => {
    const v = await bridge.storage.get(`${pfx}missing`);
    assert(v === undefined, `expected undefined, got ${JSON.stringify(v)}`);
  });

  check("storage.delete resolves deleted", async () => {
    await bridge.storage.set(`${pfx}d`, 1);
    eq(await bridge.storage.delete(`${pfx}d`), true, "first delete");
    eq(await bridge.storage.delete(`${pfx}d`), false, "second delete");
    assert((await bridge.storage.get(`${pfx}d`)) === undefined, "deleted key still found");
  });

  check("storage.list filters by prefix, sorts by UTF-8 bytes and pages", async () => {
    const base = `${pfx}list/`;
    const names = ["b", "a", "é", "\u{1F600}", "ｚ", "a/b", "a-b", "B"];
    for (const n of names) await bridge.storage.set(base + n, n);
    await bridge.storage.set(`${pfx}listx`, "outside");
    const expected = names.map((n) => base + n).sort(compareUtf8);
    const all = await bridge.storage.list({ prefix: base, limit: 1000 });
    eq(all.keys, expected, "single page");
    eq(all.nextCursor, null, "nextCursor of the last page");
    const paged: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page: { keys: string[]; nextCursor: string | null } = await bridge.storage.list(
        cursor === null ? { prefix: base, limit: 3 } : { prefix: base, limit: 3, cursor },
      );
      assert(page.keys.length <= 3, "page longer than limit");
      paged.push(...page.keys);
      cursor = page.nextCursor;
      assert(++pages <= 10, "too many pages");
    } while (cursor !== null);
    eq(paged, expected, "paged keys");
  });

  check("storage.list rejects bad options with invalid-params", async () => {
    await rejects(() => bridge.storage.list({ limit: 0 }), "invalid-params", "limit 0");
    await rejects(() => bridge.storage.list({ limit: 1001 }), "invalid-params", "limit 1001");
    await rejects(() => bridge.storage.list({ cursor: "\u0000not a cursor" }), "invalid-params", "bad cursor");
  });

  check("storage keys follow the key rule", async () => {
    await rejects(() => bridge.storage.set("", 1), "invalid-key", "empty key");
    await rejects(() => bridge.storage.set(`${pfx}a\u0000b`, 1), "invalid-key", "NUL in key");
    await rejects(() => bridge.storage.set(`${pfx}a\u007fb`, 1), "invalid-key", "DEL in key");
    await rejects(() => bridge.storage.set(`${pfx}a\u0085b`, 1), "invalid-key", "C1 control in key");
    await rejects(() => bridge.storage.get(`${pfx}a\nb`), "invalid-key", "newline in get");
    const k256 = pfx + "é".repeat((256 - pfx.length) / 2) + (pfx.length % 2 === 1 ? "x" : "");
    assert(new TextEncoder().encode(k256).length === 256, "test key length");
    await bridge.storage.set(k256, 1);
    await bridge.storage.delete(k256);
    await rejects(() => bridge.storage.set(k256 + "x", 1), "invalid-key", "257-byte key");
  });

  check("storage values are at most 256 KiB as compact JSON", async () => {
    const max = "x".repeat(LIMITS.storage.maxValueBytes - 2);
    await bridge.storage.set(`${pfx}big`, max);
    await bridge.storage.delete(`${pfx}big`);
    await rejects(() => bridge.storage.set(`${pfx}big`, max + "x"), "value-too-large", "256 KiB + 1");
  });

  const daemonGated: [string, Feature, () => Promise<unknown>][] = [
    ["notifications.show (empty title)", "notifications", () => bridge.notifications.show({ title: "" })],
    ["models.list", "models", () => bridge.models.list()],
    ["workspaces.list", "workspaceRead", () => bridge.workspaces.list()],
    ["workspaces.get", "workspaceRead", () => bridge.workspaces.get("any-workspace-id")],
  ];
  for (const [name, feature, call] of daemonGated) {
    check(`${name} is refused without ${feature}`, async () => {
      if (has(feature)) throw new Skip(`${feature} is approved`);
      await rejects(call, "forbidden", name);
    });
  }

  const hostGated: [string, Feature, () => Promise<unknown>][] = [
    ["window.setAlwaysOnTop", "alwaysOnTop", () => bridge.window.setAlwaysOnTop(false)],
    ["shortcuts.register", "globalShortcuts", () => bridge.shortcuts.register("CommandOrControl+Alt+Shift+F12")],
    ["shortcuts.unregisterAll", "globalShortcuts", () => bridge.shortcuts.unregisterAll()],
  ];
  for (const [name, feature, call] of hostGated) {
    check(`${name} ${"is refused without"} ${feature}`, async () => {
      if (has(feature)) throw new Skip(`${feature} is approved`);
      await rejects(call, "forbidden", name);
    });
  }

  check("models.complete is refused without models", async () => {
    if (has("models")) throw new Skip("models is approved");
    await rejects(() => bridge.models.complete({ prompt: "hi" }), "forbidden", "complete");
  });

  check("notifications.show validates its input", async () => {
    if (!has("notifications")) throw new Skip("notifications not approved");
    await rejects(() => bridge.notifications.show({ title: "   " }), "invalid-params", "blank title");
    await rejects(() => bridge.notifications.show({ title: "x".repeat(129) }), "invalid-params", "129-char title");
    await rejects(() => bridge.notifications.show({ title: "t", body: "x".repeat(1025) }), "invalid-params", "long body");
    await rejects(() => bridge.notifications.show({ title: "t", tag: "" }), "invalid-params", "empty tag");
    await rejects(() => bridge.notifications.show({ title: "t", tag: "x".repeat(65) }), "invalid-params", "long tag");
  });

  check("notifications.show resolves a notificationId", async () => {
    if (!has("notifications")) throw new Skip("notifications not approved");
    if (!opts.showNotification) throw new Skip("showNotification is off");
    const r = await bridge.notifications.show({ title: "Compliance check", body: "Intent apps bridge test", tag: "compliance" });
    eq(Object.keys(r), ["notificationId"], "keys");
    assert(typeof r.notificationId === "string" && r.notificationId.length > 0, "notificationId");
  });

  check("models.list has the AppModelProvider shape", async () => {
    if (!has("models")) throw new Skip("models not approved");
    const r = await bridge.models.list();
    eq(Object.keys(r).sort(), ["defaultProvider", "providers"], "keys");
    assert(r.defaultProvider === null || typeof r.defaultProvider === "string", "defaultProvider");
    assert(Array.isArray(r.providers), "providers");
    for (const p of r.providers) {
      // `webTools` is optional: older hosts omit it.
      eq(
        Object.keys(p).filter((k) => k !== "webTools").sort(),
        ["available", "defaultModel", "displayName", "models", "providerId", "reason"],
        "provider keys",
      );
      assert(p.webTools === undefined || typeof p.webTools === "boolean", "webTools");
      assert(typeof p.providerId === "string" && typeof p.displayName === "string", "provider ids");
      assert(typeof p.available === "boolean", "available");
      assert(p.reason === null || typeof p.reason === "string", "reason");
      assert(p.defaultModel === null || typeof p.defaultModel === "string", "defaultModel");
      for (const m of p.models) eq(Object.keys(m).sort(), ["displayName", "id"], "model keys");
    }
    if (r.defaultProvider !== null) {
      assert(r.providers.some((p) => p.providerId === r.defaultProvider), "defaultProvider is listed");
    }
  });

  check("models.complete validates its input", async () => {
    if (!has("models")) throw new Skip("models not approved");
    await rejects(() => bridge.models.complete({ prompt: "" }), "invalid-params", "empty prompt");
    await rejects(() => bridge.models.complete({ prompt: "hi", timeoutMs: 999 }), "invalid-params", "timeoutMs 999");
    await rejects(() => bridge.models.complete({ prompt: "hi", timeoutMs: 300_001 }), "invalid-params", "timeoutMs 300001");
    await rejects(
      () => bridge.models.complete({ prompt: "hi", provider: "no-such-provider-compliance" }),
      "provider-unknown",
      "unknown provider",
    );
    const { providers } = await bridge.models.list();
    const p = providers.find((x) => x.available);
    if (p !== undefined) {
      await rejects(
        () => bridge.models.complete({ prompt: "hi", provider: p.providerId, model: "no-such-model-compliance" }),
        "model-unknown",
        "unknown model",
      );
    }
    const off = providers.find((x) => !x.available);
    if (off !== undefined) {
      await rejects(() => bridge.models.complete({ prompt: "hi", provider: off.providerId }), "unavailable", "unavailable provider");
    }
  });

  check("models.complete answers text, provider and model", async () => {
    if (!has("models")) throw new Skip("models not approved");
    if (!opts.liveModelCall) throw new Skip("liveModelCall is off");
    const { defaultProvider, providers } = await bridge.models.list();
    const p = providers.find((x) => x.providerId === defaultProvider && x.available);
    if (p === undefined) throw new Skip("no available default provider");
    const r = await bridge.models.complete({ prompt: "Answer with the single word: ok" });
    eq(Object.keys(r).sort(), ["model", "provider", "text"], "keys");
    eq(r.provider, p.providerId, "provider echo");
    assert(typeof r.text === "string" && typeof r.model === "string", "types");
  });

  check("workspaces.list returns AppWorkspace rows and validates params", async () => {
    if (!has("workspaceRead")) throw new Skip("workspaceRead not approved");
    const checkWorkspace = (w: Record<string, unknown>, label: string): void => {
      eq(
        Object.keys(w).sort(),
        [
          "archived",
          "branch",
          "createdAt",
          "hasTitle",
          "id",
          "lastActivity",
          "repositoryName",
          "status",
          "statusMessage",
          "tags",
          "title",
          "updatedAt",
          "worktreePath",
        ],
        `${label} keys`,
      );
      assert(typeof w.id === "string" && w.id.length > 0, `${label} id`);
      assert(typeof w.title === "string", `${label} title`);
      assert(typeof w.hasTitle === "boolean", `${label} hasTitle`);
      assert(w.status === "Active" || w.status === "Inactive" || w.status === "Archived" || w.status === "Retired", `${label} status`);
      assert(typeof w.archived === "boolean", `${label} archived`);
      assert(w.statusMessage === null || typeof w.statusMessage === "string", `${label} statusMessage`);
      assert(typeof w.branch === "string", `${label} branch`);
      assert(w.repositoryName === null || typeof w.repositoryName === "string", `${label} repositoryName`);
      assert(w.worktreePath === null || typeof w.worktreePath === "string", `${label} worktreePath`);
      assert(typeof w.createdAt === "string" && typeof w.updatedAt === "string", `${label} timestamps`);
      assert(w.lastActivity === null || typeof w.lastActivity === "string", `${label} lastActivity`);
      assert(Array.isArray(w.tags) && w.tags.every((t) => typeof t === "string"), `${label} tags`);
    };
    const r = await bridge.workspaces.list();
    eq(Object.keys(r).sort(), ["nextCursor", "workspaces"], "list keys");
    assert(Array.isArray(r.workspaces), "workspaces array");
    assert(r.nextCursor === null || typeof r.nextCursor === "string", "nextCursor");
    for (const w of r.workspaces) {
      checkWorkspace(w as unknown as Record<string, unknown>, `active ${w.id}`);
      assert(!w.archived && w.status !== "Archived" && w.status !== "Retired", "default list excludes archived and retired");
    }
    const all = await bridge.workspaces.list({ includeArchived: true, includeRetired: true });
    for (const w of all.workspaces) {
      checkWorkspace(w as unknown as Record<string, unknown>, `all ${w.id}`);
      if (w.status === "Retired") eq(w.worktreePath, null, "retired workspace has null worktreePath");
    }
    const page1 = await bridge.workspaces.list({ includeArchived: true, limit: 1 });
    assert(page1.workspaces.length <= 1, "limit 1");
    if (page1.nextCursor !== null) {
      await rejects(
        () => bridge.workspaces.list({ includeArchived: false, cursor: page1.nextCursor! }),
        "invalid-params",
        "cursor with changed filter",
      );
      const page2 = await bridge.workspaces.list({ includeArchived: true, limit: 1, cursor: page1.nextCursor });
      assert(page2.workspaces.length <= 1, "page2 limit 1");
      if (page2.workspaces.length === 1 && page1.workspaces.length === 1) {
        assert(page2.workspaces[0]!.id !== page1.workspaces[0]!.id, "next page advances");
      }
    }
    await rejects(() => bridge.workspaces.list({ limit: 0 }), "invalid-params", "limit 0");
    await rejects(() => bridge.workspaces.list({ limit: 201 }), "invalid-params", "limit 201");
    await rejects(() => bridge.workspaces.list({ cursor: "not-a-valid-cursor" }), "invalid-params", "bad cursor");
    await rejects(() => bridge.workspaces.list({ includeArchived: "yes" as unknown as boolean }), "invalid-params", "bad includeArchived");
  });

  check("workspaces.get resolves a workspace and refuses missing or internal ids", async () => {
    if (!has("workspaceRead")) throw new Skip("workspaceRead not approved");
    await rejects(() => bridge.workspaces.get(""), "invalid-params", "empty workspaceId");
    await rejects(() => bridge.workspaces.get("no-such-workspace-compliance"), "not-found", "missing workspaceId");
    await rejects(() => bridge.workspaces.get("__chief__"), "not-found", "chief workspace hidden");
    const { workspaces } = await bridge.workspaces.list({ includeArchived: true, includeRetired: true, limit: 1 });
    if (workspaces.length > 0) {
      const got = await bridge.workspaces.get(workspaces[0]!.id);
      eq(got, workspaces[0], "get matches list row");
    }
  });

  check("raw rejections are plain { code, message, data? } objects", async () => {
    let raw: unknown;
    try {
      await bridge.storage.set("", 1);
    } catch (e) {
      raw = e;
    }
    assert(raw !== undefined, "storage.set with an empty key resolved");
    assert(raw !== null && typeof raw === "object" && !(raw instanceof Error), "rejection is not a plain object");
    const o = raw as Record<string, unknown>;
    assert(Object.keys(o).every((k) => k === "code" || k === "message" || k === "data"), `extra keys ${Object.keys(o)}`);
    eq(o.code, "invalid-key", "code");
    assert(typeof o.message === "string", "message");
    if ("data" in o) {
      assert(o.data !== null && typeof o.data === "object" && Object.keys(o.data as object).length > 0, "data present but empty");
    }
  });

  check("on() throws synchronously for unknown types and returns an unsubscribe function", async () => {
    syncThrows(() => bridge.on("no-such-event" as "shortcut", () => {}), "not-supported", "unknown event");
    const off = bridge.on("session-ended", () => {});
    assert(typeof off === "function", "unsubscribe is a function");
    off();
  });

  check("on(shortcut) throws forbidden synchronously without globalShortcuts", async () => {
    if (has("globalShortcuts")) throw new Skip("globalShortcuts is approved");
    syncThrows(() => bridge.on("shortcut", () => {}), "forbidden", "on(shortcut)");
  });

  check("shortcuts register and unregister", async () => {
    if (!has("globalShortcuts")) throw new Skip("globalShortcuts not approved");
    const acc = "CommandOrControl+Alt+Shift+F12";
    try {
      await bridge.shortcuts.register(acc);
    } catch (e) {
      if (toIntentError(e).code === "shortcut-unavailable") throw new Skip(`${acc} is taken on this machine`);
      throw e;
    }
    eq(await bridge.shortcuts.register(acc), undefined, "registering a held accelerator again is a no-op");
    eq(await bridge.shortcuts.unregister(acc), true, "unregister registered");
    eq(await bridge.shortcuts.unregister(acc), false, "unregister again");
    await bridge.shortcuts.unregisterAll();
  });

  check("an 11th distinct shortcut is invalid-params", async () => {
    if (!has("globalShortcuts")) throw new Skip("globalShortcuts not approved");
    if (!opts.destructive) throw new Skip("destructive is off");
    await bridge.shortcuts.unregisterAll();
    try {
      let held = 0;
      for (let i = 1; i <= 24 && held < 10; i++) {
        try {
          await bridge.shortcuts.register(`CommandOrControl+Alt+Shift+F${i}`);
          held++;
        } catch (e) {
          if (toIntentError(e).code !== "shortcut-unavailable") throw e;
        }
      }
      if (held < 10) throw new Skip("not enough free accelerators on this machine");
      await rejects(() => bridge.shortcuts.register("CommandOrControl+Alt+Shift+Insert"), "invalid-params", "11th shortcut");
    } finally {
      await bridge.shortcuts.unregisterAll();
    }
  });

  check("window.setAlwaysOnTop resolves undefined", async () => {
    if (!has("alwaysOnTop")) throw new Skip("alwaysOnTop not approved");
    eq(await bridge.window.setAlwaysOnTop(true), undefined, "on");
    eq(await bridge.window.setAlwaysOnTop(false), undefined, "off");
  });

  check("notifications are rate-limited at 10 per 60 s", async () => {
    if (!has("notifications")) throw new Skip("notifications not approved");
    if (!opts.destructive) throw new Skip("destructive is off");
    let data: Record<string, unknown> | undefined;
    for (let i = 0; i < 11; i++) {
      try {
        await bridge.notifications.show({ title: `Rate limit ${i}`, tag: "compliance-rate" });
      } catch (e) {
        const err = toIntentError(e);
        assert(err.code === "rate-limited", `expected rate-limited, got ${err.code}`);
        data = err.data;
        break;
      }
    }
    assert(data !== undefined, "no rate-limited after 11 calls");
    assert(typeof data.retryAfterMs === "number" && data.retryAfterMs > 0, "retryAfterMs");
  });

  check("a third concurrent models.complete is rate-limited", async () => {
    if (!has("models")) throw new Skip("models not approved");
    if (!opts.destructive || !opts.liveModelCall) throw new Skip("needs destructive and liveModelCall");
    const calls = [0, 1, 2].map(() => bridge.models.complete({ prompt: "Answer with the single word: ok" }).then(
      () => null,
      (e: unknown) => toIntentError(e),
    ));
    const errs = (await Promise.all(calls)).filter((e) => e !== null);
    assert(errs.length >= 1, "no call was refused");
    const err = errs.find((e) => e.code === "rate-limited");
    assert(err !== undefined, `expected rate-limited, got ${errs.map((e) => e.code).join(", ")}`);
    eq(err.data?.retryAfterMs, LIMITS.complete.inFlightRetryAfterMs, "retryAfterMs");
  });

  check("storage quota is 10 MiB per app", async () => {
    if (!opts.destructive) throw new Skip("destructive is off");
    const chunk = "q".repeat(LIMITS.storage.maxValueBytes - 2);
    let data: Record<string, unknown> | undefined;
    for (let i = 0; i < 50 && data === undefined; i++) {
      try {
        await bridge.storage.set(`${pfx}quota/${String(i).padStart(2, "0")}`, chunk);
      } catch (e) {
        const err = toIntentError(e);
        assert(err.code === "quota-exceeded", `expected quota-exceeded, got ${err.code}`);
        data = err.data ?? {};
      }
    }
    assert(data !== undefined, "no quota-exceeded after 50 × 256 KiB");
    eq(data.limitBytes, LIMITS.storage.quotaBytes, "limitBytes");
    assert(typeof data.usedBytes === "number" && data.usedBytes <= LIMITS.storage.quotaBytes, "usedBytes");
  });

  addPrivilegedChecks(bridge, opts, check, has);

  const results: ComplianceResult[] = [];
  for (const c of checks) {
    if (opts.filter !== undefined && !c.name.includes(opts.filter)) continue;
    try {
      await c.run();
      results.push({ name: c.name, status: "pass" });
    } catch (e) {
      if (e instanceof Skip) results.push({ name: c.name, status: "skip", detail: e.message });
      else results.push({ name: c.name, status: "fail", detail: e instanceof Error ? e.message : String(e) });
    }
  }
  await cleanup(bridge, pfx);
  return results;
}

/** JSON with sorted object keys, for order-free comparison. */
function canon(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canon);
  if (v !== null && typeof v === "object") {
    return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])]));
  }
  return v;
}

/** A host that never resolves (RFC 2606 .invalid): a broken bridge that lets a call through reaches nothing. */
const NOWHERE = "https://compliance-check.invalid";

function addPrivilegedChecks(
  bridge: IntentBridge,
  opts: ComplianceOptions,
  check: (name: string, run: () => Promise<void>) => void,
  has: (f: Feature) => boolean,
): void {
  const { level } = opts.expect;
  const has3 = (f: Feature) => level >= 3 && has(f);
  const granted = async (): Promise<GrantedScopes> => {
    if (opts.expect.grantedScopes !== undefined) return opts.expect.grantedScopes ?? {};
    return (await bridge.app.info()).grantedScopes ?? {};
  };

  // Feature gates. Each call is harmless if a broken bridge lets it through.
  const daemonGated: [string, Feature, () => Promise<unknown>][] = [
    ["network.fetch", "network", () => bridge.network.fetch({ url: `${NOWHERE}/` })],
    ["exec.run", "exec", () => bridge.exec.run({ command: "intent-compliance-no-such-command" })],
    ["fs.stat", "fsRead", () => bridge.fs.stat("/__intent_compliance_missing__")],
    ["fs.list", "fsRead", () => bridge.fs.list("/__intent_compliance_missing__")],
    ["fs.read", "fsRead", () => bridge.fs.read("/__intent_compliance_missing__")],
    ["fs.delete", "fsWrite", () => bridge.fs.delete("/__intent_compliance_missing__/x")],
    ["fs.mkdir", "fsWrite", () => bridge.fs.mkdir("/__intent_compliance_missing__/x")],
    ["secrets.list", "secrets", () => bridge.secrets.list()],
    ["secrets.request", "secrets", () => bridge.secrets.request("INTENT_COMPLIANCE_CHECK")],
  ];
  for (const [name, feature, call] of daemonGated) {
    check(`${name} is refused without ${feature}`, async () => {
      if (has3(feature)) throw new Skip(`${feature} is approved`);
      await rejects(call, "forbidden", name);
    });
  }
  const hostGated: [string, Feature, () => Promise<unknown>][] = [
    ["clipboard.writeText", "clipboardWrite", () => bridge.clipboard.writeText("")],
    ["clipboard.readText", "clipboardRead", () => bridge.clipboard.readText()],
    ["os.openExternal", "openExternal", () => bridge.os.openExternal(`${NOWHERE}/`)],
    ["tray.set", "tray", () => bridge.tray.set(null)],
    ["fs.pickDirectory (read)", "fsRead", () => bridge.fs.pickDirectory({ access: "read" })],
    ["fs.pickDirectory (write)", "fsWrite", () => bridge.fs.pickDirectory({ access: "write" })],
    ["fs.pickFiles", "fsRead", () => bridge.fs.pickFiles()],
  ];
  for (const [name, feature, call] of hostGated) {
    check(`${name} is refused without ${feature}`, async () => {
      const ok = (LEVEL3_FEATURES as readonly string[]).includes(feature) ? has3(feature) : has(feature);
      if (ok) throw new Skip(`${feature} is approved`);
      await rejects(call, "forbidden", name);
    });
  }
  check("on(tray-action) and on(secrets-changed) throw forbidden synchronously without their feature", async () => {
    let ran = false;
    if (!has("tray")) {
      syncThrows(() => bridge.on("tray-action", () => {}), "forbidden", "on(tray-action)");
      ran = true;
    }
    if (!has3("secrets")) {
      syncThrows(() => bridge.on("secrets-changed", () => {}), "forbidden", "on(secrets-changed)");
      ran = true;
    }
    if (!ran) throw new Skip("tray and secrets are approved");
  });
  check("on(tray-action) and on(secrets-changed) return an unsubscribe function with their feature", async () => {
    let ran = false;
    for (const [type, ok] of [["tray-action", has("tray")], ["secrets-changed", has3("secrets")]] as const) {
      if (!ok) continue;
      const off = bridge.on(type, () => {});
      assert(typeof off === "function", `${type} unsubscribe`);
      off();
      ran = true;
    }
    if (!ran) throw new Skip("tray and secrets not approved");
  });

  // network
  check("network.fetch refuses a non-http URL with invalid-params", async () => {
    if (!has3("network")) throw new Skip("network not approved");
    await rejects(() => bridge.network.fetch({ url: "ftp://compliance-check.invalid/" }), "invalid-params", "ftp URL");
    await rejects(() => bridge.network.fetch({ url: "https://user:pw@compliance-check.invalid/" }), "invalid-params", "userinfo");
  });
  check("network.fetch refuses an origin outside the grant with scope-denied", async () => {
    if (!has3("network")) throw new Skip("network not approved");
    const g = await granted();
    if (g.network?.origins.includes("*")) throw new Skip("every origin is granted");
    await rejects(() => bridge.network.fetch({ url: `${NOWHERE}/` }), "scope-denied", "origin");
  });
  check("network.fetch checks method, headers, body and private networks (any-origin grant)", async () => {
    if (!has3("network")) throw new Skip("network not approved");
    const g = await granted();
    if (!g.network?.origins.includes("*")) throw new Skip('needs a granted "*" origin to probe safely');
    const methods = g.network.methods as readonly string[];
    const notGranted = HTTP_METHODS.find((m) => !methods.includes(m) && m !== "GET" && m !== "HEAD");
    if (notGranted !== undefined) {
      await rejects(() => bridge.network.fetch({ url: `${NOWHERE}/`, method: notGranted }), "scope-denied", `method ${notGranted}`);
    }
    if (methods.includes("GET")) {
      await rejects(() => bridge.network.fetch({ url: `${NOWHERE}/`, headers: { Host: "x" } }), "invalid-params", "Host header");
      await rejects(() => bridge.network.fetch({ url: `${NOWHERE}/`, headers: { "Proxy-Authorization": "x" } }), "invalid-params", "Proxy-* header");
      await rejects(() => bridge.network.fetch({ url: `${NOWHERE}/`, bodyText: "x" }), "invalid-params", "GET with a body");
      await rejects(() => bridge.network.fetch({ url: `${NOWHERE}/`, timeoutMs: 999 }), "invalid-params", "timeoutMs 999");
      await rejects(
        () => bridge.network.fetch({ url: `${NOWHERE}/`, secretHeaders: { Authorization: "Bearer {{INTENT_COMPLIANCE_NOT_GRANTED}}" } }),
        "secret-not-bound",
        "secret header with a name that is not granted",
      );
      if (g.network.allowPrivateNet !== true) {
        const data = await rejects(() => bridge.network.fetch({ url: "http://127.0.0.1:9/" }), "private-network-blocked", "loopback");
        assert(data !== undefined && typeof data.address === "string", "private-network-blocked has data.address");
        await rejects(() => bridge.network.fetch({ url: "http://[::ffff:10.0.0.1]:9/" }), "private-network-blocked", "IPv4-mapped private");
      }
    }
  });

  // exec
  check("exec.run refuses a command or shell outside the grant with scope-denied", async () => {
    if (!has3("exec")) throw new Skip("exec not approved");
    const g = await granted();
    let ran = false;
    if (!g.exec?.commands.includes("*")) {
      await rejects(() => bridge.exec.run({ command: "intent-compliance-no-such-command" }), "scope-denied", "command");
      ran = true;
    }
    if (g.exec?.allowShell !== true) {
      await rejects(() => bridge.exec.run({ command: "exit 0", shell: true }), "scope-denied", "shell");
      ran = true;
    }
    if (!ran) throw new Skip("every command and the shell are granted");
  });

  // fs
  check("fs calls refuse a relative path with invalid-params", async () => {
    if (!has3("fsRead")) throw new Skip("fsRead not approved");
    await rejects(() => bridge.fs.stat("relative/path"), "invalid-params", "relative stat");
    await rejects(() => bridge.fs.stat("/a b"), "invalid-params", "NUL");
  });
  check("fs calls refuse a path outside every root with path-outside-root", async () => {
    const g = await granted();
    const roots = [...(g.fs?.read ?? []), ...(g.fs?.write ?? [])];
    if (roots.includes("/")) throw new Skip("/ is a granted root");
    let ran = false;
    if (has3("fsRead")) {
      const data = await rejects(() => bridge.fs.stat("/__intent_compliance_outside__/x"), "path-outside-root", "stat");
      assert(data !== undefined && data.reason === "outside-root" && typeof data.path === "string", `data ${JSON.stringify(data)}`);
      ran = true;
    }
    if (has3("fsWrite")) {
      await rejects(() => bridge.fs.delete("/__intent_compliance_outside__/x"), "path-outside-root", "delete");
      ran = true;
    }
    if (!ran) throw new Skip("fsRead and fsWrite not approved");
  });
  check("fs round trip in the scratch directory", async () => {
    if (!has3("fsRead") || !has3("fsWrite")) throw new Skip("needs fsRead and fsWrite");
    if (opts.fsScratchDir === undefined) throw new Skip("fsScratchDir is not set");
    const dir = `${opts.fsScratchDir.replace(/\/+$/, "")}/__intent-compliance-${Date.now()}`;
    eq(await bridge.fs.mkdir(dir), { created: true }, "mkdir");
    try {
      eq(await bridge.fs.mkdir(dir), { created: false }, "mkdir again");
      const file = `${dir}/a.txt`;
      eq(await bridge.fs.write(file, textToBase64("héllo"), { mode: "create" }), { sizeBytes: 6 }, "write create");
      await rejects(() => bridge.fs.write(file, textToBase64("x"), { mode: "create" }), "file-exists", "create on an existing file");
      eq(await bridge.fs.write(file, textToBase64("!"), { mode: "append" }), { sizeBytes: 7 }, "append");
      const r = await bridge.fs.read(file);
      eq(base64ToText(r.contentBase64), "héllo!", "read");
      eq([r.sizeBytes, r.offset, r.bytesRead, r.eof], [7, 0, 7, true], "read fields");
      const part = await bridge.fs.read(file, { offset: 1, length: 2 });
      eq([part.offset, part.bytesRead, part.eof], [1, 2, false], "partial read");
      const st = await bridge.fs.stat(file);
      eq([st.type, st.sizeBytes], ["file", 7], "stat");
      assert(!Number.isNaN(Date.parse(st.modifiedAt)), "modifiedAt");
      await bridge.fs.write(`${dir}/.hidden`, textToBase64(""));
      await bridge.fs.write(`${dir}/b/c.txt`, textToBase64("c"), { createParents: true });
      const l = await bridge.fs.list(dir);
      eq(l.entries.map((e) => e.name), [".hidden", "a.txt", "b"], "list");
      eq((await bridge.fs.list(dir, { includeHidden: false })).entries.map((e) => e.name), ["a.txt", "b"], "list without hidden");
      const p1 = await bridge.fs.list(dir, { limit: 2 });
      assert(p1.nextCursor !== null, "nextCursor");
      eq((await bridge.fs.list(dir, { limit: 2, cursor: p1.nextCursor })).entries.map((e) => e.name), ["b"], "page 2");
      await rejects(() => bridge.fs.read(`${dir}/missing`), "file-not-found", "missing file");
      await rejects(() => bridge.fs.read(dir), "invalid-params", "read a directory");
      await rejects(() => bridge.fs.delete(`${dir}/b`), "invalid-params", "non-empty directory without recursive");
      eq(await bridge.fs.delete(`${dir}/missing`), { deleted: false }, "delete missing");
    } finally {
      await bridge.fs.delete(dir, { recursive: true });
    }
  });

  // secrets
  check("secrets.list has the AppSecretInfo shape and never a value", async () => {
    if (!has3("secrets")) throw new Skip("secrets not approved");
    const r = await bridge.secrets.list();
    eq(Object.keys(r), ["secrets"], "keys");
    const g = await granted();
    eq(r.secrets.map((x) => x.name).sort(), [...(g.secrets?.names ?? [])].sort(), "names");
    for (const x of r.secrets) {
      eq(Object.keys(x).sort(), ["commands", "name", "origins", "persisted", "provided"], "row keys");
      assert(typeof x.provided === "boolean" && typeof x.persisted === "boolean", "provided and persisted are booleans");
      assert(!x.persisted || x.provided, `${x.name}: persisted without a value`);
      assert(Array.isArray(x.origins) && Array.isArray(x.commands), "row types");
    }
  });
  check("secrets.request of a name that is not granted is secret-not-bound", async () => {
    if (!has3("secrets")) throw new Skip("secrets not approved");
    const data = await rejects(() => bridge.secrets.request("INTENT_COMPLIANCE_NOT_GRANTED"), "secret-not-bound", "request");
    eq(data?.name, "INTENT_COMPLIANCE_NOT_GRANTED", "data.name");
  });

  // clipboard
  check("clipboard.writeText refuses more than 1 MiB and round-trips text", async () => {
    if (!has("clipboardWrite")) throw new Skip("clipboardWrite not approved");
    if (!opts.clipboard) throw new Skip("clipboard is off");
    await rejects(() => bridge.clipboard.writeText("x".repeat(LIMITS.clipboard.maxTextBytes + 1)), "invalid-params", "1 MiB + 1");
    eq(await bridge.clipboard.writeText("Intent compliance ✓"), undefined, "writeText");
    if (has3("clipboardRead")) eq(await bridge.clipboard.readText(), "Intent compliance ✓", "readText");
  });

  // openExternal
  check("os.openExternal refuses schemes outside the grant with scope-denied", async () => {
    if (!has("openExternal")) throw new Skip("openExternal not approved");
    const g = await granted();
    const schemes: string[] = g.openExternal?.schemes ?? ["https"];
    await rejects(() => bridge.os.openExternal("javascript:void(0)"), "scope-denied", "javascript:");
    await rejects(() => bridge.os.openExternal("file:///etc/hosts"), "scope-denied", "file:");
    await rejects(() => bridge.os.openExternal("http://compliance-check.invalid/"), "scope-denied", "http:");
    if (!schemes.includes("mailto")) {
      await rejects(() => bridge.os.openExternal("mailto:nobody@compliance-check.invalid"), "scope-denied", "mailto:");
    }
  });

  // tray
  check("tray.set refuses a bad spec with invalid-params", async () => {
    if (!has("tray")) throw new Skip("tray not approved");
    await rejects(() => bridge.tray.set({}), "invalid-params", "no icon or title");
    await rejects(() => bridge.tray.set({ title: "x".repeat(33) }), "invalid-params", "33-char title");
    await rejects(() => bridge.tray.set({ title: "t", tooltip: "x".repeat(129) }), "invalid-params", "129-char tooltip");
    const menu = Array.from({ length: 33 }, (_, i) => ({ id: `i${i}`, label: `Item ${i}` }));
    await rejects(() => bridge.tray.set({ title: "t", menu }), "invalid-params", "33 menu items");
    await rejects(
      () => bridge.tray.set({ title: "t", menu: [{ id: "a", label: "A" }, { id: "a", label: "B" }] }),
      "invalid-params",
      "duplicate ids",
    );
    eq(await bridge.tray.set(null), undefined, "remove");
  });
  check("tray.set shows and removes an item", async () => {
    if (!has("tray")) throw new Skip("tray not approved");
    if (!opts.showTray) throw new Skip("showTray is off");
    eq(await bridge.tray.set({ title: "Intent check", tooltip: "Compliance", menu: [{ id: "one", label: "One" }] }), undefined, "set");
    eq(await bridge.tray.set(null), undefined, "remove");
  });
}

async function cleanup(bridge: IntentBridge, pfx: string): Promise<void> {
  try {
    let cursor: string | null = null;
    const keys: string[] = [];
    do {
      const page: { keys: string[]; nextCursor: string | null } = await bridge.storage.list(
        cursor === null ? { prefix: pfx, limit: 1000 } : { prefix: pfx, limit: 1000, cursor },
      );
      keys.push(...page.keys);
      cursor = page.nextCursor;
    } while (cursor !== null);
    for (const k of keys) await bridge.storage.delete(k);
  } catch {
    // Best effort: a failed cleanup must not hide the results.
  }
}

/** Format results as a short text report. */
export function formatResults(results: ComplianceResult[]): string {
  const icon = { pass: "PASS", fail: "FAIL", skip: "SKIP" } as const;
  const lines = results.map((r) => `${icon[r.status]}  ${r.name}${r.detail ? ` — ${r.detail}` : ""}`);
  const n = (s: ComplianceResult["status"]) => results.filter((r) => r.status === s).length;
  lines.push(`${n("pass")} passed, ${n("fail")} failed, ${n("skip")} skipped`);
  return lines.join("\n");
}
