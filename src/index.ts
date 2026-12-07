export * from "./types.js";
export * from "./errors.js";
export {
  connect,
  hasBridge,
  resetConnection,
  wrapBridge,
  type ConnectOptions,
  type FsTextHelpers,
  type IntentClient,
} from "./client.js";
export {
  createMockBridge,
  MOCK_PROVIDERS,
  MOCK_WORKSPACES,
  type MockBridge,
  type MockBridgeOptions,
  type MockCompleteReply,
  type MockControls,
  type MockStorageBackend,
} from "./mock.js";
export {
  isBlockedAddress,
  type MockExecRequest,
  type MockExecResponse,
  type MockFetchRequest,
  type MockFetchResponse,
  type MockPermissionPrompt,
  type MockPickRequest,
  type MockSecretRequest,
  type PrivilegedControls,
  type PrivilegedOptions,
} from "./mock-privileged.js";
export {
  commandProblem,
  effectiveBinding,
  fsEntryProblem,
  normalizeScopes,
  originMatches,
  originProblem,
  PROGRAM_NAME_RE,
  SECRET_NAME_RE,
} from "./scopes.js";
export {
  computeRisk,
  defaultExecutionPolicy,
  isBroadWritePath,
  isSensitivePath,
  riskFlags,
  SENSITIVE_HOME_PATHS,
  SENSITIVE_HOME_PATHS_MAC,
  type RiskOptions,
} from "./risk.js";
export { base64ToBytes, base64ToText, bytesToBase64, textToBase64 } from "./base64.js";
export {
  validateManifest,
  APP_ID_RE,
  SEMVER_RE,
  WINDOW_DEFAULTS,
  type ManifestError,
  type ManifestResult,
  type ValidateManifestOptions,
} from "./manifest.js";
export { bundleHash, BundleHasher, fileHeader, BUNDLE_HASH_RE, HASH_PREFIX, type BundleFile } from "./hash.js";
export { bundlePathProblem, compareBytes, compareUtf8 } from "./paths.js";
export { Sha256, sha256Hex } from "./sha256.js";
export { isRootSignaturePath } from "./hash.js";
export { httpsUrlProblem, KEY_ID_RE } from "./manifest.js";
export {
  parseSignatureFile,
  signatureMessage,
  unverifiedAppSignature,
  SIGNATURE_ALGORITHM_RE,
  SIGNATURE_MESSAGE_PREFIX,
  SIGNATURE_VALUE_RE,
  type SignatureError,
  type SignatureResult,
} from "./signature.js";
