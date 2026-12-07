/**
 * Types and constants of the Intent apps contract (protocol §5.60,
 * docs/protocol/methods/apps.md in intent-hq/intent). Keep in step with it.
 */

export const BRIDGE_VERSION = 1 as const;
export const MANIFEST_VERSION = 1 as const;
export const MANIFEST_FILE = "intent-app.json";
/** Detached signature file at the bundle root. Excluded from the bundle hash; not a bundle file. */
export const SIGNATURE_FILE = "intent-app.sig";
export const SIGNATURE_VERSION = 1 as const;

/** Content-Security-Policy on every `intent-app://` response. */
export const APP_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' data: blob:; connect-src 'none'; object-src 'none'; frame-src 'none'; worker-src 'self'; base-uri 'none'; form-action 'none'";

/** Level 2 features. `workspaceRead` is M2 (`intentAppsWorkspaceRead: 1`); the last three are M3 (`intentAppsPrivileged: 1`). */
export const LEVEL2_FEATURES = [
  "notifications",
  "models",
  "workspaceRead",
  "globalShortcuts",
  "alwaysOnTop",
  "clipboardWrite",
  "openExternal",
  "tray",
] as const;
/** Level 3 features (M3, `intentAppsPrivileged: 1`). */
export const LEVEL3_FEATURES = ["network", "exec", "fsRead", "fsWrite", "clipboardRead", "secrets"] as const;
/** Every manifest feature, in the order of the contract's feature table. */
export const FEATURES = [...LEVEL2_FEATURES, ...LEVEL3_FEATURES] as const;
export type Feature = (typeof FEATURES)[number];
export type Level2Feature = (typeof LEVEL2_FEATURES)[number];
export type Level3Feature = (typeof LEVEL3_FEATURES)[number];
/** Features that need `intentAppsPrivileged: 1` (from `clipboardWrite` down in the feature table). */
export const PRIVILEGED_FEATURES = [
  "clipboardWrite",
  "openExternal",
  "tray",
  ...LEVEL3_FEATURES,
] as const satisfies readonly Feature[];
/** Features that need an explicit scope in the manifest. */
export const SCOPED_FEATURES = ["network", "exec", "fsRead", "fsWrite", "secrets"] as const satisfies readonly Feature[];
/** Names reserved for M2: `invalid-manifest` until a docs change defines them. */
export const RESERVED_FEATURES = ["mcp", "agentTasks"] as const;
export type Level = 1 | 2 | 3;
export type Platform = "mac" | "windows" | "linux" | "intent-os";

export const LIMITS = {
  maxFiles: 2000,
  maxFileBytes: 16 * 1024 * 1024,
  maxTotalBytes: 64 * 1024 * 1024,
  maxManifestBytes: 64 * 1024,
  maxSignatureBytes: 16 * 1024,
  maxUrlChars: 2048,
  maxPathBytes: 512,
  storage: {
    maxKeyBytes: 256,
    maxValueBytes: 256 * 1024,
    quotaBytes: 10 * 1024 * 1024,
    listDefaultLimit: 100,
    listMaxLimit: 1000,
  },
  notify: {
    maxTitleChars: 128,
    maxBodyChars: 1024,
    maxTagChars: 64,
    perWindow: 10,
    windowMs: 60_000,
  },
  complete: {
    maxPromptChars: 200_000,
    maxSystemChars: 50_000,
    minTimeoutMs: 1000,
    maxTimeoutMs: 300_000,
    defaultTimeoutMs: 120_000,
    maxInFlight: 2,
    inFlightRetryAfterMs: 1000,
  },
  shortcuts: {
    maxPerApp: 10,
  },
  workspaces: {
    listDefaultLimit: 50,
    listMaxLimit: 200,
    maxInFlight: 4,
    perWindow: 60,
    windowMs: 60_000,
  },
  scopes: {
    maxOrigins: 64,
    maxCommands: 64,
    maxFsEntries: 32,
    maxSecretNames: 16,
    maxHostChars: 253,
    maxCommandNameChars: 255,
    maxPathBytes: 4096,
    maxPicksPerList: 8,
  },
  network: {
    maxUrlChars: 8192,
    maxHeaders: 64,
    maxHeaderBytes: 32 * 1024,
    maxBodyBytes: 16 * 1024 * 1024,
    maxSecretHeaders: 16,
    maxRedirects: 5,
    minTimeoutMs: 1000,
    maxTimeoutMs: 60_000,
    defaultTimeoutMs: 30_000,
    maxResponseBytes: 16 * 1024 * 1024,
    maxInFlight: 4,
    perWindow: 60,
    windowMs: 60_000,
  },
  exec: {
    maxArgs: 1024,
    maxArgBytes: 32 * 1024,
    maxEnv: 128,
    maxEnvValueBytes: 32 * 1024,
    maxSecretEnv: 16,
    maxStdinBytes: 1024 * 1024,
    maxOutputBytes: 1024 * 1024,
    minTimeoutMs: 1000,
    maxTimeoutMs: 120_000,
    defaultTimeoutMs: 30_000,
    maxInFlight: 2,
    inFlightRetryAfterMs: 1000,
    promptTimeoutMs: 5 * 60_000,
    maxPromptDescriptionChars: 2048,
  },
  fs: {
    maxReadBytes: 16 * 1024 * 1024,
    maxWriteBytes: 16 * 1024 * 1024,
    listDefaultLimit: 200,
    listMaxLimit: 1000,
    maxInFlight: 8,
    maxGrantsPerSession: 64,
    maxPickedFiles: 64,
  },
  secrets: {
    maxReasonChars: 280,
    maxValueBytes: 8192,
    maxPendingRequests: 4,
  },
  clipboard: {
    maxTextBytes: 1024 * 1024,
  },
  openExternal: {
    maxMailtoChars: 2048,
    perWindow: 10,
    windowMs: 60_000,
  },
  tray: {
    maxTitleChars: 32,
    maxTooltipChars: 128,
    maxMenuItems: 32,
    maxItemIdChars: 64,
  },
} as const;

