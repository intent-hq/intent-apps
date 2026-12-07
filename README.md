# intent-apps

SDK, manifest schema, mock bridge, template, agent skill and compliance tests for
**Intent apps**: small static web apps that an agent builds in a workspace and the user
installs into Intent's app library and opens in its own window. Intent apps are a Labs
feature.

The wire contract is §5.60 of the Intent protocol docs
(`docs/protocol/methods/apps.md` in [intent-hq/intent](https://github.com/intent-hq/intent)).
This package implements its app-side parts. It has no Electron or daemon dependency.

## Contents

| Path | What |
| --- | --- |
| `src/` → `@intent-hq/apps` | Typed `window.intent` client (`connect`, with `fs.readText` / `fs.writeText`), `IntentError`, bridge types, manifest validator with the M3 scopes (`validateManifest`), risk tier helper (`computeRisk`, `riskFlags`, `defaultExecutionPolicy`), bundle hash (`bundleHash`, pure TypeScript SHA-256), mock bridge (`createMockBridge`) |
| `src/node/` → `@intent-hq/apps/node` | Bundle directory reader with the contract limits (`loadBundle`, `hashBundleDir`), `app.readBundle` mime table, dev server, `intent-apps` CLI |
| `src/compliance/` → `@intent-hq/apps/compliance` | `runCompliance(bridge, { expect })`: checks any `window.intent` (the desktop app host or the mock) against the contract |
| `schema/intent-app.schema.json`, `schema/intent-app-sig.schema.json` | JSON Schemas (2020-12) of `intent-app.json` and the detached signature `intent-app.sig` |
| `test-vectors/` | Bundle hash, manifest (M3 scopes included), risk tier and signature-file vectors for other implementations (intentd) |
| `templates/quick-call/` | Template app (level 2): a quick model call with provider and model choice |
| `templates/repo-glance/` | Template app (level 3): pick a folder, list it, run read-only `git` commands, copy the output |
| `skill/SKILL.md` | Agent skill: how to build, test and install an app |

## Use

```bash
npm ci
npm run build
node dist/node/cli.js validate templates/quick-call   # like app.install, JSON result
node dist/node/cli.js hash templates/quick-call       # the bundle hash
node dist/node/cli.js serve templates/quick-call      # http://127.0.0.1:5179/ with the app CSP and the mock bridge
node dist/node/cli.js init my-app --id my-app --name "My App"
```

In an app (the template vendors the SDK in `intent-sdk/`):

```js
import { connect } from "./intent-sdk/index.js";
const intent = connect(); // window.intent in Intent; the mock bridge in a plain browser
const { text } = await intent.models.complete({ prompt: "Hello" });
```

## Bundle hash

`sha256:` + hex SHA-256 over every regular file of the bundle, sorted by the UTF-8
bytes of its path; for each file: path bytes, `0x00`, the length in ASCII decimal,
`0x00`, the content. The one root path `intent-app.sig` is skipped (the same name in a
subdirectory is hashed). `test-vectors/bundle-hash.json` has vectors with the exact
preimage for the small ones; `scripts/verify_vectors.py` checks them with Python's
`hashlib`, independently of the TypeScript code. Implementations should run every
vector and the `directories` entries.

## Manifest vectors

`test-vectors/manifests.json` lists valid and invalid manifests with the expected
`app.install` result (`invalid-manifest` + JSON pointer `field`, or
`level-unavailable`) and the JSON Schema result. The vectors assume a daemon with
`intentAppsPrivileged: 1`, except cases with `privileged: false`. Cases named `m3-…`
cover the M3 features and `permissions.scopes`; `normalizedScopes` is the expected
`App.permissions.scopes` with the defaults applied.

## Privileged capabilities (M3)

`validateManifest` checks the M3 features and `permissions.scopes` (pass
`privileged: false` to check like a daemon without `intentAppsPrivileged`).
`computeRisk(permissions, { home, platform })` gives `App.risk` the way intentd does;
`test-vectors/risk.json` has the shared cases. `riskFlags(grantedScopes)` and
`defaultExecutionPolicy(grantedScopes)` give the `app.approve` side.

The mock bridge implements `workspaces` (M2 `workspaceRead`) as well as `network`, `exec`, `fs`, `clipboard`, `secrets`, `os` and
`tray` with the contract's scope checks and denial codes (`scope-denied`,
`private-network-blocked`, `path-outside-root`, `secret-not-bound`, `secret-missing`,
`user-denied`, `process-killed`). It **never** does real network, process or file
access: answers come from the `fetch`, `exec` and `pick` options and an in-memory file
system (`files`). Without a handler a call fails like a dead network
(`network-error`) or a missing program (`command-not-found`). Secrets are persisted in a fake credential
store by default (`persisted: true`); `secretStore: "unavailable"` gives the
memory-only fallback, and `mock.loseSecret(name)` acts as an item the store can no
longer read. `mock.dismissSecretRequest(id)` closes a secret input without a value,
and `remoteLibrary: true` makes the pickers reject with `not-supported`. `mock.provideSecret`,
`mock.respondPermission`, `mock.clickTray` and the other controls act as the user or
the host.

## Publisher and signature (reserved)

A manifest may carry `publisher` (`name`, optional `url` and `keyId`) and `updateUrl`.
A bundle may carry a detached `intent-app.sig` at its root. In milestone 1 these are
stored and returned, only their shape is checked (`parseSignatureFile`,
`test-vectors/signatures.json`), and they are **never verified**: do not show a
publisher as confirmed or treat a signature as trust. The signature file is not a
bundle file: it is not hashed, served or counted in `fileCount` / `sizeBytes`, but it
counts toward the 2000-file limit.

## External links

List `openExternal` if your app has external links. With `intentAppsPrivileged: 1`, a
link that leaves the app (`window.open`, a `target` link, a navigation away) is handled
like `intent.os.openExternal`: it needs the `openExternal` feature and a granted scheme
at every level, else the host drops it without a message. A level 1 app has no
features, so it cannot open external links. `validateManifest` cannot see links, so it
gives no warning.

## Compliance suite

```js
import { runCompliance, formatResults } from "@intent-hq/apps/compliance";
const results = await runCompliance(window.intent, { expect: { level: 2, features: ["models"] } });
console.log(formatResults(results));
```

Options `liveModelCall`, `showNotification` and `destructive` (rate limits, 10 MiB
quota) are off by default, because on a real host they cost model calls, show
notifications and fill storage. The M3 checks probe only `.invalid` hosts, missing
commands and missing paths, so a broken host that lets a call through reaches nothing;
`fsScratchDir` (a file round trip), `clipboard` and `showTray` are off by default. Pass
`expect.grantedScopes` and `expect.executionPolicy` to check them against
`app.info()`. CI runs every check against the mock bridge.

## Develop

```bash
npm run ci   # build, template SDK copy check, tests (incl. headless Chrome), Python vector check
```

After a change in `src/`, run `npm run build && npm run sync-template` and commit the
updated `templates/*/intent-sdk/`. The browser test uses `CHROME_BIN`, a Playwright
headless shell or a system Chrome, and skips without one (CI requires it).

## License

MIT
