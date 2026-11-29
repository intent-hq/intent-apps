import assert from "node:assert/strict";
import { test } from "node:test";

import { createMockBridge, connect, resetConnection, textToBase64, base64ToText, wrapBridge, IntentError } from "../dist/index.js";
import { runCompliance, formatResults } from "../dist/compliance/index.js";

async function denied(p) {
  try {
    await p;
  } catch (e) {
    assert.ok(e !== null && typeof e === "object" && !(e instanceof Error), `raw rejection must be a plain object: ${e}`);
    return e;
  }
  assert.fail("expected a rejection");
}

const HOME = "/home/mock";
const manifest = {
  manifestVersion: 1,
  id: "repo-tools",
  name: "Repo Tools",
  version: "1.0.0",
  permissions: {
    level: 3,
    features: ["network", "exec", "fsRead", "fsWrite", "secrets", "clipboardWrite", "clipboardRead", "openExternal", "tray"],
    scopes: {
      network: { origins: ["https://api.github.com", "https://*.example.com"], methods: ["GET", "POST"] },
      exec: { commands: ["git"], cwdMode: "approved-dirs" },
      fs: { read: ["~/src", "$USER_PICK"], write: ["~/src/out", "$USER_PICK"] },
      secrets: { names: ["GITHUB_TOKEN", "OTHER"], bindings: { GITHUB_TOKEN: { origins: ["https://api.github.com"], commands: ["git"] } } },
      openExternal: { schemes: ["https", "mailto"] },
    },
  },
};

const fakeFetch = (req) => {
  const u = new URL(req.url);
  if (u.pathname === "/redirect-out") return { status: 302, headers: { location: "https://evil.test/x" } };
  if (u.pathname === "/redirect-sub") return { status: 303, headers: { location: "https://b.example.com/landing" } };
  return { status: 200, statusText: "OK", headers: { "Content-Type": "application/json", "Set-Cookie": ["a=1", "b=2"] }, body: JSON.stringify({ seen: req }) };
};

const bridge = (extra = {}) =>
  createMockBridge({
    manifest,
    files: { [`${HOME}/src/a.txt`]: "hello", [`${HOME}/src/.env`]: "x", [`${HOME}/src/out`]: null, [`${HOME}/.ssh/id_ed25519`]: "key" },
    fetch: fakeFetch,
    exec: (req) => ({ exitCode: 0, stdout: `ran ${req.command} ${req.args.join(" ")} in ${req.cwd} token=${req.env.TOKEN ?? ""}`, stderr: "" }),
    ...extra,
  });

test("a manifest gives the features, the granted scopes and the default policy", async () => {
  const info = await bridge().app.info();
  assert.equal(info.level, 3);
  assert.deepEqual(info.features, manifest.permissions.features);
  assert.deepEqual(info.grantedScopes.fs, { read: [`${HOME}/src`], write: [`${HOME}/src/out`] });
  assert.deepEqual(info.grantedScopes.network.methods, ["GET", "POST"]);
  assert.deepEqual(info.executionPolicy, { exec: "auto" });
  const shell = createMockBridge({ level: 3, grantedScopes: { exec: { commands: ["*"], allowShell: false, cwdMode: "temp" } } });
  const i2 = await shell.app.info();
  assert.ok(i2.features.includes("exec") && !i2.features.includes("network"));
  assert.deepEqual(i2.executionPolicy, { exec: "prompt-each-time" });
  assert.throws(() => createMockBridge({ manifest: { ...manifest, permissions: { level: 3, features: ["network"] } } }));
});

test("level and feature gates: forbidden from the daemon and the host", async () => {
  const l2 = createMockBridge({ level: 2 });
  const e = await denied(l2.network.fetch({ url: "https://api.github.com/" }));
  assert.deepEqual([e.code, e.message], ["forbidden", "Forbidden"]);
  const l3 = createMockBridge({ level: 3, features: [] });
  assert.equal((await denied(l3.exec.run({ command: "git" }))).message, "feature exec not approved");
  assert.equal((await denied(l3.clipboard.writeText("x"))).code, "forbidden");
  assert.throws(() => l3.on("tray-action", () => {}), (x) => x.code === "forbidden");
  assert.throws(() => createMockBridge({ level: 2 }).on("secrets-changed", () => {}), (x) => x.code === "forbidden");
});