/** HTTP methods a `network` scope may list. */
export const HTTP_METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];
export const DEFAULT_NETWORK_METHODS: readonly HttpMethod[] = ["GET", "HEAD"];
/** `exec.cwdMode`, narrowest first. */
export const CWD_MODES = ["temp", "approved-dirs", "any"] as const;
export type CwdMode = (typeof CWD_MODES)[number];
export const OPEN_EXTERNAL_SCHEMES = ["https", "mailto"] as const;
export type OpenExternalScheme = (typeof OPEN_EXTERNAL_SCHEMES)[number];
export const DEFAULT_OPEN_EXTERNAL_SCHEMES: readonly OpenExternalScheme[] = ["https"];
/** An `fs` list entry the user fills in with the native folder picker. Never stored in a grant. */
export const USER_PICK = "$USER_PICK";
/** A secret binding `commands` entry for `shell: true` calls. */
export const SHELL_BINDING = "$SHELL";

/** `permissions.scopes.network`. */
export interface NetworkScope {
  origins: string[];
  methods?: HttpMethod[];
  allowPrivateNet?: boolean;
}

/** `permissions.scopes.exec`. */
export interface ExecScope {
  commands: string[];
  allowShell?: boolean;
  cwdMode?: CwdMode;
}

/** `permissions.scopes.fs`. In a grant, every entry is a canonical absolute path. */
export interface FsScope {
  read?: string[];
  write?: string[];
}

export interface SecretBinding {
  origins?: string[];
  commands?: string[];
}

/** `permissions.scopes.secrets`. */
export interface SecretsScope {
  names: string[];
  bindings?: Record<string, SecretBinding>;
}

export interface OpenExternalScope {
  schemes: OpenExternalScheme[];
}

/** `permissions.scopes` as written in the manifest. */
export interface PermissionScopes {
  network?: NetworkScope;
  exec?: ExecScope;
  fs?: FsScope;
  secrets?: SecretsScope;
  openExternal?: OpenExternalScope;
}

/** `permissions.scopes` with the defaults applied (the `App.permissions.scopes` form). */
export interface NormalizedScopes {
  network?: Required<NetworkScope>;
  exec?: Required<ExecScope>;
  fs?: FsScope;
  secrets?: { names: string[]; bindings?: Record<string, Required<SecretBinding>> };
  openExternal?: OpenExternalScope;
}

/** `App.approval.grantedScopes`: the granted subset, in the manifest shape, with canonical fs paths. */
export type GrantedScopes = NormalizedScopes;

export interface ExecutionPolicy {
  exec: "auto" | "prompt-each-time";
}

