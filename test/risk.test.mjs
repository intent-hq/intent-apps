import assert from "node:assert/strict";
import { test } from "node:test";

import {
  computeRisk,
  defaultExecutionPolicy,
  isBlockedAddress,
  originMatches,
  originProblem,
  riskFlags,
  validateManifest,
} from "../dist/index.js";
import { readJson } from "./helpers.mjs";

const { cases } = readJson("test-vectors/risk.json");

for (const c of cases) {
  test(`risk ${c.name}`, () => {
    const r = validateManifest({ manifestVersion: 1, id: "risk-case", name: "Risk", version: "1.0.0", permissions: c.permissions });
    assert.equal(r.ok, true, JSON.stringify(r.error));
    const opts = { home: c.home, platform: c.platform };
    assert.deepEqual(computeRisk(r.manifest.permissions, opts), c.risk);
    assert.deepEqual(defaultExecutionPolicy(r.manifest.permissions.scopes), c.executionPolicy);
    // app.approve computes the same flags from a grant equal to the request.
    assert.deepEqual(riskFlags(r.manifest.permissions.scopes, opts), c.risk.flags);
  });
}

test("granted scopes narrower than the request drop flags", () => {
  const requested = { exec: { commands: ["*"], allowShell: true, cwdMode: "any" } };
  assert.deepEqual(riskFlags(requested), ["exec-any-command", "exec-cwd-any", "exec-shell"]);
  const granted = { exec: { commands: ["git"], allowShell: false, cwdMode: "temp" } };
  assert.deepEqual(riskFlags(granted), []);
  assert.deepEqual(defaultExecutionPolicy(granted), { exec: "auto" });
  assert.equal(defaultExecutionPolicy({}), null);
});

test("without home only ~/ entries, / and drive roots can be judged", () => {
  assert.deepEqual(riskFlags({ fs: { write: ["~/"] } }), ["fs-write-broad"]);
  assert.deepEqual(riskFlags({ fs: { read: ["~/.ssh/id_ed25519"] } }), ["fs-sensitive"]);
  assert.deepEqual(riskFlags({ fs: { write: ["/home"] } }), []);
  assert.deepEqual(riskFlags({ fs: { write: ["/home"] } }, { home: "/home/me" }), ["fs-write-broad"]);
});

test("origin matching: exact, any and subdomain wildcard", () => {
  assert.equal(originMatches("*", "http://10.0.0.1"), true);
  assert.equal(originMatches("https://a.com", "https://a.com"), true);
  assert.equal(originMatches("https://a.com", "http://a.com"), false);
  assert.equal(originMatches("https://a.com", "https://a.com:8443"), false);
  assert.equal(originMatches("https://*.a.com", "https://x.a.com"), true);
  assert.equal(originMatches("https://*.a.com", "https://x.y.a.com"), true);
  assert.equal(originMatches("https://*.a.com", "https://a.com"), false, "not the rest itself");
  assert.equal(originMatches("https://*.a.com", "https://xa.com"), false);
  assert.equal(originMatches("https://*.a.com", "http://x.a.com"), false);
  assert.equal(originMatches("https://*.a.com:8443", "https://x.a.com:8443"), true);
  assert.equal(originMatches("https://*.a.com:8443", "https://x.a.com"), false);
});

test("origin syntax", () => {
  for (const ok of ["https://a.com", "http://a.com:8080", "https://[::1]", "http://127.0.0.1", "https://xn--bcher-kva.de", "https://*.a.co.uk"]) {
    assert.equal(originProblem(ok), null, ok);
  }
  for (const bad of ["https://a.com:443", "https://A.com", "https://a.com/", "https://*.com", "https://bücher.de", "http://010.0.0.1", "https://a_b.com"]) {
    assert.notEqual(originProblem(bad), null, bad);
  }
});

test("blocked addresses for the private network check", () => {
  const blocked = [
    "127.0.0.1", "127.255.0.9", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "100.64.0.1",
    "169.254.169.254", "224.0.0.1", "255.255.255.255", "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1",
    "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:7f00:1", "::127.0.0.1", "[::1]",
  ];
  for (const a of blocked) assert.equal(isBlockedAddress(a), true, a);
  const open = ["8.8.8.8", "172.32.0.1", "100.128.0.1", "198.51.100.7", "2001:4860:4860::8888", "::ffff:8.8.8.8"];
  for (const a of open) assert.equal(isBlockedAddress(a), false, a);
});
