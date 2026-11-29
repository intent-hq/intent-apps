#!/usr/bin/env node
import { homedir } from "node:os";
import { resolve } from "node:path";

import { computeRisk } from "../risk.js";
import type { Platform } from "../types.js";

import { BundleError, loadBundle } from "./bundle.js";
import { initApp } from "./init.js";
import { serveBundle } from "./serve.js";

const USAGE = `intent-apps — tools for Intent app bundles

Usage:
  intent-apps validate <dir> [--no-privileged]   Check a bundle like app.install does (JSON result,
                                          with the risk tier); --no-privileged checks like a
                                          daemon without intentAppsPrivileged (M1/M2)
  intent-apps hash <dir>                  Print the bundle hash
  intent-apps serve <dir> [--port N]      Serve the bundle with the app CSP (mock bridge)
  intent-apps init <dir> --id <id> --name <name> [--template quick-call|repo-glance]
                                          Start an app from a template
`;

function platform(): Platform {
  return process.platform === "darwin" ? "mac" : process.platform === "win32" ? "windows" : "linux";
}

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
}

async function main(argv: string[]): Promise<number> {
  const [cmd, dirArg, ...rest] = argv;
  if (cmd === "-h" || cmd === "--help" || cmd === "help") {
    process.stdout.write(USAGE);
    return 0;
  }
  if (cmd === undefined || dirArg === undefined) {
    process.stdout.write(USAGE);
    return 2;
  }
  const dir = resolve(dirArg);
  try {
    switch (cmd) {
      case "validate": {
        const b = await loadBundle(dir, { privileged: !rest.includes("--no-privileged") });
        console.log(
          JSON.stringify(
            {
              ok: true,
              manifest: b.manifest,
              risk: computeRisk(b.manifest.permissions, { home: homedir(), platform: platform() }),
              bundleHash: b.bundleHash,
              fileCount: b.fileCount,
              sizeBytes: b.sizeBytes,
              signature: b.signature === null ? null : { ...b.signature, status: "unverified", verified: false },
            },
            null,
            2,
          ),
        );
        return 0;
      }
      case "hash": {
        console.log((await loadBundle(dir, { install: false })).bundleHash);
        return 0;
      }
      case "serve": {
        const port = flag(rest, "--port");
        const { url } = await serveBundle(dir, port === undefined ? {} : { port: Number(port) });
        console.log(`Serving ${dir} at ${url} (mock bridge, app CSP). Ctrl+C to stop.`);
        return new Promise<number>(() => {});
      }
      case "init": {
        const id = flag(rest, "--id");
        const name = flag(rest, "--name");
        if (id === undefined || name === undefined) {
          process.stderr.write("init needs --id and --name\n");
          return 2;
        }
        const template = flag(rest, "--template");
        await initApp(dir, template === undefined ? { id, name } : { id, name, template });
        console.log(`Created ${dir}. Next: intent-apps serve ${dirArg}`);
        return 0;
      }
      default:
        process.stdout.write(USAGE);
        return 2;
    }
  } catch (e) {
    if (e instanceof BundleError) {
      console.log(JSON.stringify({ ok: false, error: e.data }, null, 2));
      return 1;
    }
    process.stderr.write(`${(e as Error).message}\n`);
    return 1;
  }
}

main(process.argv.slice(2)).then((code) => {
  if (code !== 0) process.exitCode = code;
});