export const RISK_FLAGS = [
  "exec-any-command",
  "exec-cwd-any",
  "exec-shell",
  "fs-sensitive",
  "fs-write-broad",
  "network-any-origin",
  "network-private",
] as const;
export type RiskFlag = (typeof RISK_FLAGS)[number];
export type RiskTier = "standard" | "scoped" | "critical";

/** `App.risk`. */
export interface AppRisk {
  tier: RiskTier;
  /** Critical flags, sorted. */
  flags: RiskFlag[];
}

/** `intent-app.json` as written by the author. */
export interface Manifest {
  manifestVersion: 1;
  id: string;
  name: string;
  version: string;
  description?: string;
  icon?: string;
  entry?: string;
  permissions: { level: Level; features?: Feature[]; scopes?: PermissionScopes };
  window?: Partial<WindowSpec> & { minWidth?: number; minHeight?: number };
  /** Reserved: stored and returned, never verified in M1. */
  publisher?: { name: string; url?: string; keyId?: string };
  /** Reserved: an absolute https URL; never fetched in M1. */
  updateUrl?: string;
}

/** Manifest `publisher` with defaults applied. */
export interface Publisher {
  name: string;
  url: string | null;
  keyId: string | null;
}

/** `App.publisher` (daemon rows). `verified` is always false in M1. */
export interface AppPublisher extends Publisher {
  verified: boolean;
}

/** The content of `intent-app.sig`. */
export interface SignatureFile {
  sigVersion: 1;
  algorithm: string;
  keyId: string;
  bundleHash: string;
  signature: string;
}

/** Reserved later values: "valid" | "invalid" | "untrusted-key". M1 is always "unverified". */
export type SignatureStatus = "unverified" | "valid" | "invalid" | "untrusted-key";

/** `App.signature` (daemon rows). M1: status "unverified", verified false. */
export interface AppSignature extends SignatureFile {
  status: SignatureStatus;
  verified: boolean;
}

/** The `window` object of `App` and `AppSession`, with defaults applied. */
export interface WindowSpec {
  width: number;
  height: number;
  minWidth: number | null;
  minHeight: number | null;
  resizable: boolean;
  alwaysOnTop: boolean;
}

/** A manifest with every default applied (the manifest part of `App`). */
export interface NormalizedManifest {
  manifestVersion: 1;
  id: string;
  name: string;
  version: string;
  description: string | null;
  icon: string | null;
  entry: string;
  permissions: { level: Level; features: Feature[]; scopes: NormalizedScopes };
  window: WindowSpec;
  publisher: Publisher | null;
  updateUrl: string | null;
}

export interface AppInfo {
  appId: string;
  name: string;
  version: string;
  bundleHash: string;
  level: Level;
  features: string[];
  /** M3: as `AppSession.grantedScopes` (session path grants not included). */
  grantedScopes: GrantedScopes | null;
  /** M3: null unless `exec` is granted. */
  executionPolicy: ExecutionPolicy | null;
  platform: Platform;
  bridgeVersion: 1;
}

export interface AppModel {
  id: string;
  displayName: string;
}

export interface AppModelProvider {
  providerId: string;
  displayName: string;
  available: boolean;
  reason: string | null;
  defaultModel: string | null;
  models: AppModel[];
  /**
   * `models.complete` with `tools: ["web"]` can use web search and web fetch on
   * this provider. Missing (older Intent versions) means `false`.
   */
  webTools?: boolean;
}

/** A tool group `models.complete` can enable. `"web"`: web search and web fetch only. */
export type CompleteTool = "web";

/** One tool call of a `models.complete` turn. */
export interface CompleteToolUse {
  /** The provider's tool name, such as `"WebSearch"` or `"WebFetch"`, when known. */
  name: string | null;
  /** The provider's display text for the call, such as the query or the URL. */
  title: string;
}

export interface ModelsListResult {
  defaultProvider: string | null;
  providers: AppModelProvider[];
}

export interface CompleteRequest {
  prompt: string;
  system?: string;
  provider?: string;
  model?: string;
  reasoningEffort?: string;
  timeoutMs?: number;
  /**
   * Tools the model may use. Only `"web"` exists: web search and web fetch, no
   * file, shell or edit tools. A provider without `webTools` answers without
   * them. When tools run, the default timeout is 240000 ms.
   */
  tools?: CompleteTool[];
}

export interface CompleteResult {
  text: string;
  provider: string;
  model: string;
  /** Sent only when the request had `tools`: the tool groups the call could use (`[]` when the provider has none). */
  tools?: CompleteTool[];
  /** Sent only when the request had `tools`: the tool calls of the turn, in order. */
  toolUses?: CompleteToolUse[];
}