test("network: scope-denied, private-network-blocked, secrets and redirects; never a real request", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = () => assert.fail("the mock must never call fetch");
  try {
    const none = createMockBridge({ manifest });
    const ne = await denied(none.network.fetch({ url: "https://api.github.com/" }));
    assert.equal(ne.code, "network-error");

    const b = bridge({ secrets: { GITHUB_TOKEN: "s3cret" } });
    assert.equal((await denied(b.network.fetch({ url: "https://evil.test/" }))).code, "scope-denied");
    assert.equal((await denied(b.network.fetch({ url: "https://example.com/" }))).code, "scope-denied", "*. does not match the rest itself");
    assert.equal((await denied(b.network.fetch({ url: "https://api.github.com/", method: "DELETE" }))).code, "scope-denied");
    assert.equal((await denied(b.network.fetch({ url: "https://api.github.com/", headers: { Host: "x" } }))).code, "invalid-params");
    assert.equal((await denied(b.network.fetch({ url: "https://api.github.com/", bodyText: "x" }))).code, "invalid-params");
    assert.equal(
      (await denied(b.network.fetch({ url: "https://api.github.com/", method: "POST", bodyText: "x", bodyBase64: "eA==" }))).code,
      "invalid-params",
    );
    const nb = await denied(b.network.fetch({ url: "https://a.example.com/", secretHeaders: { Authorization: "Bearer {{GITHUB_TOKEN}}" } }));
    assert.deepEqual([nb.code, nb.data.name], ["secret-not-bound", "GITHUB_TOKEN"]);
    const miss = await denied(b.network.fetch({ url: "https://a.example.com/", secretHeaders: { "X-Key": "{{OTHER}}" } }));
    assert.deepEqual([miss.code, miss.data.name], ["secret-missing", "OTHER"]);

    const r = await b.network.fetch({ url: "https://api.github.com/user", secretHeaders: { Authorization: "Bearer {{GITHUB_TOKEN}}" } });
    assert.equal(r.status, 200);
    assert.equal(r.headers["content-type"], "application/json");
    assert.equal(r.headers["set-cookie"], "a=1\nb=2");
    const seen = JSON.parse(base64ToText(r.bodyBase64)).seen;
    assert.equal(seen.headers.authorization, "Bearer s3cret");
    assert.equal(seen.headers["user-agent"], "IntentApp/repo-tools");
    assert.equal(r.finalUrl, "https://api.github.com/user");

    assert.equal((await denied(b.network.fetch({ url: "https://api.github.com/redirect-out" }))).code, "scope-denied", "redirect out of scope");
    const hop = await b.network.fetch({ url: "https://a.example.com/redirect-sub", method: "POST", bodyText: "x" });
    assert.equal(hop.finalUrl, "https://b.example.com/landing");
    assert.equal(JSON.parse(base64ToText(hop.bodyBase64)).seen.method, "GET", "303 turns POST into GET");

    const trunc = await b.network.fetch({ url: "https://api.github.com/", maxResponseBytes: 4 });
    assert.equal(trunc.truncated, true);
    assert.equal(base64ToText(trunc.bodyBase64).length, 4);

    const priv = createMockBridge({ level: 3, grantedScopes: { network: { origins: ["*"], methods: ["GET"], allowPrivateNet: false } }, fetch: fakeFetch });
    const pe = await denied(priv.network.fetch({ url: "http://127.0.0.1:8080/" }));
    assert.deepEqual([pe.code, pe.data.address], ["private-network-blocked", "127.0.0.1"]);
    assert.equal((await denied(priv.network.fetch({ url: "http://[::ffff:192.168.0.1]/" }))).code, "private-network-blocked");
    assert.equal((await denied(priv.network.fetch({ url: "http://dev.localhost/" }))).code, "private-network-blocked");
    const rebind = createMockBridge({
      level: 3,
      grantedScopes: { network: { origins: ["*"], methods: ["GET"], allowPrivateNet: false } },
      fetch: fakeFetch,
      resolveHost: () => ["93.184.216.34", "10.0.0.5"],
    });
    assert.equal((await denied(rebind.network.fetch({ url: "https://public.test/" }))).data.address, "10.0.0.5", "any blocked address refuses");
    const open = createMockBridge({ level: 3, grantedScopes: { network: { origins: ["*"], methods: ["GET"], allowPrivateNet: true } }, fetch: fakeFetch });
    assert.equal((await open.network.fetch({ url: "http://127.0.0.1:8080/" })).status, 200);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("exec: scope-denied, cwd rules, secrets, redaction, prompts and process-killed", async () => {
  const b = bridge({ secrets: { GITHUB_TOKEN: "tok-123" } });
  assert.equal((await denied(b.exec.run({ command: "rm", args: ["-rf", "/"] }))).code, "scope-denied");
  assert.equal((await denied(b.exec.run({ command: "ls", shell: true }))).code, "scope-denied");
  assert.equal((await denied(b.exec.run({ command: "git", env: { LD_PRELOAD: "x" } }))).code, "invalid-params");
  assert.equal((await denied(b.exec.run({ command: "git", env: { INTENT_TOKEN: "x" } }))).code, "invalid-params");
  const out = await denied(b.exec.run({ command: "git", cwd: "/etc" }));
  assert.deepEqual([out.code, out.data.reason], ["path-outside-root", "outside-root"]);
  const blk = await denied(b.exec.run({ command: "git", cwd: `${HOME}/.intent` }));
  assert.deepEqual([blk.code, blk.data.reason], ["path-outside-root", "blocked"]);
  const r = await b.exec.run({ command: "git", args: ["status"], cwd: `${HOME}/src`, secretEnv: { TOKEN: "GITHUB_TOKEN" } });
  assert.equal(r.exitCode, 0);
  assert.equal(r.stdout, `ran git status in ${HOME}/src token=[REDACTED:GITHUB_TOKEN]`);
  assert.equal((await denied(b.exec.run({ command: "git", secretEnv: { T: "NOPE" } }))).code, "secret-not-bound");
  assert.equal((await denied(b.exec.run({ command: "git", secretEnv: { T: "OTHER" } }))).code, "secret-missing");

  const temp = createMockBridge({ level: 3, grantedScopes: { exec: { commands: ["git"], allowShell: true, cwdMode: "temp" } } });
  assert.equal((await denied(temp.exec.run({ command: "git", cwd: "/tmp" }))).code, "scope-denied");
  assert.equal((await denied(temp.exec.run({ command: "git" }))).code, "command-not-found", "no handler: nothing runs");
  assert.equal((await denied(temp.exec.run({ command: "echo hi", shell: true, args: [] }))).code, "invalid-params");

  const deny = createMockBridge({
    level: 3,
    grantedScopes: { exec: { commands: ["*"], allowShell: true, cwdMode: "temp" } },
    exec: () => assert.fail("a denied prompt must not run"),
    promptAnswer: "deny",
  });
  assert.equal((await denied(deny.exec.run({ command: "anything" }))).code, "user-denied");

  let ran = 0;
  const manual = createMockBridge({
    level: 3,
    grantedScopes: { exec: { commands: ["*"], allowShell: true, cwdMode: "temp" } },
    exec: () => (ran++, { exitCode: 3, stdout: "x".repeat(10) }),
    promptAnswer: "manual",
  });
  const p = manual.exec.run({ command: "make", args: ["all"], maxOutputBytes: 4 });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(manual.mock.permissionPrompts.length, 1);
  assert.match(manual.mock.permissionPrompts[0].description, /^make all/);
  assert.equal(manual.mock.respondPermission(manual.mock.permissionPrompts[0].requestId, "allow"), true);
  const res = await p;
  assert.deepEqual([res.exitCode, res.stdout, res.truncated, ran], [3, "xxxx", true, 1]);
  const p2 = manual.exec.run({ command: "make" });
  await new Promise((r) => setTimeout(r, 5));
  manual.mock.endSession("revoked");
  assert.equal((await denied(p2)).code, "user-denied", "session end answers an open prompt with user-denied");

  const hang = createMockBridge({ level: 3, grantedScopes: { exec: { commands: ["sleep"], allowShell: false, cwdMode: "temp" } }, exec: () => new Promise(() => {}) });
  const running = hang.exec.run({ command: "sleep" });
  await new Promise((r) => setTimeout(r, 5));
  hang.mock.endSession("closed");
  assert.equal((await denied(running)).code, "process-killed");

  const slow = createMockBridge({ level: 3, grantedScopes: { exec: { commands: ["sleep"], allowShell: false, cwdMode: "temp" } }, exec: () => new Promise(() => {}) });
  const t = await slow.exec.run({ command: "sleep", timeoutMs: 1000 });
  assert.deepEqual([t.timedOut, t.exitCode, t.signal], [true, null, "SIGTERM"]);

  const busy = createMockBridge({
    level: 3,
    grantedScopes: { exec: { commands: ["x"], allowShell: false, cwdMode: "temp" } },
    exec: () => new Promise((r) => setTimeout(() => r({ exitCode: 0 }), 20)),
  });
  const settled = await Promise.allSettled([1, 2, 3].map(() => busy.exec.run({ command: "x" })));
  assert.equal(settled[2].reason.code, "rate-limited");
});

test("fs: roots, blocked and sensitive paths, write rules and the pickers", async () => {
  const b = bridge({ pick: (req) => (req.kind === "directory" ? "/data/picked" : ["/data/one.txt"]) });
  const c = wrapBridge(b, true);
  assert.equal(await c.fs.readText(`${HOME}/src/a.txt`), "hello");
  const names = (await b.fs.list(`${HOME}/src`)).entries.map((e) => e.name);
  assert.deepEqual(names, [".env", "a.txt", "out"]);
  assert.deepEqual((await b.fs.list(`${HOME}/src`, { includeHidden: false })).entries.map((e) => e.name), ["a.txt", "out"]);
  const out = await denied(b.fs.stat("/etc/passwd"));
  assert.deepEqual([out.code, out.data.reason, out.data.path], ["path-outside-root", "outside-root", "/etc/passwd"]);
  assert.equal((await denied(b.fs.stat("src/a.txt"))).code, "invalid-params");
  assert.equal((await denied(b.fs.stat(`${HOME}/src/../../../etc/passwd`))).code, "path-outside-root", "dot-dot resolves first");
  // A write root does not give read access, and the read root does not give write access.
  assert.equal((await denied(b.fs.write(`${HOME}/src/new.txt`, textToBase64("x")))).code, "path-outside-root");
  assert.deepEqual(await c.fs.writeText(`${HOME}/src/out/r.txt`, "report"), { sizeBytes: 6 });
  assert.equal(new TextDecoder().decode(b.mock.readFile(`${HOME}/src/out/r.txt`)), "report");
  assert.equal((await denied(b.fs.write(`${HOME}/src/out/r.txt`, textToBase64("x"), { mode: "create" }))).code, "file-exists");
  assert.deepEqual(await b.fs.write(`${HOME}/src/out/r.txt`, textToBase64("!"), { mode: "append" }), { sizeBytes: 7 });
  assert.equal((await denied(b.fs.write(`${HOME}/src/out/a/b.txt`, ""))).code, "file-not-found");
  await b.fs.write(`${HOME}/src/out/a/b.txt`, "", { createParents: true });
  assert.equal((await denied(b.fs.write(`${HOME}/src/out/x/../y`, ""))).code, "invalid-params", "dot-dot after a missing dir");
  assert.equal((await denied(b.fs.delete(`${HOME}/src/out`))).code, "path-outside-root", "a granted root cannot be deleted");
  assert.equal((await denied(b.fs.delete(`${HOME}/src/out/a`))).code, "invalid-params");
  assert.deepEqual(await b.fs.delete(`${HOME}/src/out/a`, { recursive: true }), { deleted: true });
  assert.deepEqual(await b.fs.delete(`${HOME}/src/out/a`), { deleted: false });
  assert.deepEqual(await b.fs.mkdir(`${HOME}/src/out/d`), { created: true });
  assert.deepEqual(await b.fs.mkdir(`${HOME}/src/out/d`), { created: false });
  const part = await b.fs.read(`${HOME}/src/a.txt`, { offset: 1, length: 2 });
  assert.deepEqual([base64ToText(part.contentBase64), part.eof, part.sizeBytes], ["el", false, 5]);

  // Pickers: grants last for the session.
  assert.equal((await denied(b.fs.stat("/data/picked"))).code, "path-outside-root");
  assert.deepEqual(await b.fs.pickDirectory(), { path: "/data/picked" });
  assert.equal((await b.fs.stat("/data/picked")).type, "directory");
  assert.equal((await denied(b.fs.write("/data/picked/x", ""))).code, "path-outside-root", "a read pick does not give write access");
  b.mock.putFile("/data/one.txt", "1");
  assert.deepEqual(await b.fs.pickFiles(), { paths: ["/data/one.txt"] });
  assert.equal(await c.fs.readText("/data/one.txt"), "1");
  assert.deepEqual(b.mock.pathGrants, [{ path: "/data/picked", access: "read" }, { path: "/data/one.txt", access: "read" }]);
  b.mock.endSession("closed");
  assert.equal(b.mock.pathGrants.length, 0);

  // Blocked and sensitive paths.
  const wide = createMockBridge({
    level: 3,
    grantedScopes: { fs: { read: ["/"], write: [`${HOME}/tmp`] } },
    files: { [`${HOME}/.intent/token`]: "t", [`${HOME}/.ssh/id`]: "k", [`${HOME}/notes.md`]: "n" },
    pick: () => `${HOME}/.intent`,
  });
  const blk = await denied(wide.fs.read(`${HOME}/.intent/token`));
  assert.deepEqual([blk.code, blk.data.reason], ["path-outside-root", "blocked"]);
  assert.equal((await denied(wide.fs.read(`${HOME}/.ssh/id`))).data.reason, "blocked", "a broader root does not reach a sensitive path");
  assert.deepEqual((await wide.fs.list(HOME)).entries.map((e) => e.name), ["notes.md"], "list omits blocked and sensitive entries");
  const ssh = createMockBridge({ level: 3, grantedScopes: { fs: { read: [`${HOME}/.ssh`] } }, files: { [`${HOME}/.ssh/id`]: "k" } });
  assert.equal(base64ToText((await ssh.fs.read(`${HOME}/.ssh/id`)).contentBase64), "k", "a root at a sensitive path reaches it");
  const noPick = createMockBridge({ level: 3, grantedScopes: { fs: { read: ["/x"] } }, pick: () => "/y" });
  assert.equal((await denied(noPick.fs.pickDirectory())).code, "scope-denied", "no $USER_PICK in the list");
  const pickBlocked = createMockBridge({ manifest, pick: () => `${HOME}/.intent` });
  assert.equal((await denied(pickBlocked.fs.pickDirectory())).data.reason, "blocked");
  assert.equal(await createMockBridge({ manifest }).fs.pickDirectory(), null, "the default picker cancels");
});

test("secrets: list, request, provide and forget; values never leave the mock", async () => {
  const b = bridge();
  const changed = [];
  b.on("secrets-changed", (d) => changed.push(d.names));
  const l = await b.secrets.list();
  assert.deepEqual(l.secrets, [
    { name: "GITHUB_TOKEN", provided: false, persisted: false, origins: ["https://api.github.com"], commands: ["git"] },
    { name: "OTHER", provided: false, persisted: false, origins: ["https://api.github.com", "https://*.example.com"], commands: ["git"] },
  ]);
  assert.equal((await denied(b.secrets.request("NOPE"))).code, "secret-not-bound");
  const r1 = await b.secrets.request("GITHUB_TOKEN", { reason: "Read your repos" });
  assert.equal(r1.provided, false);
  assert.equal((await b.secrets.request("GITHUB_TOKEN")).requestId, r1.requestId, "one pending request per name");
  assert.deepEqual(b.mock.secretRequests.map((x) => [x.name, x.reason]), [["GITHUB_TOKEN", "Read your repos"]]);
  assert.deepEqual(changed, [["GITHUB_TOKEN"]], "a new request publishes secrets-changed");
  assert.deepEqual(b.mock.provideSecret("GITHUB_TOKEN", "v"), { provided: true, persisted: true });
  assert.deepEqual(changed, [["GITHUB_TOKEN"], ["GITHUB_TOKEN"]]);
  assert.equal((await b.secrets.list()).secrets[0].persisted, true);
  assert.deepEqual(await b.secrets.request("GITHUB_TOKEN"), { provided: true, requestId: null });
  assert.ok(!JSON.stringify(await b.secrets.list()).includes('"v"'));
  assert.equal(b.mock.forgetSecret(), 1);
  assert.deepEqual(changed, [["GITHUB_TOKEN"], ["GITHUB_TOKEN"], ["GITHUB_TOKEN"]]);
});

test("secrets-changed: published when provided, persisted or requestId changes, not for a same-place re-provide", async () => {
  const b = bridge();
  const changed = [];
  b.on("secrets-changed", (d) => changed.push(d.names));
  b.mock.provideSecret("GITHUB_TOKEN", "a");
  assert.deepEqual(changed, [["GITHUB_TOKEN"]], "provided false -> true");
  b.mock.provideSecret("GITHUB_TOKEN", "b");
  assert.deepEqual(changed, [["GITHUB_TOKEN"]], "same provided and persisted, no request: nothing changed");
  b.mock.setSecretStoreAvailable(false);
  assert.deepEqual(b.mock.provideSecret("GITHUB_TOKEN", "c"), { provided: true, persisted: false });
  assert.deepEqual(changed, [["GITHUB_TOKEN"], ["GITHUB_TOKEN"]], "store -> memory publishes");
  b.mock.setSecretStoreAvailable(true);
  b.mock.provideSecret("GITHUB_TOKEN", "d");
  assert.deepEqual(changed.length, 3, "memory -> store publishes");
  // Dismiss ends a pending request and publishes; a later request creates a new one.
  const r1 = await b.secrets.request("OTHER");
  assert.equal(changed.length, 4);
  assert.equal(b.mock.dismissSecretRequest(r1.requestId), true);
  assert.deepEqual(changed[4], ["OTHER"]);
  assert.equal(b.mock.dismissSecretRequest(r1.requestId), false, "an ended request");
  const r2 = await b.secrets.request("OTHER");
  assert.notEqual(r2.requestId, r1.requestId);
  // A provide that ends a pending request publishes even when provided and persisted stay the same.
  b.mock.provideSecret("OTHER", "x");
  const n = changed.length;
  await b.secrets.request("GITHUB_TOKEN"); // provided: answers at once, no request
  assert.equal(changed.length, n);
});

test("secrets: an unavailable credential store keeps values in memory; a lost value is secret-missing", async () => {
  const b = bridge({ secretStore: "unavailable" });
  assert.deepEqual(b.mock.provideSecret("GITHUB_TOKEN", "tok"), { provided: true, persisted: false });
  const row = (await b.secrets.list()).secrets.find((s) => s.name === "GITHUB_TOKEN");
  assert.deepEqual([row.provided, row.persisted], [true, false]);
  b.mock.setSecretStoreAvailable(true);
  assert.deepEqual(b.mock.provideSecret("GITHUB_TOKEN", "tok2"), { provided: true, persisted: true });
  await b.network.fetch({ url: "https://api.github.com/", secretHeaders: { Authorization: "Bearer {{GITHUB_TOKEN}}" } });
  const changed = [];
  b.on("secrets-changed", (d) => changed.push(d.names));
  assert.equal(b.mock.loseSecret("GITHUB_TOKEN"), true);
  assert.deepEqual(changed, [["GITHUB_TOKEN"]]);
  const lost = (await b.secrets.list()).secrets.find((s) => s.name === "GITHUB_TOKEN");
  assert.deepEqual([lost.provided, lost.persisted], [false, false]);
  const e = await denied(b.network.fetch({ url: "https://api.github.com/", secretHeaders: { Authorization: "Bearer {{GITHUB_TOKEN}}" } }));
  assert.deepEqual([e.code, e.data.name], ["secret-missing", "GITHUB_TOKEN"]);
  assert.equal(createMockBridge({ manifest, secrets: { OTHER: "v" } }).mock.loseSecret("GITHUB_TOKEN"), false);
});

test("clipboard, openExternal and tray (host-local)", async () => {
  const opened = [];
  const b = bridge({ onOpenExternal: (u) => opened.push(u) });
  await b.clipboard.writeText("copied");
  assert.equal(await b.clipboard.readText(), "copied");
  b.mock.setFocused(false);
  assert.equal((await denied(b.clipboard.readText())).code, "forbidden");
  assert.equal((await denied(b.clipboard.writeText("x".repeat(1024 * 1024 + 1)))).code, "invalid-params");
  await b.os.openExternal("https://example.com/docs");
  await b.os.openExternal("mailto:me@example.com");
  assert.deepEqual(opened, ["https://example.com/docs", "mailto:me@example.com"]);
  for (const u of ["http://example.com", "javascript:alert(1)", "file:///etc/passwd", "data:text/html,x"]) {
    assert.equal((await denied(b.os.openExternal(u))).code, "scope-denied", u);
  }
  assert.equal((await denied(b.os.openExternal("https:///x"))).code, "invalid-params");
  const defaultSchemes = createMockBridge({ level: 2 });
  assert.equal((await denied(defaultSchemes.os.openExternal("mailto:x@y.z"))).code, "scope-denied", "default schemes are https only");

  const actions = [];
  b.on("tray-action", (d) => actions.push(d.itemId));
  assert.equal((await denied(b.tray.set({}))).code, "invalid-params");
  assert.equal((await denied(b.tray.set({ icon: "../x.png" }))).code, "invalid-params");
  await b.tray.set({ title: "Build", menu: [{ id: "run", label: "Run" }, { id: "sep", label: "", type: "separator" }] });
  assert.equal(b.mock.clickTray("run"), true);
  assert.equal(b.mock.clickTray(null), true);
  assert.equal(b.mock.clickTray("sep"), false);
  assert.deepEqual(actions, ["run", null]);
  await b.tray.set(null);
  assert.equal(b.mock.tray, null);
});

test("the client wraps M3 calls and reports a missing group as not-supported", async () => {
  const b = bridge();
  const c = wrapBridge(b, true);
  await assert.rejects(c.network.fetch({ url: "https://evil.test/" }), (e) => e instanceof IntentError && e.code === "scope-denied");
  const old = { ...createMockBridge({ level: 2 }) };
  delete old.network;
  const oc = wrapBridge(old);
  await assert.rejects(oc.network.fetch({ url: "https://a.com/" }), (e) => e.code === "not-supported");
  resetConnection();
  const cl = connect({ mock: "always", mockOptions: { manifest, files: { [`${HOME}/src/a.txt`]: "hi" } } });
  assert.equal(await cl.fs.readText(`${HOME}/src/a.txt`), "hi");
  resetConnection();
});

const m3Configs = [
  { name: "level 3 without features", opts: { level: 3, features: [] } },
  { name: "level 3 with clipboardRead only", opts: { level: 3 } },
  { name: "level 3 manifest with every feature", opts: { manifest } },
  {
    name: "level 3 any-origin, shell and prompts",
    opts: {
      level: 3,
      grantedScopes: {
        network: { origins: ["*"], methods: ["GET", "HEAD"], allowPrivateNet: false },
        exec: { commands: ["*"], allowShell: true, cwdMode: "any" },
        fs: { read: [`${HOME}/work`], write: [`${HOME}/work`] },
        secrets: { names: ["API_KEY"] },
      },
      files: { [`${HOME}/work`]: null },
    },
    fsScratchDir: `${HOME}/work`,
  },
];

for (const cfg of m3Configs) {
  test(`mock passes the compliance suite: ${cfg.name}`, async () => {
    const b = createMockBridge({ onNotify: () => {}, complete: async (r) => `echo ${r.prompt}`, ...cfg.opts });
    const info = await b.app.info();
    const results = await runCompliance(b, {
      expect: { level: info.level, features: info.features, grantedScopes: info.grantedScopes, executionPolicy: info.executionPolicy },
      liveModelCall: true,
      showNotification: true,
      destructive: true,
      clipboard: true,
      showTray: true,
      ...(cfg.fsScratchDir ? { fsScratchDir: cfg.fsScratchDir } : {}),
    });
    const failed = results.filter((r) => r.status === "fail");
    assert.equal(failed.length, 0, formatResults(results));
  });
}

test("compliance catches a bridge that lets an out-of-scope call through", async () => {
  const good = createMockBridge({ manifest });
  const leaky = { ...good, os: { openExternal: async () => undefined }, fs: { ...good.fs, stat: async (p) => ({ path: p, type: "file" }) } };
  const results = await runCompliance(leaky, { expect: { level: 3, features: manifest.permissions.features } });
  const failed = results.filter((r) => r.status === "fail").map((r) => r.name);
  assert.ok(failed.includes("os.openExternal refuses schemes outside the grant with scope-denied"), failed.join("\n"));
  assert.ok(failed.includes("fs calls refuse a path outside every root with path-outside-root"), failed.join("\n"));
});

test("contract updates: pickFiles over 64, remote library pickers, Accept-Encoding, $SHELL bindings", async () => {
  const many = Array.from({ length: 65 }, (_, i) => `/data/f${i}`);
  const b = bridge({ pick: () => many });
  const e = await denied(b.fs.pickFiles({ multiple: true }));
  assert.equal(e.code, "invalid-params");
  assert.equal(b.mock.pathGrants.length, 0, "a refused pick grants nothing");
  const remote = bridge({ remoteLibrary: true, pick: () => "/data" });
  assert.equal((await denied(remote.fs.pickDirectory())).code, "not-supported");
  assert.equal((await denied(remote.fs.pickFiles())).code, "not-supported");
  assert.equal((await denied(createMockBridge({ level: 2, remoteLibrary: true }).fs.pickDirectory())).code, "forbidden", "the feature check runs first");

  let sent;
  const enc = bridge({
    fetch: (req) => {
      sent = req.headers;
      return req.url.endsWith("/br") ? { status: 200, headers: { "Content-Encoding": "br" }, body: "x" } : { status: 200, body: "ok" };
    },
  });
  await enc.network.fetch({ url: "https://api.github.com/", headers: { "Accept-Encoding": "br" } });
  assert.equal(sent["accept-encoding"], "gzip, deflate", "intentd replaces an app Accept-Encoding");
  assert.equal((await denied(enc.network.fetch({ url: "https://api.github.com/br" }))).code, "network-error");

  const shellManifest = structuredClone(manifest);
  shellManifest.permissions.scopes.secrets.bindings.GITHUB_TOKEN.commands = ["git", "$SHELL"];
  const noShell = await createMockBridge({ manifest: shellManifest }).app.info();
  assert.deepEqual(noShell.grantedScopes.secrets.bindings.GITHUB_TOKEN.commands, ["git"], "$SHELL needs a granted allowShell");
  shellManifest.permissions.scopes.exec.allowShell = true;
  const withShell = await createMockBridge({ manifest: shellManifest }).app.info();
  assert.deepEqual(withShell.grantedScopes.secrets.bindings.GITHUB_TOKEN.commands, ["git", "$SHELL"]);
});