export interface StorageListOptions {
  prefix?: string;
  cursor?: string;
  limit?: number;
}

export interface StorageListResult {
  keys: string[];
  nextCursor: string | null;
}

export interface NotificationRequest {
  title: string;
  body?: string;
  tag?: string;
}

export type AppWorkspaceStatus = "Active" | "Inactive" | "Archived" | "Retired";

/** Live read-only workspace metadata returned by `intent.workspaces.*` (M2 `workspaceRead`). */
export interface AppWorkspace {
  id: string;
  title: string;
  hasTitle: boolean;
  status: AppWorkspaceStatus;
  archived: boolean;
  statusMessage: string | null;
  branch: string;
  repositoryName: string | null;
  worktreePath: string | null;
  createdAt: string;
  updatedAt: string;
  lastActivity: string | null;
  tags: string[];
}

export interface WorkspacesListOptions {
  includeArchived?: boolean;
  includeRetired?: boolean;
  cursor?: string;
  limit?: number;
}

export interface WorkspacesListResult {
  workspaces: AppWorkspace[];
  nextCursor: string | null;
}

export type SessionEndReason = "closed" | "revoked" | "uninstalled" | "updated" | "disconnected";

/** `intent.network.fetch` request (`app.network.fetch` params). */
export interface NetworkFetchRequest {
  url: string;
  method?: HttpMethod;
  headers?: Record<string, string>;
  /** UTF-8 body. Not with `bodyBase64`, not with GET or HEAD. */
  bodyText?: string;
  bodyBase64?: string;
  /** `{ "<header>": "<template with {{SECRET_NAME}}>" }`; intentd fills in the values. */
  secretHeaders?: Record<string, string>;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

export interface NetworkFetchResult {
  status: number;
  statusText: string;
  /** Lowercase names; repeated headers joined with ", " (set-cookie with "\n"). */
  headers: Record<string, string>;
  bodyBase64: string;
  truncated: boolean;
  finalUrl: string;
}

/** `intent.exec.run` request (`app.exec.run` params). */
export interface ExecRunRequest {
  command: string;
  args?: string[];
  shell?: boolean;
  cwd?: string;
  env?: Record<string, string>;
  /** `{ "<env name>": "<secret name>" }`. */
  secretEnv?: Record<string, string>;
  stdin?: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
}

export interface ExecRunResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  truncated: boolean;
  durationMs: number;
}

export type FsType = "file" | "directory" | "symlink" | "other";

export interface FsStat {
  path: string;
  type: FsType;
  sizeBytes: number;
  modifiedAt: string;
  createdAt: string | null;
}

export interface FsEntry {
  name: string;
  type: FsType;
  sizeBytes: number;
  modifiedAt: string;
}

export interface FsListOptions {
  cursor?: string;
  limit?: number;
  includeHidden?: boolean;
}

export interface FsListResult {
  entries: FsEntry[];
  nextCursor: string | null;
}

export interface FsReadOptions {
  offset?: number;
  length?: number;
}

export interface FsReadResult {
  contentBase64: string;
  sizeBytes: number;
  offset: number;
  bytesRead: number;
  eof: boolean;
}

export interface FsWriteOptions {
  mode?: "overwrite" | "create" | "append";
  createParents?: boolean;
}

export interface PickDirectoryOptions {
  access?: "read" | "write";
  title?: string;
}

export interface PickFilesOptions {
  multiple?: boolean;
  title?: string;
}

/** `app.secrets.list` row: never a value. */
export interface AppSecretInfo {
  name: string;
  provided: boolean;
  /**
   * True when the value is in the OS credential store of the daemon host (it
   * survives a daemon restart). False when there is no value, or the store was
   * unavailable and the value is in memory only.
   */
  persisted: boolean;
  /** The effective bindings. */
  origins: string[];
  commands: string[];
}

export interface TrayMenuItem {
  id: string;
  label: string;
  type?: "normal" | "checkbox" | "separator";
  enabled?: boolean;
  checked?: boolean;
}

export interface TraySpec {
  /** Bundle path of a PNG; `icon` or `title` is required. */
  icon?: string;
  /** 1–32 chars. */
  title?: string;
  /** At most 128 chars. */
  tooltip?: string;
  /** At most 32 items; ids 1–64 chars, unique. */
  menu?: TrayMenuItem[];
}

export interface BridgeEventMap {
  shortcut: { accelerator: string };
  "session-ended": { reason: SessionEndReason };
  /** M3: `itemId` is null for a click on the tray icon itself. */
  "tray-action": { itemId: string | null };
  /** M3: the names whose provided state changed. */
  "secrets-changed": { names: string[] };
}

export type BridgeEventType = keyof BridgeEventMap;
export const BRIDGE_EVENTS = ["shortcut", "session-ended", "tray-action", "secrets-changed"] as const satisfies readonly BridgeEventType[];

/** `window.intent`, injected by the app host (or the mock bridge). */
export interface IntentBridge {
  readonly bridgeVersion: 1;
  app: { info(): Promise<AppInfo> };
  storage: {
    get(key: string): Promise<unknown | undefined>;
    set(key: string, value: unknown): Promise<void>;
    delete(key: string): Promise<boolean>;
    list(opts?: StorageListOptions): Promise<StorageListResult>;
  };
  notifications: { show(n: NotificationRequest): Promise<{ notificationId: string }> };
  models: {
    list(): Promise<ModelsListResult>;
    complete(req: CompleteRequest): Promise<CompleteResult>;
  };
  // M2 (intentAppsWorkspaceRead: 1)
  workspaces: {
    list(opts?: WorkspacesListOptions): Promise<WorkspacesListResult>;
    get(workspaceId: string): Promise<AppWorkspace>;
  };
  window: { setAlwaysOnTop(on: boolean): Promise<void>; close(): Promise<void> };
  shortcuts: {
    register(accelerator: string): Promise<void>;
    unregister(accelerator: string): Promise<boolean>;
    unregisterAll(): Promise<void>;
  };
  // M3 (intentAppsPrivileged: 1)
  network: { fetch(req: NetworkFetchRequest): Promise<NetworkFetchResult> };
  exec: { run(req: ExecRunRequest): Promise<ExecRunResult> };
  fs: {
    stat(path: string): Promise<FsStat>;
    list(path: string, opts?: FsListOptions): Promise<FsListResult>;
    read(path: string, opts?: FsReadOptions): Promise<FsReadResult>;
    write(path: string, contentBase64: string, opts?: FsWriteOptions): Promise<{ sizeBytes: number }>;
    mkdir(path: string, opts?: { recursive?: boolean }): Promise<{ created: boolean }>;
    delete(path: string, opts?: { recursive?: boolean }): Promise<{ deleted: boolean }>;
    /** Resolves null when the user cancels. */
    pickDirectory(opts?: PickDirectoryOptions): Promise<{ path: string } | null>;
    pickFiles(opts?: PickFilesOptions): Promise<{ paths: string[] } | null>;
  };
  clipboard: { writeText(text: string): Promise<void>; readText(): Promise<string> };
  secrets: {
    list(): Promise<{ secrets: AppSecretInfo[] }>;
    request(name: string, opts?: { reason?: string }): Promise<{ provided: boolean; requestId: string | null }>;
  };
  os: { openExternal(url: string): Promise<void> };
  tray: { set(spec: TraySpec | null): Promise<void> };
  on<T extends BridgeEventType>(type: T, listener: (data: BridgeEventMap[T]) => void): () => void;
}

/** Bridge call names (the `call` of the `intent-app:invoke` IPC message). */
export const BRIDGE_CALLS = [
  "app.info",
  "storage.get",
  "storage.set",
  "storage.delete",
  "storage.list",
  "notifications.show",
  "models.list",
  "models.complete",
  "workspaces.list",
  "workspaces.get",
  "window.setAlwaysOnTop",
  "window.close",
  "shortcuts.register",
  "shortcuts.unregister",
  "shortcuts.unregisterAll",
  "network.fetch",
  "exec.run",
  "fs.stat",
  "fs.list",
  "fs.read",
  "fs.write",
  "fs.mkdir",
  "fs.delete",
  "fs.pickDirectory",
  "fs.pickFiles",
  "clipboard.writeText",
  "clipboard.readText",
  "secrets.list",
  "secrets.request",
  "os.openExternal",
  "tray.set",
] as const;
export type BridgeCall = (typeof BRIDGE_CALLS)[number];

/** The IPC channels between the app preload and the host main process. */
export const IPC_CHANNELS = {
  invoke: "intent-app:invoke",
  event: "intent-app:event",
} as const;
