import fs from "fs/promises";
import { basename } from "path";
import { batch, Clipboard, computed, openUrl, Picker, platform, signal, Storage, untracked } from "nsh";
import { GlobalShortcut, openPath, revealPath, Window } from "nsh/desktop";
import { setLocale, t } from "nsh/i18n";
import { fileURLToPath } from "url";
import {
  BRIDGE_PORT,
  getBridgeDiagnostics,
  isPayloadDisconnected,
  loadDisconnectedSources,
  loadExtensionRuntimeReport,
  loadImportRecoveryPoints,
  loadImportedSources,
  loadInjectedAccounts,
  readExtensionConnection,
  readInjectedSignature,
  removeDisconnectedSource,
  removeImportRecoveryPoint,
  removeImportedSource,
  removeInjectedAccount,
  resolveLegacyMigrationReview,
  saveBridgeCountSummary,
  saveDisconnectedSources,
  saveImportedSource,
  startLocalBridge,
  stopLocalBridge,
  writeBridgeConfig,
  type BridgeDiagnostics,
  type BridgeStatus,
  type DisconnectedSourceRecord,
  type ExtensionRuntimeReport,
  type LegacyMigrationReview,
  saveImportRecoveryPoint,
  type ImportRecoveryPoint,
} from "./core/account-bridge";
import {
  applyAiOrganizePlan,
  AI_ORGANIZE_PRESETS,
  type AiOrganizePreset,
  extractAiSummary,
  hasAiSummaryLine,
  prepareAiChanges,
  removeItemsFromAiPlan,
  revertAiOrganizePlan,
  selectAiOrganizePlan,
  stripAiSummaryLines,
  type AiOrganizePlan,
  type AiOrganizeScope,
  type AiProviderChoice,
} from "./core/ai-organize";
import {
  AI_PROVIDER_KIND_META,
  buildProviderDiagnosticsText,
  createDefaultProviderInstances,
  createProviderInstance,
  googleConfigIssue,
  providerText,
  resolveExecutionOrder,
  type AiProviderInstance,
  type AiProviderKind,
  type AiProviderProbeStatus,
} from "./core/ai-providers";
import {
  AiRunError,
  launchGoogleLogin,
  probeAiProviderInstances,
  startAiBookmarkOrganize,
  type AiRunHandle,
  type AiRunProgress,
} from "./core/ai-runner";
import {
  buildAiConsentPlan,
  buildOfflineConsentPlan,
  parseExcludedDomains,
  resolveAiScope,
  type AiExecutionConsentPlan,
  type AiScopeResolution,
} from "./core/ai-scope";
import {
  analyzeMetadataMatch,
  BackupParseError,
  cloneUserData,
  exportBackupJson,
  inspectBackupExport,
  mergeUserData,
  type BackupExportPreview,
  type BackupKind,
  type MetadataMatchReport,
} from "./core/backup";
import { getBrowserMeta } from "./core/browsers";
import { parseBookmarksJson } from "./core/chrome-parser";
import {
  defaultCredentialManager,
  redactSecrets,
  type CredentialAvailability,
  type CredentialManager,
  type ProviderCredentialState,
  type SaveCredentialResult,
} from "./core/credential-store";
import {
  analyzeDuplicates,
  applyMergePlan,
  buildMergePlan,
  type DuplicateGroup,
} from "./core/dedupe";
import { discoverSources } from "./core/discovery";
import {
  matchesQuerySourceFilters,
  renderExportPlanToNetscapeHtml,
  resolveDefaultExportScope,
  resolveExportPlan,
  type ExportPlan,
  type ExportScopeMode,
} from "./core/exporter";
import {
  EXTENSION_BUNDLE_VERSION,
  materializeExtensionBundle,
  readDiskExtensionVersion,
} from "./core/extension-bundle";
import {
  DESKTOP_APP_VERSION,
  evaluateExtensionCompatibility,
  EXTENSION_SCHEMA_VERSION,
  MIN_COMPATIBLE_EXTENSION_VERSION,
  type ExtensionCompatibilityResult,
} from "./core/extension-compat";
import { fnv1aHex, normalizeImportContent, sha256Hex } from "./core/hash";
import { parseNetscapeHtml } from "./core/html-importer";
import {
  completeOnboardingSession,
  computeInstallProgress,
  createInitialInstallChecks,
  createOnboardingSession,
  FIRST_BATCH_WAIT_TIMEOUT_MS,
  getBrowserInstallGuide,
  loadOnboardingSession,
  recordOnboardingStuckPoint,
  resolveOnboardingStuckPoint,
  saveOnboardingSession,
  startOnboardingSession,
  tryCopyText,
  tryOpenExtensionFolder,
  type BrowserInstallGuide,
  type ExtensionConnectionState,
  type ExtensionInstallChecks,
  type InstallBrowserChoice,
  type InstallProgressState,
  type OnboardingSession,
  type RecoveryMethod,
  type StuckPointStep,
} from "./core/install-guide";
import {
  buildImportBatchReport,
  computeImportReplacePreview,
  materializeIndependentSource,
  materializeReplacementSource,
  planImportEntries,
  type ImportBatchReport,
  type ImportEntryInput,
  type ImportFileReportItem,
  type ImportPlan,
  type ImportResolutionAction,
} from "./core/import-conflict";
import {
  launchCapability,
  openInSource,
  planLaunch,
  type LaunchCapability,
  type LaunchFailureReason,
  type LaunchMode,
  type OpenInSourceResult,
} from "./core/launcher";
import {
  buildLibrary,
  collectCanonicalBookmarkIds,
  filterDefaultExportData,
  findDuplicates,
  partitionLibrary,
  resolveItemOccurrence,
  resolveSourceEnabled,
  summarizeLibraryCounts,
  type OccurrenceRef,
  type ResolveOccurrenceOptions,
  type ResolvedOccurrence,
} from "./core/library";
import {
  applyDedupeMigrationPlan,
  planDedupeMigration,
  type DedupeConflictResolution,
  type DedupeMigrationPlan,
  type DedupeRollbackSnapshot,
} from "./core/dedupe-migration";
import {
  DEFAULT_NORMALIZE_OPTIONS,
  normalizeOptionsEqual,
} from "./core/normalize";
import {
  classifyPersistenceError,
  listBackupRecords,
  loadAndMigrateProviderInstances,
  loadAppSettings,
  loadDedupeRollbackHistory,
  loadSourceAliases,
  loadSourcePrefs,
  loadUserData,
  persistencePathExists,
  readBackupRecord,
  saveAppSettings,
  saveDedupeRollbackHistory,
  saveProviderInstances,
  saveSourceAliases,
  saveSourcePrefs,
  saveUserDataResult,
  writeBackupFile,
  writeExportFile,
  type BackupRecord,
  type PersistenceErrorInfo,
  type PersistResult,
  type SourceVisibilityPrefs,
} from "./core/persistence";
import {
  analyzeOrganizePlan,
  applyOrganizePlan,
  collectOrganizeItemIds,
  DEFAULT_ORGANIZE_OPTIONS,
  revertOrganizePlan,
  selectOrganizePlan,
  type OrganizeOptions,
  type OrganizePlan,
  type OrganizeSummary,
} from "./core/organizer";
import { parseQuery } from "./core/query";
import { applyRulesToLibrary, DEFAULT_AUTO_TAG_RULES } from "./core/rules";
import { createIndex, matchSourceIdsForQuery, search } from "./core/search";
import {
  deriveOverallSyncStatus,
  normalizeSourceError,
  rawBookmarksEqual,
  reconcileSources,
  sourcesEqual,
  type SourceLoadError,
  type SourceSyncSummary,
} from "./core/source-sync";
import { resolveSourceTitle } from "./core/source-display";
import {
  DEFAULT_QUICK_SHORTCUT,
  formatShortcut,
  IN_APP_SEARCH_SHORTCUT,
  normalizeShortcut,
  SHORTCUT_STORAGE_KEY,
  validateShortcut,
} from "./core/shortcut";
import { createXAssistant, xDestination } from "./core/x-assistant";
import type { TagTone } from "./core/tag-tone";
import {
  buildTagTree,
  matchesTagGroup,
  matchesTagToneGroup,
  renameTagGroupInUserData,
  renameTagInUserData,
  type TagTree,
  type TagTreeSortMode,
} from "./core/tag-tree";
import type {
  ActiveView,
  DiscoveryError,
  HealthState,
  LibraryCountSummary,
  LibraryItem,
  NormalizeOptions,
  RawBookmark,
  SearchHit,
  SortField,
  Source,
  SourceCountBreakdown,
  UserData,
  UserItemMeta,
} from "./core/types";

export type AppPage = "library" | "tags" | "organize" | "sources" | "settings";
export type SettingsSection = "providers" | "sync" | "general";
export type RefreshStatus = "idle" | "refreshing" | "ready" | "partial" | "error";
export type SyncStatus = "idle" | "syncing" | "ready" | "partial" | "error";
export type RefreshReason = "manual" | "startup" | "extension-received" | "background";
export type QuickShortcutStatus =
  | "idle"
  | "registering"
  | "registered"
  | "conflict"
  | "error";

type QuickShortcutError =
  | { kind: "startupConflict"; target: string }
  | { kind: "rebindConflict"; target: string; fallback: string }
  | { kind: "conflict"; target: string }
  | { kind: "invalid" }
  | { kind: "noModifier" }
  | { kind: "reserved" }
  | { kind: "storage" }
  | { kind: "error"; target: string; message?: string };
export type LaunchSurface = "main" | "quick";

export interface LaunchDialogState {
  surface: LaunchSurface;
  itemId: string;
  title: string;
  url: string;
  sourceId?: string;
  sourceLabel?: string;
  browserLabel?: string;
  profileDir?: string;
  capability: LaunchCapability;
  attemptedMode: LaunchMode;
  reason?: LaunchFailureReason;
  error?: string;
  busy?: boolean;
  copied?: boolean;
}

export type UserDataSaveState = "idle" | "pending" | "saving" | "saved" | "error";
export type BatchFailureOperation =
  | "rule-organize"
  | "ai-organize"
  | "auto-tag-rules"
  | "restore-backup"
  | "undo-organize";

export interface BatchWriteError {
  operation: BatchFailureOperation;
  error: PersistenceErrorInfo;
  failedAt: number;
  targetId?: string;
}

export interface BackupWriteResult {
  ok: boolean;
  path?: string;
  error?: PersistenceErrorInfo;
}

export interface ExportWriteResult {
  ok: boolean;
  path?: string;
  count: number;
  error?: PersistenceErrorInfo;
}

export interface OrganizeRunResult {
  ok: boolean;
  applied: boolean;
  summary: OrganizeSummary;
  backupPath?: string | null;
  error?: PersistenceErrorInfo;
}

export interface RestoreBackupResult {
  ok: boolean;
  restoredCount: number;
  backupPath?: string | null;
  restoredFrom?: string;
  error?: PersistenceErrorInfo;
}

export interface ToastAction {
  label: string;
  testID?: string;
  onPress: () => void;
}

export interface ToastNotice {
  message: string;
  action?: ToastAction;
}

export interface FirstSyncNotice {
  sourceCount: number;
  addedCount: number;
}

export interface MetadataImportState {
  importedAt: number;
  fileName: string;
  userData: UserData;
  backupSourceCount: number;
  backupAccounts: string[];
  dismissed: boolean;
}

export interface MetadataImportReport extends MetadataMatchReport {
  importedAt: number;
  fileName: string;
  backupSourceCount: number;
  backupAccounts: string[];
}

export interface OrganizeReport {
  summary: OrganizeSummary;
  appliedAt: number;
  backupPath?: string | null;
  mode?: "rule" | "ai";
  providerLabel?: string;
  excludedCount?: number;
  remainingCount?: number;
  appliedItemIds?: string[];
}

export function describePersistenceError(error: PersistenceErrorInfo): string {
  switch (error.code) {
    case "E_PERMISSION_DENIED":
      return t("persistence.permissionDenied");
    case "E_NO_SPACE":
      return t("persistence.noSpace");
    case "E_NO_DATA_DIR":
      return t("persistence.noDataDir");
    case "E_IO":
    default:
      return t("persistence.ioFailed");
  }
}

export function formatBackupKindLabel(kind: BackupKind): string {
  switch (kind) {
    case "manual":
      return t("backup.kindManual");
    case "rule-organize":
      return t("backup.kindRule");
    case "ai-organize":
      return t("backup.kindAi");
    case "pre-restore":
      return t("backup.kindPreRestore");
    case "legacy":
    default:
      return t("backup.kindLegacy");
  }
}

const RECENT_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

const _sources = signal<Source[]>([]);
const _sourceAliases = signal<Record<string, string>>({});
const _disconnectedSources = signal<DisconnectedSourceRecord[]>([]);
const _rawBookmarks = signal<RawBookmark[]>([]);
const _userData = signal<UserData>({});
const _healthMap = signal<Record<string, HealthState>>({});
const _query = signal<string>("");
const _quickQuery = signal<string>("");
const _activeView = signal<ActiveView>("all");
// The horizontal account selector narrows any view, including a tag directory.
const _sourceFilter = signal<string | null>(null);
const _activePage = signal<AppPage>("library");
const _sortBy = signal<SortField>("dateAdded");
const _tagTreeSort = signal<TagTreeSortMode>("count");
const _selectedId = signal<string | null>(null);
const _selectionScrollTick = signal<number>(0);
const _selectedOccurrence = signal<{
  itemId: string;
  occurrence: OccurrenceRef;
} | null>(null);
const _mainOpen = signal<boolean>(true);
const _quickOpen = signal<boolean>(false);
const _quickShortcut = signal<string>(DEFAULT_QUICK_SHORTCUT);
const _quickShortcutRegistered = signal<string | null>(null);
const _quickShortcutStatus = signal<QuickShortcutStatus>("idle");
const _quickShortcutError = signal<QuickShortcutError | null>(null);
const _syncStatus = signal<SyncStatus>("idle");
const _lastSyncedAt = signal<number | null>(null);
const _syncSummary = signal<SourceSyncSummary | null>(null);
const _retryingSourceIds = signal<Record<string, boolean>>({});
const _sourceToggleErrors = signal<Record<string, string>>({});
const _discoveryErrors = signal<DiscoveryError[]>([]);
const _toast = signal<ToastNotice | null>(null);
const _lastHidden = signal<{ id: string; title: string; sourceCount: number } | null>(null);
const _recentOpenedIds = signal<string[]>([]);
const _launchDialog = signal<LaunchDialogState | null>(null);
const _syncIntervalSec = signal<number>(60);
const _normalizeOptions = signal<NormalizeOptions>({
  ...DEFAULT_NORMALIZE_OPTIONS,
  trackingParams: [...DEFAULT_NORMALIZE_OPTIONS.trackingParams],
});
const _pendingNormalizeOptions = signal<NormalizeOptions | null>(null);
const _dedupeConflictChoices = signal<Record<string, DedupeConflictResolution>>({});
const _dedupeRollbackHistory = signal<DedupeRollbackSnapshot[]>([]);
const _searchFocusTick = signal<number>(0);
const _bridgeStatus = signal<BridgeStatus>("stopped");
const _bridgeDiagnostics = signal<BridgeDiagnostics>(getBridgeDiagnostics());
const _extensionDir = signal<string | null>(null);
const _extensionDiskVersion = signal<string>(EXTENSION_BUNDLE_VERSION);
const _extensionRuntimeReport = signal<ExtensionRuntimeReport | null>(null);
const _pendingMigrations = signal<LegacyMigrationReview[]>([]);
const _isDragOver = signal<boolean>(false);
const _organizeOptions = signal<OrganizeOptions>({
  ...DEFAULT_ORGANIZE_OPTIONS,
});
const _duplicateChoices = signal<Record<string, string>>({});
const _lastOrganizePlan = signal<OrganizePlan | null>(null);
const _lastAiPlan = signal<AiOrganizePlan | null>(null);
const _lastAiHealthSnapshot = signal<Record<string, HealthState | undefined>>({});
const _lastUndoKind = signal<"rule" | "ai" | null>(null);
const _lastOrganizeReport = signal<OrganizeReport | null>(null);
const _ruleExcludedIds = signal<Set<string>>(new Set());
const _aiExcludedIds = signal<Set<string>>(new Set());
const _aiProviderInstances = signal<AiProviderInstance[]>(
  createDefaultProviderInstances(),
);
const _aiProviderStatuses = signal<Record<string, AiProviderProbeStatus>>({});
const _aiProvidersCheckedAt = signal<number | null>(null);
const _selectedProviderId = signal<string>("codex");
const _settingsSection = signal<SettingsSection>("providers");
const _aiProbing = signal<boolean>(false);
const _aiProviderChoice = signal<AiProviderChoice>("auto");
// Keep a preset reactive across language changes. A free-form draft is user data.
const _aiInstruction = signal<string | AiOrganizePreset>(AI_ORGANIZE_PRESETS[0]!);
// Website fetching is an explicit, independent opt-in network decision (off by default).
const _aiFetchSiteInfo = signal<boolean>(false);
// When null, defaults to "filtered" whenever the library has active filters, else "all".
const _aiScopeOverride = signal<AiOrganizeScope | null>(null);
const _aiExcludedSourceIds = signal<string[]>([]);
const _aiExcludedDomainsText = signal<string>("");
const _aiAllowFallback = signal<boolean>(false);
const _aiAuthorizedFallbackIds = signal<string[]>([]);
const _aiConfirmOpen = signal<boolean>(false);
const _aiRunning = signal<boolean>(false);
const _aiProgress = signal<AiRunProgress | null>(null);
const _aiError = signal<string | AiRunError | null>(null);
const _aiPendingPlan = signal<AiOrganizePlan | null>(null);
const _metadataImportState = signal<MetadataImportState | null>(null);
const _firstSyncNotice = signal<FirstSyncNotice | null>(null);
const _addSourceOpen = signal<boolean>(false);
const _installBrowser = signal<InstallBrowserChoice>("chrome");
const _installChecks = signal<ExtensionInstallChecks>(createInitialInstallChecks());
const _extensionConnection = signal<ExtensionConnectionState | null>(null);
const _installAwaitingSince = signal<number | null>(null);
const _installClockTick = signal<number>(Date.now());
const _onboardingSession = signal<OnboardingSession>(createOnboardingSession("chrome"));
const _exportDialogOpen = signal<boolean>(false);
const _exportScopeMode = signal<ExportScopeMode>("all");
const _exportSelectedSourceId = signal<string | null>(null);
const _exportIncludeTags = signal<boolean>(true);
const _exportIncludeNotes = signal<boolean>(false);
const _exportTagsTouched = signal<boolean>(false);
const _exportError = signal<string | null>(null);
const _pendingImportPlan = signal<ImportPlan | null>(null);
const _lastImportReport = signal<ImportBatchReport | null>(null);
const _importReportOpen = signal<boolean>(false);
const _importRecoveryPoints = signal<ImportRecoveryPoint[]>([]);
const _saveState = signal<UserDataSaveState>("idle");
const _saveError = signal<PersistenceErrorInfo | null>(null);
const _unsavedItemRevisions = signal<Record<string, number>>({});
const _lastSavedAt = signal<number | null>(null);
const _batchApplying = signal<boolean>(false);
const _ruleOrganizeError = signal<BatchWriteError | null>(null);
const _aiApplyError = signal<BatchWriteError | null>(null);
const _autoTagError = signal<BatchWriteError | null>(null);
const _restoreError = signal<BatchWriteError | null>(null);
const _backupRecords = signal<BackupRecord[]>([]);
const _backupRecordsLoading = signal<boolean>(false);
const _credentialRevision = signal<number>(0);
const _credentialAvailability = signal<CredentialAvailability>(
  defaultCredentialManager.getCachedAvailability(),
);
const _credentialSaving = signal<boolean>(false);
const _credentialSaveError = signal<string | null>(null);

let _credentialManager: CredentialManager = defaultCredentialManager;
let _initializedUserData = false;
let _initializedProviders = false;
let _initializedOnboarding = false;
let _initializedSourcePrefs = false;
let _initializedSourceAliases = false;
let _initializedBackups = false;
let _persistAliasesTimer: number | undefined;
let _sourcePrefs: SourceVisibilityPrefs = {};
let _sourcePrefsWriteQueue: Promise<void> = Promise.resolve();
const _sourceToggleSeq = new Map<string, number>();
let _hasCompletedInitialSync = false;
let _initializedSettings = false;
let _initializedDedupeRollback = false;
let _settingsDirtyBeforeInit = false;
let _persistTimer: number | undefined;
let _persistProvidersTimer: number | undefined;
let _persistBridgeCountsTimer: number | undefined;
let _toastTimer: number | undefined;
let _launchSeq = 0;
let _lastInjectedSignature = "";
let _lastBridgeConfigJson = "";
let _lastBridgeCountsJson = "";
let _refreshInFlight: Promise<boolean> | null = null;
let _queuedRefresh: {
  options: RefreshLibraryOptions;
  resolvers: Array<(ok: boolean) => void>;
} | null = null;
let _pollInjectedInFlight = false;
let _pollSourceInFlight = false;
let _storeEpoch = 0;
let _waitingForPermission = false;
let _activeAiHandle: AiRunHandle | null = null;
let _shortcutAttemptId = 0;
let _userDataRevision = 0;
let _lastSavedRevision = 0;
let _persistDebounceMs = 300;
let _persistInFlight: Promise<PersistResult> | null = null;
let _pendingSuccessToast: { revision: number; message: () => string } | null = null;
let _pendingRuleBackup: { revision: number; path: string } | null = null;
let _pendingAiBackup: { plan: AiOrganizePlan; revision: number; path: string } | null = null;
let _pendingAutoTagBackup: { revision: number; path: string } | null = null;
let _pendingRestoreBackup: { targetPath: string; revision: number; path: string } | null = null;
const _appliedAiPlans = new WeakSet<AiOrganizePlan>();

export function sources(): Source[] {
  return _sources();
}

export function sourceAliases(): Record<string, string> {
  return _sourceAliases();
}

export function disconnectedSources(): DisconnectedSourceRecord[] {
  return _disconnectedSources();
}

export function sourceRawBookmarkCount(sourceId: string): number {
  let count = 0;
  for (const b of _rawBookmarks()) {
    if (b.sourceId === sourceId) count += 1;
  }
  return count;
}

export function bridgeStatus(): BridgeStatus {
  return _bridgeStatus();
}

export function bridgeDiagnostics(): BridgeDiagnostics {
  return _bridgeDiagnostics();
}

export function bridgePort(): number {
  return BRIDGE_PORT;
}

export function syncSummary(): SourceSyncSummary | null {
  return _syncSummary();
}

export function isRetryingSource(sourceId: string): boolean {
  return Boolean(_retryingSourceIds()[sourceId]);
}

export function sourceToggleError(sourceId: string): string | undefined {
  return _sourceToggleErrors()[sourceId];
}

export function extensionDir(): string | null {
  return _extensionDir();
}

export function extensionDiskVersion(): string {
  return _extensionDiskVersion();
}

export function extensionLoadedVersion(): string | null {
  const report = _extensionRuntimeReport();
  if (report?.version) return report.version;
  const fromSources = _sources()
    .filter((s) => s.origin === "extension" && s.extensionVersion)
    .sort((a, b) => (b.lastSyncedAt ?? 0) - (a.lastSyncedAt ?? 0))[0];
  return fromSources?.extensionVersion ?? null;
}

export function hasConnectedExtension(): boolean {
  return (
    _extensionRuntimeReport() !== null ||
    _sources().some((s) => s.origin === "extension")
  );
}

export function extensionCompatibility(): ExtensionCompatibilityResult {
  return evaluateExtensionCompatibility({
    diskVersion: _extensionDiskVersion(),
    loadedVersion: extensionLoadedVersion(),
    minVersion: MIN_COMPATIBLE_EXTENSION_VERSION,
    desktopVersion: DESKTOP_APP_VERSION,
    schemaVersion: EXTENSION_SCHEMA_VERSION,
  });
}

export function isExtensionSourceOutdated(source: Source): boolean {
  if (source.origin !== "extension") return false;
  return evaluateExtensionCompatibility({
    diskVersion: _extensionDiskVersion(),
    loadedVersion: source.extensionVersion ?? null,
    minVersion: MIN_COMPATIBLE_EXTENSION_VERSION,
    desktopVersion: DESKTOP_APP_VERSION,
    schemaVersion: EXTENSION_SCHEMA_VERSION,
  }).needsReload;
}

async function syncBridgeConfig(force = false): Promise<void> {
  const payload = {
    locale: appLocale(),
    desktopVersion: DESKTOP_APP_VERSION,
    diskExtensionVersion: _extensionDiskVersion(),
    minExtensionVersion: MIN_COMPATIBLE_EXTENSION_VERSION,
    schemaVersion: EXTENSION_SCHEMA_VERSION,
  };
  const serialized = JSON.stringify(payload);
  if (!force && serialized === _lastBridgeConfigJson) return;
  const ok = await writeBridgeConfig(payload);
  if (ok) _lastBridgeConfigJson = serialized;
}

export function pendingMigrations(): LegacyMigrationReview[] {
  return _pendingMigrations();
}

export function isDragOver(): boolean {
  return _isDragOver();
}

export function setDragOver(over: boolean): void {
  _isDragOver.set(over);
}

export function pendingImportPlan(): ImportPlan | null {
  return _pendingImportPlan();
}

export function lastImportReport(): ImportBatchReport | null {
  return _lastImportReport();
}

export function importReportOpen(): boolean {
  return _importReportOpen();
}

export function importRecoveryPoints(): ImportRecoveryPoint[] {
  return _importRecoveryPoints();
}

export function closeImportReportOverlay(): void {
  _importReportOpen.set(false);
}

export function openImportReportOverlay(): void {
  if (untracked(() => _lastImportReport())) {
    _importReportOpen.set(true);
  }
}

export function dismissImportReport(): void {
  batch(() => {
    _importReportOpen.set(false);
    _lastImportReport.set(null);
  });
}

export function organizeOptions(): OrganizeOptions {
  return _organizeOptions();
}

export function duplicateChoices(): Record<string, string> {
  return _duplicateChoices();
}

export function lastOrganizeReport(): OrganizeReport | null {
  return _lastOrganizeReport();
}

export function canUndoOrganize(): boolean {
  return _lastUndoKind() !== null;
}

export function aiProviderInstances(): AiProviderInstance[] {
  return _aiProviderInstances();
}

export function aiProviderStatuses(): Record<string, AiProviderProbeStatus> {
  return _aiProviderStatuses();
}

export function aiProvidersCheckedAt(): number | null {
  return _aiProvidersCheckedAt();
}

export function credentialAvailability(): CredentialAvailability {
  _credentialRevision();
  return _credentialAvailability();
}

export function credentialSaving(): boolean {
  return _credentialSaving();
}

export function credentialSaveError(): string | null {
  return _credentialSaveError();
}

export function clearCredentialSaveError(): void {
  _credentialSaveError.set(null);
}

export function providerCredentialState(id: string): ProviderCredentialState {
  _credentialRevision();
  const inst = _aiProviderInstances().find((p) => p.id === id);
  return _credentialManager.getStorageState(id, inst?.credentialRef);
}

export function pendingLegacyMigrationProviders(): AiProviderInstance[] {
  _credentialRevision();
  return _aiProviderInstances().filter(
    (inst) =>
      inst.kind === "openai-compatible" &&
      _credentialManager.hasPendingLegacySecret(inst.id),
  );
}

export function getProviderDiagnosticsText(): string {
  const instances = untracked(() => _aiProviderInstances());
  const statuses = untracked(() => _aiProviderStatuses());
  const credStates: Record<string, ProviderCredentialState> = {};
  for (const inst of instances) {
    if (inst.kind === "openai-compatible") {
      credStates[inst.id] = _credentialManager.getStorageState(
        inst.id,
        inst.credentialRef,
      );
    }
  }
  const err = untracked(() => _aiError());
  const errText = err ? (err instanceof AiRunError ? err.describe() : err) : null;
  return buildProviderDiagnosticsText({
    instances,
    statuses,
    credentialStates: credStates,
    availability: untracked(() => _credentialAvailability()),
    lastError: errText,
    extraSecrets: _credentialManager.collectKnownSecretsForRedaction(),
  });
}

function bumpCredentialState(): void {
  _credentialAvailability.set(_credentialManager.getCachedAvailability());
  _credentialRevision.update((n) => n + 1);
}

export function selectedProviderId(): string {
  return _selectedProviderId();
}

export function setSelectedProviderId(id: string): void {
  _selectedProviderId.set(id);
}

export function settingsSection(): SettingsSection {
  return _settingsSection();
}

export function setSettingsSection(section: SettingsSection): void {
  _settingsSection.set(section);
}

export function openProviderSettings(id?: string): void {
  const changed = untracked(() => _activePage()) !== "settings";
  batch(() => {
    if (id) _selectedProviderId.set(id);
    _settingsSection.set("providers");
    _activePage.set("settings");
    if (changed) clearTransientToast();
  });
  if (untracked(() => _aiProvidersCheckedAt()) === null) {
    void refreshAiProviders();
  }
}

export function openBackupRecoverySettings(): void {
  const changed = untracked(() => _activePage()) !== "settings";
  batch(() => {
    _settingsSection.set("general");
    _activePage.set("settings");
    if (changed) clearTransientToast();
  });
  void refreshBackupRecords();
}

export function saveState(): UserDataSaveState {
  return _saveState();
}

export function saveError(): PersistenceErrorInfo | null {
  return _saveError();
}

export function hasSaveError(): boolean {
  return _saveError() !== null;
}

export function hasUnsavedChanges(): boolean {
  return (
    _saveError() !== null ||
    _saveState() === "error" ||
    _saveState() === "pending" ||
    _saveState() === "saving" ||
    Object.keys(_unsavedItemRevisions()).length > 0
  );
}

export function isItemUnsaved(id: string): boolean {
  return id in _unsavedItemRevisions();
}

export function unsavedItemIds(): string[] {
  return Object.keys(_unsavedItemRevisions());
}

export function lastSavedAt(): number | null {
  return _lastSavedAt();
}

export function batchApplying(): boolean {
  return _batchApplying();
}

export function ruleOrganizeError(): BatchWriteError | null {
  return _ruleOrganizeError();
}

export function dismissRuleOrganizeError(): void {
  _ruleOrganizeError.set(null);
}

export function aiApplyError(): BatchWriteError | null {
  return _aiApplyError();
}

export function dismissAiApplyError(): void {
  _aiApplyError.set(null);
}

export function autoTagError(): BatchWriteError | null {
  return _autoTagError();
}

export function dismissAutoTagError(): void {
  _autoTagError.set(null);
}

export function restoreError(): BatchWriteError | null {
  return _restoreError();
}

export function dismissRestoreError(): void {
  _restoreError.set(null);
}

export function backupRecords(): BackupRecord[] {
  return _backupRecords();
}

export function backupRecordsLoading(): boolean {
  return _backupRecordsLoading();
}

export async function refreshBackupRecords(): Promise<BackupRecord[]> {
  _backupRecordsLoading.set(true);
  try {
    const records = await listBackupRecords();
    _backupRecords.set(records);
    return records;
  } finally {
    _backupRecordsLoading.set(false);
  }
}

export function aiProbing(): boolean {
  return _aiProbing();
}

export function aiProviderChoice(): AiProviderChoice {
  return _aiProviderChoice();
}

export function setAiProviderChoice(choice: AiProviderChoice): void {
  batch(() => {
    _aiProviderChoice.set(choice);
    _aiAllowFallback.set(false);
    _aiAuthorizedFallbackIds.set([]);
    _aiConfirmOpen.set(false);
    _aiError.set(null);
  });
}

export function aiInstruction(): string {
  const value = _aiInstruction();
  return typeof value === "string" ? value : value.instruction;
}

export function setAiInstruction(text: string | AiOrganizePreset): void {
  _aiInstruction.set(text);
}

export function aiFetchSiteInfo(): boolean {
  return _aiFetchSiteInfo();
}

export function setAiFetchSiteInfo(enabled: boolean): void {
  _aiFetchSiteInfo.set(enabled);
}

export function setAiScope(scope: AiOrganizeScope): void {
  batch(() => {
    _aiScopeOverride.set(scope);
    _aiConfirmOpen.set(false);
  });
}

export function aiExcludedSourceIds(): string[] {
  return _aiExcludedSourceIds();
}

export function toggleAiExcludedSource(sourceId: string): void {
  _aiExcludedSourceIds.update((prev) =>
    prev.includes(sourceId)
      ? prev.filter((id) => id !== sourceId)
      : [...prev, sourceId],
  );
}

export function aiExcludedDomainsText(): string {
  return _aiExcludedDomainsText();
}

export function setAiExcludedDomainsText(text: string): void {
  _aiExcludedDomainsText.set(text);
}

export function toggleAiExcludedDomain(host: string): void {
  const norm = host.trim().toLowerCase().replace(/^www\./, "");
  if (!norm) return;
  const current = parseExcludedDomains(untracked(() => _aiExcludedDomainsText()));
  const next = current.includes(norm)
    ? current.filter((d) => d !== norm)
    : [...current, norm];
  _aiExcludedDomainsText.set(next.join(", "));
}

export function clearAiExclusions(): void {
  batch(() => {
    _aiExcludedSourceIds.set([]);
    _aiExcludedDomainsText.set("");
  });
}

export function aiAllowFallback(): boolean {
  return _aiAllowFallback();
}

export function setAiAllowFallback(allow: boolean): void {
  batch(() => {
    _aiAllowFallback.set(allow);
    if (!allow) _aiAuthorizedFallbackIds.set([]);
  });
}

export function aiAuthorizedFallbackIds(): string[] {
  return _aiAuthorizedFallbackIds();
}

export function toggleAiAuthorizedFallback(instanceId: string): void {
  _aiAuthorizedFallbackIds.update((prev) =>
    prev.includes(instanceId)
      ? prev.filter((id) => id !== instanceId)
      : [...prev, instanceId],
  );
}

export function aiConfirmOpen(): boolean {
  return _aiConfirmOpen();
}

export function aiRunning(): boolean {
  return _aiRunning();
}

export function aiProgress(): AiRunProgress | null {
  return _aiProgress();
}

export function aiError(): string | null {
  const error = _aiError();
  if (error instanceof AiRunError) return error.describe();
  return error ? providerText(error) : null;
}

export function aiPendingPlan(): AiOrganizePlan | null {
  return _aiPendingPlan();
}

export function query(): string {
  return _query();
}

export function quickQuery(): string {
  return _quickQuery();
}

export function activeView(): ActiveView {
  return _activeView();
}

export function activePage(): AppPage {
  return _activePage();
}

export function sortBy(): SortField {
  return _sortBy();
}

export function tagTreeSort(): TagTreeSortMode {
  return _tagTreeSort();
}

export function setTagTreeSort(mode: TagTreeSortMode): void {
  _tagTreeSort.set(mode);
}

export function selectedId(): string | null {
  return _selectedId();
}

export function selectionScrollTick(): number {
  return _selectionScrollTick();
}

export function mainOpen(): boolean {
  return _mainOpen();
}

export function quickOpen(): boolean {
  return _quickOpen();
}

export function quickShortcut(): string {
  return _quickShortcut();
}

export function quickShortcutRegistered(): string | null {
  return _quickShortcutRegistered();
}

export function quickShortcutStatus(): QuickShortcutStatus {
  return _quickShortcutStatus();
}

export function quickShortcutDisplay(): string {
  return formatShortcut(_quickShortcut(), platform.os);
}

export function quickShortcutBoundDisplay(): string | null {
  const active = _quickShortcutRegistered();
  return active ? formatShortcut(active, platform.os) : null;
}

export function inAppSearchDisplay(): string {
  return formatShortcut(IN_APP_SEARCH_SHORTCUT, platform.os);
}

export function quickShortcutError(): string | null {
  const err = _quickShortcutError();
  if (!err) return null;
  const focus = inAppSearchDisplay();
  switch (err.kind) {
    case "startupConflict":
      return t("shortcut.errorStartupConflict", {
        shortcut: formatShortcut(err.target, platform.os),
        focus,
      });
    case "rebindConflict":
      return t("shortcut.errorRebindConflict", {
        next: formatShortcut(err.target, platform.os),
        fallback: formatShortcut(err.fallback, platform.os),
      });
    case "conflict":
      return t("shortcut.errorConflict", {
        shortcut: formatShortcut(err.target, platform.os),
        focus,
      });
    case "invalid":
      return t("shortcut.errorInvalid");
    case "noModifier":
      return t("shortcut.errorNoModifier");
    case "reserved":
      return t("shortcut.errorReserved", { focus });
    case "storage":
      return t("shortcut.errorStorage");
    case "error":
      return t("shortcut.errorRegister", {
        shortcut: formatShortcut(err.target, platform.os),
        focus,
      });
  }
}

export function clearQuickShortcutError(): void {
  _quickShortcutError.set(null);
}

export function openShortcutSettings(): void {
  const changed = untracked(() => _activePage()) !== "settings";
  batch(() => {
    _quickOpen.set(false);
    _settingsSection.set("general");
    _activePage.set("settings");
    if (changed) clearTransientToast();
  });
  showMainWindow("settings");
}

async function registerShortcutSafe(
  shortcut: string,
): Promise<{ ok: boolean; error?: string }> {
  try {
    const ok = await GlobalShortcut.register(shortcut, () => {
      toggleQuickOpen();
    });
    return { ok: Boolean(ok) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function unregisterShortcutSafe(shortcut: string | null): void {
  if (!shortcut) return;
  try {
    GlobalShortcut.unregister(shortcut);
  } catch {
    // Ignore errors when releasing an already-unregistered shortcut
  }
}

export async function initQuickShortcut(): Promise<boolean> {
  const attempt = ++_shortcutAttemptId;
  _quickShortcutStatus.set("registering");

  let target = DEFAULT_QUICK_SHORTCUT;
  try {
    const saved = await Storage.getItem(SHORTCUT_STORAGE_KEY);
    if (saved) {
      const normalized = normalizeShortcut(saved);
      if (normalized) target = normalized;
    }
  } catch {
    // Fall back to default shortcut when Storage cannot be read
  }

  if (attempt !== _shortcutAttemptId) return false;

  const previous = untracked(() => _quickShortcutRegistered());
  if (previous && previous !== target) {
    unregisterShortcutSafe(previous);
    _quickShortcutRegistered.set(null);
  }

  _quickShortcut.set(target);
  const res = await registerShortcutSafe(target);

  if (attempt !== _shortcutAttemptId) {
    if (res.ok) unregisterShortcutSafe(target);
    return false;
  }

  if (res.ok) {
    batch(() => {
      _quickShortcutRegistered.set(target);
      _quickShortcutStatus.set("registered");
      _quickShortcutError.set(null);
    });
    return true;
  }

  batch(() => {
    _quickShortcutRegistered.set(null);
    _quickShortcutStatus.set(res.error ? "error" : "conflict");
    _quickShortcutError.set(
      res.error
        ? { kind: "error", target, message: res.error }
        : { kind: "startupConflict", target },
    );
  });
  showToast(
    t("toast.shortcutConflict", {
      shortcut: formatShortcut(target, platform.os),
      focus: inAppSearchDisplay(),
    }),
  );
  return false;
}

export async function rebindQuickShortcut(raw: string): Promise<boolean> {
  const validation = validateShortcut(raw);
  if (!validation.ok) {
    _quickShortcutError.set({ kind: validation.reason });
    const msg = quickShortcutError();
    if (msg) showToast(msg);
    return false;
  }

  const next = validation.value;
  const previous = untracked(() => _quickShortcutRegistered());
  const status = untracked(() => _quickShortcutStatus());

  if (previous === next && status === "registered") {
    _quickShortcutError.set(null);
    try {
      await Storage.setItem(SHORTCUT_STORAGE_KEY, next);
    } catch {
      _quickShortcutError.set({ kind: "storage" });
    }
    return true;
  }

  const attempt = ++_shortcutAttemptId;
  _quickShortcutStatus.set("registering");
  if (previous) {
    unregisterShortcutSafe(previous);
    _quickShortcutRegistered.set(null);
  }

  const res = await registerShortcutSafe(next);
  if (attempt !== _shortcutAttemptId) {
    if (res.ok) unregisterShortcutSafe(next);
    return false;
  }

  if (res.ok) {
    let storageFailed = false;
    try {
      await Storage.setItem(SHORTCUT_STORAGE_KEY, next);
    } catch {
      storageFailed = true;
    }

    batch(() => {
      _quickShortcut.set(next);
      _quickShortcutRegistered.set(next);
      _quickShortcutStatus.set("registered");
      _quickShortcutError.set(storageFailed ? { kind: "storage" } : null);
    });
    showToast(
      storageFailed
        ? t("shortcut.errorStorage")
        : t("toast.shortcutUpdated", {
            shortcut: formatShortcut(next, platform.os),
          }),
    );
    return true;
  }

  if (previous && previous !== next) {
    const rollback = await registerShortcutSafe(previous);
    if (attempt !== _shortcutAttemptId) {
      if (rollback.ok) unregisterShortcutSafe(previous);
      return false;
    }
    if (rollback.ok) {
      batch(() => {
        _quickShortcut.set(previous);
        _quickShortcutRegistered.set(previous);
        _quickShortcutStatus.set("registered");
        _quickShortcutError.set({
          kind: "rebindConflict",
          target: next,
          fallback: previous,
        });
      });
      showToast(
        t("toast.shortcutRollback", {
          next: formatShortcut(next, platform.os),
          fallback: formatShortcut(previous, platform.os),
        }),
      );
      return false;
    }
  }

  batch(() => {
    _quickShortcut.set(next);
    _quickShortcutRegistered.set(null);
    _quickShortcutStatus.set(res.error ? "error" : "conflict");
    _quickShortcutError.set(
      res.error
        ? { kind: "error", target: next, message: res.error }
        : { kind: "conflict", target: next },
    );
  });
  showToast(
    t("toast.shortcutConflict", {
      shortcut: formatShortcut(next, platform.os),
      focus: inAppSearchDisplay(),
    }),
  );
  return false;
}

export function resetQuickShortcut(): Promise<boolean> {
  return rebindQuickShortcut(DEFAULT_QUICK_SHORTCUT);
}

export function teardownQuickShortcut(): void {
  _shortcutAttemptId += 1;
  const active = untracked(() => _quickShortcutRegistered());
  if (active) {
    unregisterShortcutSafe(active);
    _quickShortcutRegistered.set(null);
  }
  _quickShortcutStatus.set("idle");
}

export function refreshStatus(): RefreshStatus {
  const s = _syncStatus();
  return s === "syncing" ? "refreshing" : s;
}

export function syncStatus(): SyncStatus {
  return _syncStatus();
}

export function lastRefreshedAt(): number | null {
  return _lastSyncedAt();
}

export function lastSyncedAt(): number | null {
  return _lastSyncedAt();
}

export function discoveryErrors(): DiscoveryError[] {
  return _discoveryErrors();
}

export function toastMessage(): string | null {
  return _toast()?.message ?? null;
}

export function toastNotice(): ToastNotice | null {
  return _toast();
}

export function canUndoHide(): boolean {
  return _lastHidden() !== null;
}

export function recentOpenedIds(): string[] {
  return _recentOpenedIds();
}

export function launchDialog(): LaunchDialogState | null {
  return _launchDialog();
}

export function dismissLaunchDialog(): void {
  _launchDialog.set(null);
}

export function syncIntervalSec(): number {
  return _syncIntervalSec();
}

export function normalizeOptions(): NormalizeOptions {
  return _normalizeOptions();
}

export function pendingNormalizeOptions(): NormalizeOptions | null {
  return _pendingNormalizeOptions();
}

export function effectivePreviewNormalizeOptions(): NormalizeOptions {
  return _pendingNormalizeOptions() ?? _normalizeOptions();
}

const _pendingNormalizePreview = computed<DedupeMigrationPlan | null>(() => {
  const next = _pendingNormalizeOptions();
  if (!next) return null;
  const current = _normalizeOptions();
  if (normalizeOptionsEqual(current, next)) return null;
  return planDedupeMigration(_rawBookmarks(), _userData(), current, next);
});

export function pendingNormalizePreview(): DedupeMigrationPlan | null {
  return _pendingNormalizePreview();
}

export function dedupeConflictChoices(): Record<
  string,
  DedupeConflictResolution
> {
  return _dedupeConflictChoices();
}

export function dedupeRollbackHistory(): DedupeRollbackSnapshot[] {
  return _dedupeRollbackHistory();
}

export function latestDedupeRollback(): DedupeRollbackSnapshot | null {
  return _dedupeRollbackHistory()[0] ?? null;
}

export function canRollbackNormalize(): boolean {
  return _dedupeRollbackHistory().length > 0;
}

export function searchFocusTick(): number {
  return _searchFocusTick();
}

export function appLocale(): "zh-CN" | "en" {
  // Follow the active dictionary, including fallback and in-app overrides.
  return t("app.locale") === "zh-CN" ? "zh-CN" : "en";
}

const _enabledSourceIds = computed(
  () => new Set(_sources().filter((s) => s.enabled).map((s) => s.id)),
);

const _effectiveSourceFilter = computed<string | null>(() => {
  const id = _sourceFilter();
  return id && _enabledSourceIds().has(id) ? id : null;
});

const _enabledCanonicalIds = computed<ReadonlySet<string>>(() => {
  const enabled = _enabledSourceIds();
  const filteredRaw = _rawBookmarks().filter((b) => enabled.has(b.sourceId));
  return collectCanonicalBookmarkIds(filteredRaw, _normalizeOptions());
});

const _backupExportPreview = computed<BackupExportPreview>(() =>
  inspectBackupExport({
    sources: _sources(),
    userData: _userData(),
    rules: [...DEFAULT_AUTO_TAG_RULES],
  }),
);

export function backupExportPreview(): BackupExportPreview {
  return _backupExportPreview();
}

const _metadataImportReport = computed<MetadataImportReport | null>(() => {
  const state = _metadataImportState();
  if (!state || state.dismissed) return null;
  const match = analyzeMetadataMatch(state.userData, _enabledCanonicalIds());
  return {
    ...match,
    importedAt: state.importedAt,
    fileName: state.fileName,
    backupSourceCount: state.backupSourceCount,
    backupAccounts: state.backupAccounts,
  };
});

export function metadataImportReport(): MetadataImportReport | null {
  return _metadataImportReport();
}

export function dismissMetadataImportReport(): void {
  _metadataImportState.update((prev) =>
    prev ? { ...prev, dismissed: true } : null,
  );
}

const _libraryPartition = computed(() => {
  const enabled = _enabledSourceIds();
  const filteredRaw = _rawBookmarks().filter((b) => enabled.has(b.sourceId));
  return partitionLibrary(
    filteredRaw,
    _userData(),
    _normalizeOptions(),
    _healthMap(),
    _sourceFilter()?.startsWith("ext:x_") ? _sourceFilter() : null,
  );
});

const _items = computed<LibraryItem[]>(() => _libraryPartition().visible);
const _hiddenItems = computed<LibraryItem[]>(() => _libraryPartition().hidden);

export function items(): LibraryItem[] {
  return _items();
}

export function hiddenItems(): LibraryItem[] {
  return _hiddenItems();
}

function findAnyItem(id: string): LibraryItem | undefined {
  return (
    _items().find((i) => i.id === id) ??
    _hiddenItems().find((i) => i.id === id)
  );
}

export const xSources = computed(() => _sources().filter(s => s.origin === "x" && s.enabled));
export const xAccount = computed(() =>
  xSources().find(s => s.id === sourceFilter()) ?? (xSources().length === 1 ? xSources()[0] : undefined),
);
export const xAssistant = createXAssistant({
  items, providers: aiProviderInstances, data: _userData, notify: showToast,
  pendingWrite: () => _batchApplying()
    ? new Promise<void>(resolve => deferredEdits.push(resolve))
    : undefined,
  save(data) {
    _userData.set(data);
    schedulePersist();
  },
});

export async function openX(searchText = "") {
  const result = await openInSource(undefined, xDestination(searchText));
  if (!result.opened) showToast(t("x.openFailed"));
}

const _duplicateGroups = computed<DuplicateGroup[]>(() =>
  analyzeDuplicates(_items()),
);

export function duplicateGroups(): DuplicateGroup[] {
  return _duplicateGroups();
}

// Domain rules and link checks do not apply to synced X posts.
const _webItems = computed(() => _items().filter(item => !item.xPost));
const _searchIndex = computed(() => createIndex(_items(), _sources()));
const _hiddenSearchIndex = computed(() => createIndex(_hiddenItems(), _sources()));

export interface ViewCounts {
  all: number;
  x: number;
  starred: number;
  recent: number;
  inbox: number;
  dup: number;
  dead: number;
  hidden: number;
  bySource: Record<string, number>;
  hiddenBySource: Record<string, number>;
  byTag: { tag: string; count: number }[];
}

const _viewCounts = computed<ViewCounts>(() => {
  const allItems = _items();
  const hiddenList = _hiddenItems();
  const now = _lastSyncedAt() ?? Date.now();
  const cutoff = now - RECENT_DAYS_MS;

  let starred = 0;
  let x = 0;
  let recent = 0;
  let inbox = 0;
  let dead = 0;
  const bySource: Record<string, number> = {};
  const hiddenBySource: Record<string, number> = {};
  const tagMap = new Map<string, number>();

  for (const item of allItems) {
    if (item.xPost) x += 1;
    if (item.starred) starred += 1;
    if (item.dateAdded >= cutoff) recent += 1;
    if (item.tags.length === 0) inbox += 1;
    if (item.health === "dead") dead += 1;

    const seenSources = new Set<string>();
    for (const occ of item.occurrences) {
      if (!seenSources.has(occ.sourceId)) {
        seenSources.add(occ.sourceId);
        bySource[occ.sourceId] = (bySource[occ.sourceId] ?? 0) + 1;
      }
    }

    for (const tag of item.tags) {
      tagMap.set(tag, (tagMap.get(tag) ?? 0) + 1);
    }
  }

  for (const item of hiddenList) {
    const seenSources = new Set<string>();
    for (const occ of item.occurrences) {
      if (!seenSources.has(occ.sourceId)) {
        seenSources.add(occ.sourceId);
        hiddenBySource[occ.sourceId] = (hiddenBySource[occ.sourceId] ?? 0) + 1;
      }
    }
  }

  const dup = findDuplicates(allItems).length;
  const byTag = Array.from(tagMap.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));

  return {
    all: allItems.length,
    x,
    starred,
    recent,
    inbox,
    dup,
    dead,
    hidden: hiddenList.length,
    bySource,
    hiddenBySource,
    byTag,
  };
});

export function viewCounts(): ViewCounts {
  return _viewCounts();
}

const _countSummary = computed<LibraryCountSummary>(() =>
  summarizeLibraryCounts(
    _sources(),
    _rawBookmarks(),
    _userData(),
    _normalizeOptions(),
  ),
);

export function countSummary(): LibraryCountSummary {
  return _countSummary();
}

export function sourceCountBreakdown(
  sourceId: string,
): SourceCountBreakdown | undefined {
  return _countSummary().bySource[sourceId];
}

function schedulePersistBridgeCounts(): void {
  if (untracked(() => _bridgeStatus()) !== "ready") return;
  if (_persistBridgeCountsTimer !== undefined) {
    clearTimeout(_persistBridgeCountsTimer);
  }
  _persistBridgeCountsTimer = setTimeout(() => {
    _persistBridgeCountsTimer = undefined;
    if (untracked(() => _bridgeStatus()) !== "ready") return;
    const summary = untracked(() => _countSummary());
    const serialized = JSON.stringify(summary);
    if (serialized === _lastBridgeCountsJson) return;
    void saveBridgeCountSummary(summary).then((ok) => {
      if (ok) _lastBridgeCountsJson = serialized;
    });
  }, 150) as unknown as number;
}

const _tagTree = computed<TagTree>(() =>
  buildTagTree(_items(), _tagTreeSort()),
);

export function tagTree(): TagTree {
  return _tagTree();
}

function matchesActiveView(
  item: LibraryItem,
  view: ActiveView,
  cutoff: number,
  explicitPrimaryKeys: ReadonlySet<string>,
): boolean {
  if (view === "all") return true;
  if (view === "x") return !!item.xPost;
  if (view === "starred") return item.starred;
  if (view === "recent") return item.dateAdded >= cutoff;
  if (view === "inbox") return item.tags.length === 0;
  if (view === "dup") return item.occurrences.length >= 2;
  if (view === "dead") return item.health === "dead";
  if (view.startsWith("tag:")) {
    const tag = view.slice("tag:".length).toLowerCase();
    return item.tags.some((t) => t.toLowerCase() === tag);
  }
  if (view.startsWith("tag-group:")) {
    const primary = view.slice("tag-group:".length);
    return matchesTagGroup(item.tags, primary);
  }
  if (view.startsWith("tag-tone:")) {
    const tone = view.slice("tag-tone:".length) as TagTone;
    return matchesTagToneGroup(item.tags, tone, explicitPrimaryKeys);
  }
  return true;
}

const _parsedQuery = computed(() => parseQuery(_query()));
const _parsedQuickQuery = computed(() => parseQuery(_quickQuery()));
const _queryAllowedSourceIds = computed(() =>
  matchSourceIdsForQuery(_parsedQuery(), _sources()),
);
const _quickAllowedSourceIds = computed(() =>
  matchSourceIdsForQuery(_parsedQuickQuery(), _sources()),
);

export function queryTerms(): string[] {
  return _parsedQuery().terms;
}

export function quickQueryTerms(): string[] {
  return _parsedQuickQuery().terms;
}

export function queryAllowedSourceIds(): string[] | null {
  return _queryAllowedSourceIds();
}

export function quickAllowedSourceIds(): string[] | null {
  return _quickAllowedSourceIds();
}

const _results = computed<SearchHit[]>(() => {
  const parsed = _parsedQuery();
  const view = _activeView();
  const index = view === "hidden" ? _hiddenSearchIndex() : _searchIndex();
  const rawHits = search(index, parsed, {
    now: _lastSyncedAt() ?? Date.now(),
  });
  const cutoff = (_lastSyncedAt() ?? Date.now()) - RECENT_DAYS_MS;
  const explicitPrimaryKeys = _tagTree().explicitPrimaryKeys;
  const sourceId = sourceFilter();
  const filtered = rawHits.filter((h) =>
    (!sourceId || h.item.occurrences.some((o) => o.sourceId === sourceId)) &&
    (view === "hidden" || matchesActiveView(h.item, view, cutoff, explicitPrimaryKeys)),
  );

  if (parsed.terms.length === 0) {
    const field = _sortBy();
    const sorted = [...filtered];
    sorted.sort((a, b) => {
      if (field === "dateLastUsed") {
        return (
          (b.item.dateLastUsed ?? 0) - (a.item.dateLastUsed ?? 0) ||
          b.item.dateAdded - a.item.dateAdded
        );
      }
      if (field === "title") {
        return a.item.title.localeCompare(b.item.title);
      }
      if (field === "occurrences") {
        return (
          b.item.occurrences.length - a.item.occurrences.length ||
          b.item.dateAdded - a.item.dateAdded
        );
      }
      if (view === "x") return (b.item.xPost?.publishedAt ?? 0) - (a.item.xPost?.publishedAt ?? 0);
      return b.item.dateAdded - a.item.dateAdded;
    });
    return sorted;
  }

  return filtered;
});

export function results(): SearchHit[] {
  return _results();
}

const _hasActiveLibraryFilter = computed<boolean>(
  () =>
    _sourceFilter() !== null ||
    _activeView() !== "all" ||
    _query().trim().length > 0,
);

export function hasActiveLibraryFilter(): boolean {
  return _hasActiveLibraryFilter();
}

const _aiScope = computed<AiOrganizeScope>(
  () => _aiScopeOverride() ?? (_hasActiveLibraryFilter() ? "filtered" : "all"),
);

export function aiScope(): AiOrganizeScope {
  return _aiScope();
}

function resolveOrganizeScope(webOnly: boolean): AiScopeResolution {
  const filtered = _results().map(h => h.item);
  return resolveAiScope({
    scope: _aiScope(),
    allItems: webOnly ? _webItems() : _items(),
    filteredItems: webOnly ? filtered.filter(i => !i.xPost) : filtered,
    xOnly: _activeView() === "x",
    sources: _sources(),
    // A disappearing source must yield zero targets until the filter is cleared.
    librarySourceFilter: _sourceFilter(),
    libraryQuery: _query(),
    excludedSourceIds: _aiExcludedSourceIds(),
    excludedDomains: parseExcludedDomains(_aiExcludedDomainsText()),
  });
}

const _aiScopeResolution = computed(() => resolveOrganizeScope(false));
const _offlineScopeResolution = computed(() => resolveOrganizeScope(true));

export function aiScopeResolution(): AiScopeResolution {
  return _aiScopeResolution();
}

export function aiTargetCount(): number {
  return _aiScopeResolution().items.length;
}

const _organizePlan = computed<OrganizePlan>(() =>
  analyzeOrganizePlan(
    _offlineScopeResolution().items,
    _sources().filter((s) => s.enabled),
    _userData(),
    _organizeOptions(),
    {
      duplicateChoices: _duplicateChoices(),
    },
  ),
);

export function organizePlan(): OrganizePlan {
  return _organizePlan();
}

function resolveRunnableProviders(
  all: readonly AiProviderInstance[],
  statuses: Readonly<Record<string, AiProviderProbeStatus>>,
  choice: AiProviderChoice,
): AiProviderInstance[] {
  return resolveExecutionOrder(all, statuses, choice).filter((inst) => {
    if (inst.kind !== "google") return true;
    const status = statuses[inst.id];
    return !googleConfigIssue(inst, all) && (status?.ready || status?.authStatus === "configured");
  });
}

const _aiConsentPlan = computed<AiExecutionConsentPlan>(() => {
  const all = _aiProviderInstances();
  const statuses = _aiProviderStatuses();
  const choice = _aiProviderChoice();
  const runnable = resolveRunnableProviders(all, statuses, choice);
  const displayProvider =
    runnable[0] ?? resolveExecutionOrder(all, statuses, choice)[0];

  return buildAiConsentPlan({
    scope: _aiScope(),
    hasActiveLibraryFilter: _hasActiveLibraryFilter(),
    scopeResolution: _aiScopeResolution(),
    fetchSiteInfo: _aiFetchSiteInfo(),
    choice,
    runnableCandidates: runnable,
    displayProvider,
    statuses,
    allowFallback: _aiAllowFallback(),
    authorizedFallbackIds: _aiAuthorizedFallbackIds(),
  });
});

export function aiConsentPlan(): AiExecutionConsentPlan {
  return _aiConsentPlan();
}

const _offlineConsentPlan = computed<AiExecutionConsentPlan>(() =>
  buildOfflineConsentPlan({
    scope: _aiScope(),
    hasActiveLibraryFilter: _hasActiveLibraryFilter(),
    scopeResolution: _offlineScopeResolution(),
  }),
);

export function offlineConsentPlan(): AiExecutionConsentPlan {
  return _offlineConsentPlan();
}

const _quickResults = computed<SearchHit[]>(() => {
  const qText = _quickQuery().trim();
  if (qText) {
    return search(_searchIndex(), qText, {
      limit: 30,
      now: _lastSyncedAt() ?? Date.now(),
    });
  }

  const allItems = _items();
  const recentOrder = _recentOpenedIds();
  const byId = new Map(allItems.map((i) => [i.id, i]));
  const picked: LibraryItem[] = [];
  const seen = new Set<string>();

  for (const id of recentOrder) {
    const found = byId.get(id);
    if (found && !seen.has(id)) {
      seen.add(id);
      picked.push(found);
    }
  }

  const byLastUsed = [...allItems].sort(
    (a, b) =>
      (b.dateLastUsed ?? b.dateAdded) - (a.dateLastUsed ?? a.dateAdded),
  );
  for (const item of byLastUsed) {
    if (picked.length >= 16) break;
    if (!seen.has(item.id)) {
      seen.add(item.id);
      picked.push(item);
    }
  }

  return picked.map((item) => ({
    item,
    score: 0,
    titleRanges: [],
    urlRanges: [],
  }));
});

export function quickResults(): SearchHit[] {
  return _quickResults();
}

const _selectedItem = computed<LibraryItem | undefined>(() => {
  const list = _results();
  const currentId = _selectedId();
  if (currentId) {
    const match = list.find((h) => h.item.id === currentId);
    if (match) return match.item;
  }
  return list[0]?.item;
});

export function selectedItem(): LibraryItem | undefined {
  return _selectedItem();
}

export function exportDialogOpen(): boolean {
  return _exportDialogOpen();
}

export function exportScopeMode(): ExportScopeMode {
  return _exportScopeMode();
}

export function exportSelectedSourceId(): string | null {
  const enabled = _sources().filter((s) => s.enabled);
  const selected = _exportSelectedSourceId();
  if (selected && enabled.some((s) => s.id === selected)) return selected;
  return enabled[0]?.id ?? null;
}

export function exportIncludeTags(): boolean {
  return _exportIncludeTags();
}

export function exportIncludeNotes(): boolean {
  return _exportIncludeNotes();
}

export function exportError(): string | null {
  return _exportError();
}

const _exportPlan = computed<ExportPlan>(() =>
  resolveExportPlan({
    mode: _exportScopeMode(),
    sourceId: exportSelectedSourceId(),
    allVisibleItems: _items(),
    currentItems: _results().map((h) => h.item),
    sources: _sources(),
    activeSourceFilter: sourceFilter(),
    activeQuery: _query(),
    activeView: _activeView(),
    fields: {
      includeTags: _exportIncludeTags(),
      includeNotes: _exportIncludeNotes(),
    },
  }),
);

export function exportPlan(): ExportPlan {
  return _exportPlan();
}

export function sourceById(id: string): Source | undefined {
  return _sources().find((s) => s.id === id);
}

export function formatSourceLabel(sourceId: string): string {
  const src = sourceById(sourceId);
  if (!src) return sourceId;
  if (src.origin === "x") return src.name;
  const meta = getBrowserMeta(src.browser);
  const browserPrefix = src.channel ?? meta.shortLabel;
  const { title } = resolveSourceTitle(src, _sourceAliases()[sourceId], t("sources.unnamed"));
  return `${browserPrefix}·${title}`;
}

function schedulePersistAliases(): void {
  if (_persistAliasesTimer !== undefined) {
    clearTimeout(_persistAliasesTimer);
  }
  _persistAliasesTimer = setTimeout(() => {
    _persistAliasesTimer = undefined;
    void saveSourceAliases(untracked(() => _sourceAliases()));
  }, 200) as unknown as number;
}

export function setSourceAlias(sourceId: string, rawAlias: string): void {
  const trimmed = rawAlias.trim();
  batch(() => {
    _sourceAliases.update((prev) => {
      const next = { ...prev };
      if (trimmed) next[sourceId] = trimmed;
      else delete next[sourceId];
      return next;
    });
    _sources.update((list) =>
      list.map((s) =>
        s.id === sourceId ? { ...s, alias: trimmed || undefined } : s,
      ),
    );
  });
  schedulePersistAliases();
  showToast(
    trimmed
      ? t("toast.aliasSaved", { name: trimmed })
      : t("toast.aliasReset"),
  );
}

export function formatDistinctSourceLabel(sourceId: string): string {
  const src = sourceById(sourceId);
  if (!src) return sourceId;
  const base = formatSourceLabel(sourceId);
  const enabled = _sources().filter((s) => s.enabled);
  const shared = enabled.some(
    (other) => other.id !== src.id && formatSourceLabel(other.id) === base,
  );
  if (!shared) return base;
  const detail = src.account?.split("@")[0] || src.profileDir;
  return `${base} · ${detail}`;
}

/** Show the actual launch destination, without implying that a browser-only request selects an account. */
export function formatLaunchTarget(sourceId: string | undefined): string {
  const src = sourceId ? sourceById(sourceId) : undefined;
  const capability = launchCapability(src);
  if (!src || capability === "default") return t("inspector.openDefaultBrowser");
  if (capability === "profile") return formatDistinctSourceLabel(src.id);
  return src.channel ?? getBrowserMeta(src.browser).shortLabel;
}

export function clearToast(): void {
  if (_toastTimer !== undefined) {
    clearTimeout(_toastTimer);
    _toastTimer = undefined;
  }
  _toast.set(null);
}

function clearTransientToast(): void {
  const current = untracked(() => _toast());
  if (current && !current.action) {
    clearToast();
  }
}

export function showToast(
  message: string,
  options?: { action?: ToastAction; durationMs?: number },
): void {
  _toast.set({ message, action: options?.action });
  if (_toastTimer !== undefined) {
    clearTimeout(_toastTimer);
  }
  const duration = options?.durationMs ?? (options?.action ? 8000 : 2600);
  _toastTimer = setTimeout(() => {
    _toast.set(null);
    _toastTimer = undefined;
  }, duration);
}

function clearHiddenFlag(
  prev: UserData,
  ids: readonly string[],
): { next: UserData; restoredCount: number } {
  const next: UserData = { ...prev };
  let restoredCount = 0;
  for (const id of ids) {
    const entry = next[id];
    if (!entry?.hidden) continue;
    const { hidden: _removed, ...rest } = entry;
    if (Object.keys(rest).length === 0) delete next[id];
    else next[id] = rest;
    restoredCount += 1;
  }
  return { next, restoredCount };
}

function clearPersistTimer(): void {
  if (_persistTimer !== undefined) {
    clearTimeout(_persistTimer);
    _persistTimer = undefined;
  }
}

async function runPersistLoop(showSavedToast: boolean): Promise<PersistResult> {
  let lastResult: PersistResult = { ok: true, path: "" };

  while (true) {
    const targetRevision = _userDataRevision;
    const hadError = untracked(() => _saveError() !== null);
    if (targetRevision <= _lastSavedRevision && !hadError) {
      if (untracked(() => _saveState()) !== "idle") {
        _saveState.set("saved");
      }
      return lastResult;
    }

    const snapshot = cloneUserData(untracked(() => _userData()));
    _saveState.set("saving");

    const res = await saveUserDataResult(snapshot);
    lastResult = res;

    if (!res.ok) {
      _pendingSuccessToast = null;
      batch(() => {
        _saveState.set("error");
        _saveError.set(res.error);
      });
      showToast(
        t("toast.saveFailed", { reason: describePersistenceError(res.error) }),
      );
      return res;
    }

    _lastSavedRevision = Math.max(_lastSavedRevision, targetRevision);
    const savedAt = Date.now();
    batch(() => {
      _unsavedItemRevisions.update((prev) => {
        const next: Record<string, number> = {};
        for (const [id, rev] of Object.entries(prev)) {
          if (rev > _lastSavedRevision) next[id] = rev;
        }
        return next;
      });
      _lastSavedAt.set(savedAt);
      if (_userDataRevision <= _lastSavedRevision) {
        _saveState.set("saved");
        _saveError.set(null);
      }
    });

    if (_userDataRevision > _lastSavedRevision) {
      // Newer edits arrived while writing; immediately persist the latest state.
      clearPersistTimer();
      continue;
    }

    const pendingToast = _pendingSuccessToast;
    _pendingSuccessToast = null;
    if (showSavedToast) {
      showToast(t("toast.changesSaved"));
    } else if (pendingToast && pendingToast.revision <= _lastSavedRevision) {
      showToast(pendingToast.message());
    }
    return res;
  }
}

/**
 * Flushes any pending or previously failed normal-edit writes to `library.json` immediately.
 * Serializes concurrent writes so disk state always matches the latest committed revision.
 */
export async function flushUserDataSave(options?: {
  showSavedToast?: boolean;
}): Promise<PersistResult> {
  if (untracked(() => _batchApplying())) {
    return new Promise((resolve) => {
      deferredEdits.push(() => resolve(flushUserDataSave(options)));
    });
  }
  clearPersistTimer();
  const showSavedToast = options?.showSavedToast ?? false;

  while (_persistInFlight) {
    const first = await _persistInFlight;
    const needsAnother =
      _userDataRevision > _lastSavedRevision ||
      untracked(() => _saveError() !== null);
    if (!needsAnother) return first;
  }

  const promise = runPersistLoop(showSavedToast);
  _persistInFlight = promise;
  try {
    return await promise;
  } finally {
    if (_persistInFlight === promise) {
      _persistInFlight = null;
    }
  }
}

/**
 * Direct retry entry for failed star/note/tag/title edits.
 */
export async function retrySaveUserData(): Promise<PersistResult> {
  return flushUserDataSave({ showSavedToast: true });
}

function schedulePersist(options?: {
  immediate?: boolean;
  itemIds?: readonly string[];
  successToast?: () => string;
}): void {
  _userDataRevision += 1;
  const rev = _userDataRevision;

  if (options?.itemIds && options.itemIds.length > 0) {
    _unsavedItemRevisions.update((prev) => {
      const next = { ...prev };
      for (const id of options.itemIds!) {
        next[id] = rev;
      }
      return next;
    });
  }

  if (options?.successToast) {
    _pendingSuccessToast = { revision: rev, message: options.successToast };
  }

  if (untracked(() => _saveState()) !== "saving") {
    _saveState.set(untracked(() => _saveError() !== null) ? "error" : "pending");
  }

  if (options?.immediate) {
    void flushUserDataSave();
    return;
  }

  clearPersistTimer();
  _persistTimer = setTimeout(() => {
    _persistTimer = undefined;
    void flushUserDataSave();
  }, _persistDebounceMs) as unknown as number;
}

function updateItemMeta(
  id: string,
  updater: (prev: UserItemMeta) => UserItemMeta,
  options?: { immediate?: boolean; successToast?: () => string },
): void {
  if (untracked(() => _batchApplying())) {
    deferredEdits.push(() => updateItemMeta(id, updater, options));
    return;
  }
  _userData.update((prev) => {
    const curr = prev[id] ?? {};
    return {
      ...prev,
      [id]: updater(curr),
    };
  });
  schedulePersist({
    immediate: options?.immediate,
    itemIds: [id],
    successToast: options?.successToast,
  });
}

export function setQuery(value: string): void {
  batch(() => {
    _query.set(value);
    _aiScopeOverride.set(null);
    _aiConfirmOpen.set(false);
  });
}

export function setQuickQuery(value: string): void {
  _quickQuery.set(value);
}

export function sourceFilter(): string | null {
  return _effectiveSourceFilter();
}

export function setSourceFilter(id: string | null): void {
  const changed = untracked(() => _sourceFilter()) !== id;
  batch(() => {
    _sourceFilter.set(id);
    _selectedOccurrence.set(null);
    _aiScopeOverride.set(null);
    _aiConfirmOpen.set(false);
    if (changed) clearTransientToast();
  });
}

export function setActiveView(view: ActiveView): void {
  const changed =
    untracked(() => _activeView()) !== view ||
    untracked(() => _activePage()) !== "library";
  batch(() => {
    if (view === "x" && !xSources().some(s => s.id === sourceFilter())) setSourceFilter(null);
    if (view === "all" && _activeView() === "x") setSourceFilter(null);
    _activeView.set(view);
    _activePage.set("library");
    _aiScopeOverride.set(null);
    _aiConfirmOpen.set(false);
    if (changed) clearTransientToast();
  });
}

export function filterByTag(tag: string): void {
  if (_activeView() === "x") {
    setQuery(`tag:"${tag.replace(/"/g, "")}"`);
  } else {
    setActiveView(`tag:${tag}`);
  }
}

export function firstSyncNotice(): FirstSyncNotice | null {
  return _firstSyncNotice();
}

export function dismissFirstSyncNotice(): void {
  _firstSyncNotice.set(null);
}

export function addSourceOpen(): boolean {
  return _addSourceOpen();
}

export function installBrowser(): InstallBrowserChoice {
  return _installBrowser();
}

export function installChecks(): ExtensionInstallChecks {
  return _installChecks();
}

export function extensionConnection(): ExtensionConnectionState | null {
  return _extensionConnection();
}

export function onboardingSession(): OnboardingSession {
  return _onboardingSession();
}

export const browserInstallGuide = computed<BrowserInstallGuide>(() =>
  getBrowserInstallGuide(_installBrowser()),
);

export const installProgress = computed<InstallProgressState>(() => {
  const allSources = _sources();
  const extIds = new Set<string>();
  const importedIds = new Set<string>();
  for (const s of allSources) {
    if (s.origin === "extension") extIds.add(s.id);
    else if (s.origin === "imported") importedIds.add(s.id);
  }
  let extBookmarkCount = 0;
  let importedBookmarkCount = 0;
  for (const bm of _rawBookmarks()) {
    if (extIds.has(bm.sourceId)) extBookmarkCount += 1;
    else if (importedIds.has(bm.sourceId)) importedBookmarkCount += 1;
  }

  return computeInstallProgress({
    browser: _installBrowser(),
    bridgeRunning: _bridgeStatus() === "ready",
    extensionDir: _extensionDir(),
    checks: _installChecks(),
    connection: _extensionConnection(),
    extensionSourceCount: extIds.size,
    extensionBookmarkCount: extBookmarkCount,
    importedBookmarkCount,
    now: _installClockTick(),
    awaitingSince: _installAwaitingSince(),
  });
});

function persistOnboarding(next: OnboardingSession): void {
  _onboardingSession.set(next);
  void saveOnboardingSession(next);
}

function recordStuckPoint(step: StuckPointStep, reason: string, now = Date.now()): void {
  const next = recordOnboardingStuckPoint(untracked(() => _onboardingSession()), step, reason, now);
  if (next !== untracked(() => _onboardingSession())) {
    persistOnboarding(next);
  }
}

function resolveStuckPoint(
  step: StuckPointStep,
  recovery: RecoveryMethod,
  now = Date.now(),
): void {
  const next = resolveOnboardingStuckPoint(
    untracked(() => _onboardingSession()),
    step,
    recovery,
    now,
  );
  if (next !== untracked(() => _onboardingSession())) {
    persistOnboarding(next);
  }
}

function markOnboardingStarted(browser?: InstallBrowserChoice, now = Date.now()): void {
  const prev = untracked(() => _onboardingSession());
  const next = startOnboardingSession(prev, now, browser);
  if (next !== prev) {
    persistOnboarding(next);
  }
}

function markOnboardingCompleted(method: "extension" | "file-import", now = Date.now()): void {
  const prev = untracked(() => _onboardingSession());
  if (prev.completedAt !== null && prev.completionMethod === "extension") return;
  if (prev.completedAt !== null && method === "file-import") return;
  const next = completeOnboardingSession(prev, method, now);
  persistOnboarding(next);
}

export function setInstallBrowser(choice: InstallBrowserChoice): void {
  const now = Date.now();
  _installBrowser.set(choice);
  _installChecks.update((prev) => ({
    ...prev,
    copyUrl: { status: "idle" },
  }));
  markOnboardingStarted(choice, now);
  if (choice === "other") {
    recordStuckPoint("unverified_browser", "browser_unverified", now);
  } else {
    resolveStuckPoint("unverified_browser", "switch_browser", now);
  }
}

export function setAddSourceOpen(open: boolean): void {
  _addSourceOpen.set(open);
}

export function openAddSourceFlow(): void {
  const changed = untracked(() => _activePage()) !== "sources";
  batch(() => {
    _firstSyncNotice.set(null);
    _addSourceOpen.set(true);
    _activePage.set("sources");
    if (changed) clearTransientToast();
  });
}

export function startSearchingFromNotice(): void {
  const changed =
    untracked(() => _activePage()) !== "library" ||
    untracked(() => _activeView()) !== "all";
  batch(() => {
    _firstSyncNotice.set(null);
    _activePage.set("library");
    _activeView.set("all");
    if (changed) clearTransientToast();
  });
  requestSearchFocus();
}

export function setActivePage(page: AppPage): void {
  const changed = untracked(() => _activePage()) !== page;
  batch(() => {
    if (page !== "sources") {
      _addSourceOpen.set(false);
    }
    if (page === "organize") {
      // Entering Organize from a filtered library defaults to current results;
      // opening the full library always requires explicit selection.
      _aiScopeOverride.set(null);
    }
    _aiConfirmOpen.set(false);
    _activePage.set(page);
    if (changed) clearTransientToast();
  });
}

export function setSortBy(field: SortField): void {
  _sortBy.set(field);
}

export function setSelectedId(id: string | null): void {
  batch(() => {
    if (id !== _selectedOccurrence()?.itemId) {
      _selectedOccurrence.set(null);
    }
    _selectedId.set(id);
  });
}

export function selectedOccurrenceFor(itemId: string): OccurrenceRef | null {
  const current = _selectedOccurrence();
  return current && current.itemId === itemId ? current.occurrence : null;
}

export function setSelectedOccurrence(
  itemId: string,
  occurrence: OccurrenceRef | null,
): void {
  _selectedOccurrence.set(
    occurrence
      ? {
          itemId,
          occurrence: {
            sourceId: occurrence.sourceId,
            guid: occurrence.guid,
          },
        }
      : null,
  );
}

/**
 * Resolves the active original occurrence and verbatim URL for a library bookmark
 * using the current source filter, `in:` search filter, explicit occurrence selection, and query terms.
 */
export function resolveLibraryItem(
  item: LibraryItem,
  overrides: ResolveOccurrenceOptions = {},
): ResolvedOccurrence {
  return resolveItemOccurrence(item, {
    sourceId: "sourceId" in overrides ? overrides.sourceId : sourceFilter(),
    allowedSourceIds:
      "allowedSourceIds" in overrides
        ? overrides.allowedSourceIds
        : _queryAllowedSourceIds(),
    occurrence:
      "occurrence" in overrides
        ? overrides.occurrence
        : selectedOccurrenceFor(item.id),
    fallbackSourceId: overrides.fallbackSourceId,
    fallbackOccurrence: overrides.fallbackOccurrence,
    queryTerms:
      "queryTerms" in overrides ? overrides.queryTerms : _parsedQuery().terms,
  });
}

/**
 * Resolves the active original occurrence and verbatim URL for a bookmark inside Quick Search
 * (global across sources unless narrowed by `in:` syntax or explicit variant choice).
 */
export function resolveQuickItem(
  item: LibraryItem,
  overrides: ResolveOccurrenceOptions = {},
): ResolvedOccurrence {
  return resolveItemOccurrence(item, {
    sourceId: "sourceId" in overrides ? overrides.sourceId : null,
    allowedSourceIds:
      "allowedSourceIds" in overrides
        ? overrides.allowedSourceIds
        : _quickAllowedSourceIds(),
    occurrence: "occurrence" in overrides ? overrides.occurrence : null,
    fallbackSourceId: overrides.fallbackSourceId,
    fallbackOccurrence: overrides.fallbackOccurrence,
    queryTerms:
      "queryTerms" in overrides
        ? overrides.queryTerms
        : _parsedQuickQuery().terms,
  });
}

export function setMainOpen(open: boolean): void {
  _mainOpen.set(open);
}

/**
 * Reopens the main window if closed, or restores & focuses it if minimized/hidden behind other apps.
 */
export function showMainWindow(page?: AppPage): void {
  const changed = Boolean(page) && untracked(() => _activePage()) !== page;
  batch(() => {
    if (page) {
      if (page === "organize") {
        _aiScopeOverride.set(null);
      }
      _aiConfirmOpen.set(false);
      _activePage.set(page);
      if (changed) clearTransientToast();
    }
    _mainOpen.set(true);
  });
  try {
    const win = Window.get("main");
    if (win) {
      win.show();
      win.restore();
      win.focus();
    }
  } catch {
    // Ignore when window is still mounting or off desktops
  }
}

export function setQuickOpen(open: boolean): void {
  batch(() => {
    _quickOpen.set(open);
    if (open) {
      _quickQuery.set("");
    } else if (untracked(_launchDialog)?.surface === "quick") {
      _launchDialog.set(null);
    }
  });
}

export function toggleQuickOpen(): void {
  setQuickOpen(!_quickOpen());
}

export function requestSearchFocus(): void {
  showMainWindow("library");
  _searchFocusTick.update((n) => n + 1);
}

export function moveSelection(delta: number): void {
  const list = _results();
  if (list.length === 0) return;
  const currentId = _selectedItem()?.id ?? null;
  const idx = currentId ? list.findIndex((h) => h.item.id === currentId) : -1;
  const nextIdx =
    idx === -1
      ? 0
      : Math.max(0, Math.min(list.length - 1, idx + delta));
  const nextId = list[nextIdx]!.item.id;
  batch(() => {
    setSelectedId(nextId);
    _selectionScrollTick.update((n) => n + 1);
  });
}

export async function setSourceEnabled(
  sourceId: string,
  nextEnabled: boolean,
): Promise<boolean> {
  const current = untracked(() => _sources()).find((s) => s.id === sourceId);
  if (!current) return false;
  const prevEnabled = current.enabled;
  if (nextEnabled === prevEnabled) {
    _sourceToggleErrors.update((prev) => {
      if (!(sourceId in prev)) return prev;
      const next = { ...prev };
      delete next[sourceId];
      return next;
    });
    return true;
  }

  const hadPrevPref = Object.prototype.hasOwnProperty.call(_sourcePrefs, sourceId);
  const prevPrefValue = _sourcePrefs[sourceId];
  const prevFilter = untracked(() => _sourceFilter());
  const seq = (_sourceToggleSeq.get(sourceId) ?? 0) + 1;
  _sourceToggleSeq.set(sourceId, seq);

  _sourcePrefs = { ..._sourcePrefs, [sourceId]: nextEnabled };
  batch(() => {
    if (!nextEnabled && prevFilter === sourceId) setSourceFilter(null);
    _sources.update((list) =>
      list.map((s) => {
        if (s.id !== sourceId) return s;
        const currentRaw = untracked(
          () => _countSummary().bySource[sourceId]?.rawCount,
        );
        return {
          ...s,
          enabled: nextEnabled,
          lastRawCount: currentRaw ?? s.lastRawCount,
        };
      }),
    );
    _sourceToggleErrors.update((prev) => {
      if (!(sourceId in prev)) return prev;
      const next = { ...prev };
      delete next[sourceId];
      return next;
    });
  });
  schedulePersistBridgeCounts();
  if (xAssistant.bindings()[sourceId] && !nextEnabled) xAssistant.configure(sourceId);

  const runWrite = async (): Promise<boolean> => {
    const res = await saveSourcePrefs({ ..._sourcePrefs });
    if (res.ok) return true;

    const reason =
      res.error === "no-data-dir"
        ? t("sources.noDataDir")
        : (res.error || t("sources.unknownError"));
    if ((_sourceToggleSeq.get(sourceId) ?? 0) === seq) {
      if (hadPrevPref && prevPrefValue !== undefined) {
        _sourcePrefs = { ..._sourcePrefs, [sourceId]: prevPrefValue };
      } else {
        const next = { ..._sourcePrefs };
        delete next[sourceId];
        _sourcePrefs = next;
      }
      batch(() => {
        _sources.update((list) =>
          list.map((s) => (s.id === sourceId ? { ...s, enabled: prevEnabled } : s)),
        );
        if (!nextEnabled && prevFilter === sourceId && untracked(() => _sourceFilter()) === null) {
          setSourceFilter(prevFilter);
        }
        _sourceToggleErrors.update((prev) => ({
          ...prev,
          [sourceId]: res.error || "unknown",
        }));
      });
      schedulePersistBridgeCounts();
      showToast(t("sources.toggleFailed", { reason }));
    }
    return false;
  };

  const resultPromise = _sourcePrefsWriteQueue.then(runWrite, runWrite);
  _sourcePrefsWriteQueue = resultPromise.then(() => undefined, () => undefined);
  return await resultPromise;
}

export function toggleSource(sourceId: string): Promise<boolean> {
  const current = untracked(() => _sources()).find((s) => s.id === sourceId);
  if (!current) return Promise.resolve(false);
  return setSourceEnabled(sourceId, !current.enabled);
}

export function toggleStar(id: string): void {
  if (untracked(() => _batchApplying())) {
    deferredEdits.push(() => toggleStar(id));
    return;
  }
  const item = findAnyItem(id);
  const next = !(item?.starred ?? false);
  updateItemMeta(
    id,
    (prev) => ({ ...prev, starred: next }),
    {
      immediate: true,
      successToast: () => (next ? t("toast.starred") : t("toast.unstarred")),
    },
  );
}

export function setTags(id: string, tags: string[]): void {
  const cleaned = Array.from(
    new Set(tags.map((t) => t.trim().replace(/^#/, "")).filter((t) => t.length > 0)),
  );
  updateItemMeta(id, (prev) => ({ ...prev, tags: cleaned }), {
    immediate: true,
  });
}

export function addTag(id: string, rawTag: string): void {
  if (untracked(() => _batchApplying())) {
    deferredEdits.push(() => addTag(id, rawTag));
    return;
  }
  const tag = rawTag.trim().replace(/^#/, "");
  if (!tag) return;
  const current = findAnyItem(id)?.tags ?? [];
  if (current.includes(tag)) return;
  setTags(id, [...current, tag]);
}

export function removeTag(id: string, tag: string): void {
  if (untracked(() => _batchApplying())) {
    deferredEdits.push(() => removeTag(id, tag));
    return;
  }
  const current = findAnyItem(id)?.tags ?? [];
  setTags(
    id,
    current.filter((t) => t !== tag),
  );
}

/**
 * Removes a tag across every bookmark in the library (used by TagsPage).
 */
export function deleteTagGlobal(rawTag: string): number {
  const target = rawTag.trim().toLowerCase();
  if (!target) return 0;
  const allItems = untracked(() => _items());
  const touchedIds: string[] = [];

  _userData.update((prev) => {
    const next: UserData = { ...prev };
    for (const item of allItems) {
      if (!item.tags.some((t) => t.toLowerCase() === target)) continue;
      const filtered = item.tags.filter((t) => t.toLowerCase() !== target);
      next[item.id] = { ...(next[item.id] ?? {}), tags: filtered };
      touchedIds.push(item.id);
    }
    return next;
  });

  if (touchedIds.length > 0) {
    const currView = untracked(() => _activeView());
    if (
      currView.startsWith("tag:") &&
      currView.slice("tag:".length).toLowerCase() === target
    ) {
      _activeView.set("all");
    }
    schedulePersist({
      immediate: true,
      itemIds: touchedIds,
      successToast: () =>
        t("toast.tagRemoved", { count: touchedIds.length, tag: rawTag }),
    });
  }
  return touchedIds.length;
}

/**
 * Renames, categorizes (e.g. `ChatGPT` -> `AI/ChatGPT`), or merges a tag globally across all bookmarks.
 */
export function renameTagGlobal(oldTag: string, newTag: string): number {
  const allItems = untracked(() => _items());
  const prevData = untracked(() => _userData());
  const res = renameTagInUserData(allItems, prevData, oldTag, newTag);
  if (res.touched === 0) return 0;

  const touchedIds = Object.keys(res.nextUserData).filter(
    (id) => res.nextUserData[id] !== prevData[id],
  );
  batch(() => {
    _userData.set(res.nextUserData);
    const currView = untracked(() => _activeView());
    if (
      currView.startsWith("tag:") &&
      currView.slice("tag:".length).toLowerCase() === oldTag.trim().toLowerCase()
    ) {
      _activeView.set(`tag:${res.normalizedNewTag}`);
    }
  });
  schedulePersist({
    immediate: true,
    itemIds: touchedIds,
    successToast: () =>
      res.merged
        ? t("toast.merged", { old: oldTag, next: res.normalizedNewTag, count: res.touched })
        : t("toast.renamed", { old: oldTag, next: res.normalizedNewTag, count: res.touched }),
  });
  return res.touched;
}

/**
 * Renames an entire 1st-level directory (`oldPrimary` -> `newPrimary`) across all matching bookmarks.
 */
export function renameTagGroupGlobal(
  oldPrimary: string,
  newPrimary: string,
): number {
  const allItems = untracked(() => _items());
  const prevData = untracked(() => _userData());
  const res = renameTagGroupInUserData(allItems, prevData, oldPrimary, newPrimary);
  if (res.touched === 0) return 0;

  const touchedIds = Object.keys(res.nextUserData).filter(
    (id) => res.nextUserData[id] !== prevData[id],
  );
  batch(() => {
    _userData.set(res.nextUserData);
    const currView = untracked(() => _activeView());
    if (
      currView.startsWith("tag-group:") &&
      currView.slice("tag-group:".length).toLowerCase() ===
        oldPrimary.trim().toLowerCase()
    ) {
      _activeView.set(`tag-group:${res.normalizedPrimary}`);
    }
  });
  schedulePersist({
    immediate: true,
    itemIds: touchedIds,
    successToast: () =>
      t("toast.groupRenamed", {
        old: oldPrimary,
        next: res.normalizedPrimary,
        count: res.touched,
      }),
  });
  return res.touched;
}

export function setNote(id: string, note: string): void {
  // Note belongs 100% to the user — never touch AI summary or lock flags.
  updateItemMeta(id, (prev) => {
    const trimmed = note;
    return {
      ...prev,
      note: trimmed,
    };
  });
}

export function setManualSummary(
  id: string,
  summary: string,
  opts?: { postHash?: string },
): void {
  const clean = summary.replace(/[\r\n]+/g, " ").trim();
  const postHash = opts?.postHash;
  updateItemMeta(
    id,
    (prev) => {
      const next: UserItemMeta = { ...prev };
      // Cleanly migrate any legacy `[AI摘要]` line out of `note` without losing private lines.
      if (hasAiSummaryLine(next.note)) {
        next.note = stripAiSummaryLines(next.note);
      }
      if (postHash) {
        next.xSummaries = { ...next.xSummaries, [postHash]: clean };
        next.xManualSummaryHashes = [
          ...new Set([...(next.xManualSummaryHashes ?? []), postHash]),
        ];
      } else {
        next.summary = clean;
        next.summaryManual = true;
      }
      return next;
    },
    { immediate: true },
  );
}

export function unlockSummary(
  id: string,
  opts?: { postHash?: string },
): void {
  const postHash = opts?.postHash;
  updateItemMeta(
    id,
    (prev) => {
      const next: UserItemMeta = { ...prev };
      if (postHash) {
        if (next.xManualSummaryHashes) {
          const filtered = next.xManualSummaryHashes.filter((h) => h !== postHash);
          if (filtered.length > 0) next.xManualSummaryHashes = filtered;
          else delete next.xManualSummaryHashes;
        }
      } else {
        delete next.summaryManual;
      }
      return next;
    },
    { immediate: true },
  );
}

export function isItemSummaryManual(id: string, postHash?: string): boolean {
  const meta = _userData()[id];
  if (!meta) return false;
  return postHash
    ? Boolean(meta.xManualSummaryHashes?.includes(postHash))
    : Boolean(meta.summaryManual);
}

export function isItemTitleManual(id: string, postHash?: string): boolean {
  const meta = _userData()[id];
  if (!meta) return false;
  return postHash
    ? Boolean(meta.xManualTitleHashes?.includes(postHash))
    : Boolean(meta.titleManual);
}

export function setCustomTitle(
  id: string,
  title: string,
  opts?: { postHash?: string },
): void {
  const trimmed = title.trim();
  if (!trimmed) {
    resetCustomTitle(id, opts);
    return;
  }
  const postHash = opts?.postHash;
  updateItemMeta(
    id,
    (prev) => {
      if (postHash) {
        return {
          ...prev,
          xTitles: { ...prev.xTitles, [postHash]: trimmed },
          xManualTitleHashes: [
            ...new Set([...(prev.xManualTitleHashes ?? []), postHash]),
          ],
        };
      }
      return {
        ...prev,
        title: trimmed,
        titleManual: true,
      };
    },
    { immediate: true },
  );
}

export function resetCustomTitle(
  id: string,
  opts?: { postHash?: string },
): void {
  const postHash = opts?.postHash;
  updateItemMeta(
    id,
    (prev) => {
      const next = { ...prev };
      if (postHash) {
        if (next.xTitles) {
          const xTitles = { ...next.xTitles };
          delete xTitles[postHash];
          if (Object.keys(xTitles).length > 0) next.xTitles = xTitles;
          else delete next.xTitles;
        }
        if (next.xManualTitleHashes) {
          const filtered = next.xManualTitleHashes.filter((h) => h !== postHash);
          if (filtered.length > 0) next.xManualTitleHashes = filtered;
          else delete next.xManualTitleHashes;
        }
      } else {
        delete next.title;
        delete next.titleManual;
      }
      return next;
    },
    { immediate: true },
  );
}

export function hideItem(id: string): void {
  const target = untracked(() => _items().find((i) => i.id === id));
  const title = target?.title ?? "";
  const sourceCount = target
    ? new Set(target.occurrences.map((o) => o.sourceId)).size
    : 0;
  _lastHidden.set({ id, title, sourceCount });
  updateItemMeta(
    id,
    (prev) => ({ ...prev, hidden: true }),
    {
      immediate: true,
    },
  );
  if (_selectedId() === id) {
    setSelectedId(null);
  }
  const message =
    sourceCount >= 2
      ? t("toast.hiddenMulti", { title, count: sourceCount })
      : title
        ? t("toast.hiddenItem", { title })
        : t("toast.hidden");
  showToast(message, {
    durationMs: 8000,
    action: {
      label: t("actions.undo"),
      testID: "toast-undo-hide-btn",
      onPress: () => {
        undoLastHide();
      },
    },
  });
}

export function undoLastHide(): boolean {
  const last = untracked(() => _lastHidden());
  if (!last) return false;
  const { next, restoredCount } = clearHiddenFlag(
    untracked(() => _userData()),
    [last.id],
  );
  if (restoredCount === 0) {
    _lastHidden.set(null);
    return false;
  }
  batch(() => {
    _userData.set(next);
    _lastHidden.set(null);
    _selectedId.set(last.id);
  });
  schedulePersist({ immediate: true });
  showToast(t("toast.restoredItem", { title: last.title || last.id }));
  return true;
}

export function restoreItem(id: string): boolean {
  const target = untracked(() => _hiddenItems().find((i) => i.id === id));
  const { next, restoredCount } = clearHiddenFlag(
    untracked(() => _userData()),
    [id],
  );
  if (restoredCount === 0) return false;

  batch(() => {
    _userData.set(next);
    if (untracked(() => _lastHidden())?.id === id) _lastHidden.set(null);
    if (untracked(() => _selectedId()) === id) _selectedId.set(null);
  });
  schedulePersist({ immediate: true });
  showToast(t("toast.restoredItem", { title: target?.title ?? id }));
  return true;
}

export function restoreHiddenItems(ids?: readonly string[]): number {
  const targetIds =
    ids && ids.length > 0
      ? ids
      : untracked(() => _hiddenItems().map((i) => i.id));
  if (targetIds.length === 0) return 0;

  const { next, restoredCount } = clearHiddenFlag(
    untracked(() => _userData()),
    targetIds,
  );
  if (restoredCount === 0) return 0;

  const restoredSet = new Set(targetIds);
  batch(() => {
    _userData.set(next);
    const last = untracked(() => _lastHidden());
    if (last && restoredSet.has(last.id)) _lastHidden.set(null);
    const sel = untracked(() => _selectedId());
    if (sel && restoredSet.has(sel)) _selectedId.set(null);
  });
  schedulePersist({ immediate: true });
  showToast(t("toast.restoredBatch", { count: restoredCount }));
  return restoredCount;
}

export function setSyncIntervalSec(sec: number): void {
  _syncIntervalSec.set(Math.max(15, sec));
}

export function setNormalizeOption<K extends keyof NormalizeOptions>(
  key: K,
  value: NormalizeOptions[K],
): void {
  proposeNormalizeOptions({ [key]: value } as Partial<NormalizeOptions>);
}

export function proposeNormalizeOptions(
  patch: Partial<NormalizeOptions>,
): void {
  const current = untracked(() => _normalizeOptions());
  const base = untracked(() => _pendingNormalizeOptions()) ?? current;
  const candidate: NormalizeOptions = {
    ...base,
    ...patch,
    trackingParams: patch.trackingParams
      ? [...patch.trackingParams]
      : [...base.trackingParams],
  };
  if (normalizeOptionsEqual(current, candidate)) {
    batch(() => {
      _pendingNormalizeOptions.set(null);
      _dedupeConflictChoices.set({});
    });
    return;
  }
  batch(() => {
    _pendingNormalizeOptions.set(candidate);
    _dedupeConflictChoices.set({});
  });
}

export function setDedupeConflictChoice(
  conflictId: string,
  resolution: DedupeConflictResolution,
): void {
  _dedupeConflictChoices.update((prev) => ({
    ...prev,
    [conflictId]: resolution,
  }));
}

export function cancelNormalizeRuleChange(): void {
  batch(() => {
    _pendingNormalizeOptions.set(null);
    _dedupeConflictChoices.set({});
  });
}

export async function applyNormalizeRuleChange(): Promise<boolean> {
  const current = untracked(() => _normalizeOptions());
  const next = untracked(() => _pendingNormalizeOptions());
  if (!next || normalizeOptionsEqual(current, next)) {
    cancelNormalizeRuleChange();
    return false;
  }

  const prevUserData = untracked(() => _userData());
  const plan = planDedupeMigration(
    untracked(() => _rawBookmarks()),
    prevUserData,
    current,
    next,
  );
  const resolutions = untracked(() => _dedupeConflictChoices());
  const { nextUserData, resolvedConflictCount } = applyDedupeMigrationPlan(
    prevUserData,
    plan,
    resolutions,
  );

  let backupPath: string | null = null;
  try {
    const backupJson = exportBackupJson({
      sources: untracked(() => _sources()),
      userData: prevUserData,
      rules: [...DEFAULT_AUTO_TAG_RULES],
    });
    backupPath = await writeBackupFile(backupJson, {
      kind: "pre-restore",
      now: new Date(),
    });
  } catch {
    // Non-fatal in headless tests or restricted environments
  }

  const appliedAt = Date.now();
  const snapshot: DedupeRollbackSnapshot = {
    id: `dedupe-${appliedAt}-${fnv1aHex(JSON.stringify(next))}`,
    appliedAt,
    fromOptions: {
      ...current,
      trackingParams: [...current.trackingParams],
    },
    toOptions: {
      ...next,
      trackingParams: [...next.trackingParams],
    },
    prevUserData: cloneUserData(prevUserData),
    backupPath,
    summary: {
      splitCount: plan.summary.splitCount,
      mergeCount: plan.summary.mergeCount,
      autoMigratedCount: plan.summary.autoMigratedCount,
      conflictCount: plan.summary.conflictCount,
      resolvedConflictCount,
    },
  };

  _settingsDirtyBeforeInit = true;
  const nextHistory = [snapshot, ...untracked(() => _dedupeRollbackHistory())].slice(
    0,
    10,
  );
  batch(() => {
    _normalizeOptions.set(snapshot.toOptions);
    _userData.set(nextUserData);
    _dedupeRollbackHistory.set(nextHistory);
    _pendingNormalizeOptions.set(null);
    _dedupeConflictChoices.set({});
    _selectedId.set(null);
  });

  if (_persistTimer !== undefined) {
    clearTimeout(_persistTimer);
    _persistTimer = undefined;
  }
  await Promise.all([
    saveAppSettings({ normalizeOptions: snapshot.toOptions }),
    saveUserDataResult(nextUserData),
    saveDedupeRollbackHistory(nextHistory),
  ]);

  showToast(
    t("toast.dedupeApplied", {
      migrated: plan.summary.autoMigratedCount,
      resolved: resolvedConflictCount,
    }),
  );
  return true;
}

export async function rollbackNormalizeRuleChange(): Promise<boolean> {
  const history = untracked(() => _dedupeRollbackHistory());
  const latest = history[0];
  if (!latest) return false;

  const remaining = history.slice(1);
  const restored = cloneUserData(latest.prevUserData);
  _settingsDirtyBeforeInit = true;
  batch(() => {
    _normalizeOptions.set({
      ...latest.fromOptions,
      trackingParams: [...latest.fromOptions.trackingParams],
    });
    _userData.set(restored);
    _dedupeRollbackHistory.set(remaining);
    _pendingNormalizeOptions.set(null);
    _dedupeConflictChoices.set({});
    _selectedId.set(null);
  });

  if (_persistTimer !== undefined) {
    clearTimeout(_persistTimer);
    _persistTimer = undefined;
  }
  await Promise.all([
    saveAppSettings({ normalizeOptions: latest.fromOptions }),
    saveUserDataResult(restored),
    saveDedupeRollbackHistory(remaining),
  ]);

  showToast(t("toast.dedupeRolledBack"));
  return true;
}

export function setAppLocale(next: "zh-CN" | "en"): void {
  // A transient notification may describe a completed action in the previous language.
  if (next !== appLocale()) _toast.set(null);
  setLocale(next);
  void syncBridgeConfig();
}

export interface RefreshLibraryOptions {
  silent?: boolean;
  reason?: RefreshReason;
  dataDirOverride?: string | null;
  now?: number;
  discover?: typeof discoverSources;
  loadInjected?: (
    dataDirOverride?: string | null,
  ) => Promise<{
    sources: Source[];
    rawBookmarks: RawBookmark[];
    signature: string;
    pendingMigrations?: LegacyMigrationReview[];
    errors?: SourceLoadError[];
  }>;
  loadImported?: (
    dataDirOverride?: string | null,
  ) => Promise<{
    sources: Source[];
    rawBookmarks: RawBookmark[];
    errors?: SourceLoadError[];
  }>;
  readInjectedSig?: typeof readInjectedSignature;
}

const REFRESH_REASON_PRIORITY: Record<RefreshReason, number> = {
  background: 1,
  "extension-received": 2,
  startup: 3,
  manual: 4,
};

function mergeQueuedRefreshOptions(
  current: RefreshLibraryOptions,
  incoming: RefreshLibraryOptions,
): RefreshLibraryOptions {
  const curReason: RefreshReason = current.reason ?? "manual";
  const nextReason: RefreshReason = incoming.reason ?? "manual";
  const pickIncomingReason =
    REFRESH_REASON_PRIORITY[nextReason] >= REFRESH_REASON_PRIORITY[curReason];
  const mergedReason = pickIncomingReason ? nextReason : curReason;
  const mergedSilent =
    mergedReason === "manual"
      ? Boolean(
          (curReason === "manual" ? current.silent : true) &&
            (nextReason === "manual" ? incoming.silent : true),
        )
      : Boolean(current.silent && incoming.silent);

  return {
    ...current,
    ...incoming,
    reason: mergedReason,
    silent: mergedSilent,
  };
}

function jsonStructurallyEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function isAwaitingOnboardingFirstBatch(): boolean {
  return (
    untracked(() => _installAwaitingSince()) !== null &&
    !untracked(() => installProgress().firstBatchReceived)
  );
}

async function executeRefreshPass(
  options: RefreshLibraryOptions | undefined,
  epoch: number,
): Promise<boolean> {
  const reason: RefreshReason = options?.reason ?? "manual";
  const isBackgroundReason =
    reason === "background" || reason === "extension-received";
  const showRefreshingState =
    reason === "manual" || (reason === "startup" && !_hasCompletedInitialSync);

  if (showRefreshingState) {
    _syncStatus.set("syncing");
  }

  try {
    if (!_initializedUserData) {
      const loaded = await loadUserData(options?.dataDirOverride);
      if (epoch !== _storeEpoch) return false;
      _initializedUserData = true;
      if (Object.keys(loaded).length > 0) {
        _userData.update((prev) => ({ ...loaded, ...prev }));
      }
    }
    if (!_initializedSettings) {
      const loadedSettings = await loadAppSettings();
      if (epoch !== _storeEpoch) return false;
      _initializedSettings = true;
      if (!_settingsDirtyBeforeInit) {
        _normalizeOptions.set(loadedSettings.normalizeOptions);
      }
    }
    if (!_initializedDedupeRollback) {
      const loadedRollback = await loadDedupeRollbackHistory();
      if (epoch !== _storeEpoch) return false;
      _initializedDedupeRollback = true;
      if (loadedRollback.length > 0) {
        _dedupeRollbackHistory.update((prev) =>
          prev.length > 0 ? prev : loadedRollback,
        );
      }
    }
    if (!_initializedBackups) {
      _initializedBackups = true;
      void refreshBackupRecords();
    }
    if (!_initializedProviders) {
      const loaded = await loadAndMigrateProviderInstances({
        credentialManager: _credentialManager,
      });
      await xAssistant.load();
      if (epoch !== _storeEpoch) return false;
      _initializedProviders = true;
      batch(() => {
        _aiProviderInstances.set(loaded.instances);
        _credentialAvailability.set(loaded.availability);
        _credentialRevision.update((n) => n + 1);
        if (loaded.instances.length > 0) {
          _selectedProviderId.set(loaded.instances[0]!.id);
        }
      });
      if (loaded.failedMigrations.length > 0) {
        showToast(
          t("toast.keysMigrationFailed", {
            count: loaded.failedMigrations.length,
          }),
        );
      } else if (loaded.migratedIds.length > 0) {
        showToast(
          t("toast.keysMigrated", { count: loaded.migratedIds.length }),
        );
      }
    }

    if (!_initializedOnboarding) {
      const loadedSession = await loadOnboardingSession();
      if (epoch !== _storeEpoch) return false;
      _initializedOnboarding = true;
      if (loadedSession) {
        _onboardingSession.set(loadedSession);
        _installBrowser.set(loadedSession.browser);
      }
    }
    if (!_initializedSourcePrefs) {
      const loadedPrefs = await loadSourcePrefs(options?.dataDirOverride);
      if (epoch !== _storeEpoch) return false;
      _initializedSourcePrefs = true;
      _sourcePrefs = { ...loadedPrefs, ..._sourcePrefs };
    }
    if (!_initializedSourceAliases) {
      const loadedAliases = await loadSourceAliases(options?.dataDirOverride);
      if (epoch !== _storeEpoch) return false;
      _initializedSourceAliases = true;
      if (Object.keys(loadedAliases).length > 0) {
        _sourceAliases.update((prev) => ({ ...loadedAliases, ...prev }));
      }
    }

    const prevSources = untracked(() => _sources());
    const prevRawBookmarks = untracked(() => _rawBookmarks());
    const prevDiscoveryErrors = untracked(() => _discoveryErrors());
    const prevSyncSummary = untracked(() => _syncSummary());
    const prevDisconnected = untracked(() => _disconnectedSources());
    const prevPendingMigrations = untracked(() => _pendingMigrations());
    const prevRecoveryPoints = untracked(() => _importRecoveryPoints());
    const prevExtConn = untracked(() => _extensionConnection());
    const prevRuntimeReport = untracked(() => _extensionRuntimeReport());

    const loadInjectedFn = options?.loadInjected ?? loadInjectedAccounts;
    const canReuseNonInjected =
      reason === "extension-received" &&
      _hasCompletedInitialSync &&
      !options?.discover &&
      !options?.loadImported;

    const now = options?.now ?? Date.now();
    let discoveredErrors: DiscoveryError[] = prevDiscoveryErrors;
    let discoveredLocalCount = 0;
    let injected: Awaited<ReturnType<typeof loadInjectedFn>>;
    let recoveryPoints = prevRecoveryPoints;
    let extConn: ExtensionConnectionState | null = prevExtConn;
    let disconnected: DisconnectedSourceRecord[] = prevDisconnected;
    let diskVer: string | null = null;
    let runtimeReport: ExtensionRuntimeReport | null = prevRuntimeReport;
    let reconciled: ReturnType<typeof reconcileSources>;

    if (canReuseNonInjected) {
      [injected, extConn, disconnected, diskVer, runtimeReport] = await Promise.all([
        loadInjectedFn(options?.dataDirOverride),
        readExtensionConnection(options?.dataDirOverride),
        loadDisconnectedSources(options?.dataDirOverride),
        readDiskExtensionVersion(options?.dataDirOverride),
        loadExtensionRuntimeReport(options?.dataDirOverride),
      ]);
      if (epoch !== _storeEpoch) return false;

      const prevInjectedSources = prevSources.filter(
        (s) => s.origin === "extension" || s.origin === "x",
      );
      const prevInjectedIds = new Set(prevInjectedSources.map((s) => s.id));
      const prevInjectedRaw = prevRawBookmarks.filter((b) =>
        prevInjectedIds.has(b.sourceId),
      );
      const prevNonInjectedSources = prevSources.filter(
        (s) => s.origin !== "extension" && s.origin !== "x",
      );
      const prevNonInjectedIds = new Set(prevNonInjectedSources.map((s) => s.id));
      const prevNonInjectedRaw = prevRawBookmarks.filter((b) =>
        prevNonInjectedIds.has(b.sourceId),
      );

      const injectedReconciled = reconcileSources({
        now,
        prevSources: prevInjectedSources,
        prevRawBookmarks: prevInjectedRaw,
        discoveredLocalSources: [],
        localReadResults: new Map(),
        discoveryErrors: [],
        injectedSources: injected.sources,
        injectedRawBookmarks: injected.rawBookmarks,
        injectedErrors: injected.errors ?? [],
        importedSources: [],
        importedRawBookmarks: [],
        importedErrors: [],
      });

      const combinedSources = [
        ...injectedReconciled.sources,
        ...prevNonInjectedSources,
      ];
      const combinedRaw = [
        ...injectedReconciled.rawBookmarks,
        ...prevNonInjectedRaw,
      ];
      const preservedUnmapped = (prevSyncSummary?.unmappedErrors ?? []).filter(
        (e) =>
          !e.sourceId?.startsWith("ext:") &&
          !e.path.includes("/injected/"),
      );
      const combinedUnmapped = [
        ...injectedReconciled.summary.unmappedErrors,
        ...preservedUnmapped,
      ];
      let succeededCount = 0;
      const failedSourceIds: string[] = [];
      for (const s of combinedSources) {
        if (s.syncStatus?.state === "error") failedSourceIds.push(s.id);
        else if (s.syncStatus?.state === "ok" || (s.lastSyncedAt ?? 0) > 0) {
          succeededCount += 1;
        }
      }
      const failedCount = failedSourceIds.length + combinedUnmapped.length;
      const overallStatus = deriveOverallSyncStatus(
        combinedSources,
        combinedUnmapped.length,
      );
      reconciled = {
        sources: combinedSources,
        rawBookmarks: combinedRaw,
        summary: {
          succeededCount,
          failedCount,
          failedSourceIds,
          unmappedErrors: combinedUnmapped,
          at: prevSyncSummary?.at ?? now,
        },
        overallStatus,
        anySucceeded: succeededCount > 0,
      };
    } else {
      const discoverFn = options?.discover ?? discoverSources;
      const loadImportedFn = options?.loadImported ?? loadImportedSources;
      let discovered: Awaited<ReturnType<typeof discoverFn>>;
      let imported: Awaited<ReturnType<typeof loadImportedFn>>;
      [discovered, injected, imported, recoveryPoints, extConn, disconnected, diskVer, runtimeReport] =
        await Promise.all([
          discoverFn(),
          loadInjectedFn(options?.dataDirOverride),
          loadImportedFn(options?.dataDirOverride),
          loadImportRecoveryPoints(options?.dataDirOverride),
          readExtensionConnection(options?.dataDirOverride),
          loadDisconnectedSources(options?.dataDirOverride),
          readDiskExtensionVersion(options?.dataDirOverride),
          loadExtensionRuntimeReport(options?.dataDirOverride),
        ]);
      if (epoch !== _storeEpoch) return false;

      discoveredErrors = discovered.errors;
      discoveredLocalCount = discovered.sources.length;
      const localReadResults = new Map<
        string,
        { ok: true; bookmarks: RawBookmark[] } | { ok: false; error: { code: string; message: string; at: number } }
      >();
      for (const s of discovered.sources) {
        try {
          const text = await fs.readFile(s.bookmarksPath, "utf8");
          localReadResults.set(s.id, { ok: true, bookmarks: parseBookmarksJson(text, s.id) });
        } catch (err) {
          localReadResults.set(s.id, {
            ok: false,
            error: normalizeSourceError(err, now, "E_READ_FAILED"),
          });
        }
      }
      if (epoch !== _storeEpoch) return false;

      reconciled = reconcileSources({
        now,
        prevSources,
        prevRawBookmarks,
        discoveredLocalSources: discovered.sources,
        localReadResults,
        discoveryErrors: discovered.errors,
        injectedSources: injected.sources,
        injectedRawBookmarks: injected.rawBookmarks,
        injectedErrors: injected.errors ?? [],
        importedSources: imported.sources,
        importedRawBookmarks: imported.rawBookmarks,
        importedErrors:
          "errors" in imported && Array.isArray(imported.errors)
            ? imported.errors
            : [],
        preserveUnchangedLocalTimestamps: isBackgroundReason,
      });
    }

    const aliasMap = untracked(() => _sourceAliases());
    const mergedSources = reconciled.sources
      .filter((s) =>
        s.origin !== "extension" ||
        !isPayloadDisconnected(s.id, s.browser, s.account, s.accountId, disconnected),
      )
      .map((s) => ({
        ...s,
        alias: aliasMap[s.id] || undefined,
        enabled: resolveSourceEnabled(s.id, _sourcePrefs, new Map([[s.id, s.enabled]])),
      }));
    const activeSourceIds = new Set(mergedSources.map((s) => s.id));
    const allRaw = reconciled.rawBookmarks.filter((b) => activeSourceIds.has(b.sourceId));
    const injectedSources = mergedSources.filter((s) => s.origin === "extension" || s.origin === "x");
    const overallStatus = deriveOverallSyncStatus(
      mergedSources,
      reconciled.summary.unmappedErrors.length,
    );

    _lastInjectedSignature = injected.signature;
    if (discoveredLocalCount > 0) {
      _waitingForPermission = false;
    }

    const sourcesChanged = !sourcesEqual(prevSources, mergedSources);
    const rawChanged = !rawBookmarksEqual(prevRawBookmarks, allRaw);
    const disconnectedChanged = !jsonStructurallyEqual(prevDisconnected, disconnected);
    const discoveryErrorsChanged = !jsonStructurallyEqual(prevDiscoveryErrors, discoveredErrors);
    const nextMigrations = injected.pendingMigrations ?? [];
    const migrationsChanged = !jsonStructurallyEqual(prevPendingMigrations, nextMigrations);
    const recoveryChanged = !jsonStructurallyEqual(prevRecoveryPoints, recoveryPoints);
    const summaryChanged =
      !prevSyncSummary ||
      prevSyncSummary.succeededCount !== reconciled.summary.succeededCount ||
      prevSyncSummary.failedCount !== reconciled.summary.failedCount ||
      !jsonStructurallyEqual(prevSyncSummary.failedSourceIds, reconciled.summary.failedSourceIds) ||
      !jsonStructurallyEqual(prevSyncSummary.unmappedErrors, reconciled.summary.unmappedErrors);
    const extConnChanged = !jsonStructurallyEqual(prevExtConn, extConn);
    const runtimeReportChanged =
      prevRuntimeReport?.version !== runtimeReport?.version ||
      prevRuntimeReport?.browser !== runtimeReport?.browser;
    const shouldAdvanceRefreshedAt =
      reason === "manual" ||
      reason === "startup" ||
      untracked(() => _lastSyncedAt()) === null;
    const prevSourceCount = prevSources.length;
    const prevItemCount = untracked(() => _items().length);
    const shouldTickInstallClock = isAwaitingOnboardingFirstBatch();

    batch(() => {
      if (disconnectedChanged) _disconnectedSources.set(disconnected);
      if (sourcesChanged) _sources.set(mergedSources);
      const curFilter = untracked(() => _sourceFilter());
      if (
        curFilter !== null &&
        !mergedSources.some((s) => s.id === curFilter && s.enabled)
      ) {
        _sourceFilter.set(null);
      }
      if (rawChanged) _rawBookmarks.set(allRaw);
      if (discoveryErrorsChanged) _discoveryErrors.set(discoveredErrors);
      if (migrationsChanged) _pendingMigrations.set(nextMigrations);
      if (recoveryChanged) _importRecoveryPoints.set(recoveryPoints);
      if (summaryChanged || reason === "manual" || reason === "startup") {
        _syncSummary.set(reconciled.summary);
      }
      if (shouldAdvanceRefreshedAt) {
        _lastSyncedAt.set(now);
      }
      if (untracked(() => _syncStatus()) !== overallStatus) {
        _syncStatus.set(overallStatus);
      }
      if (extConnChanged) _extensionConnection.set(extConn);
      if (diskVer && diskVer !== untracked(() => _extensionDiskVersion())) {
        _extensionDiskVersion.set(diskVer);
      }
      if (runtimeReportChanged) _extensionRuntimeReport.set(runtimeReport);
      if (shouldTickInstallClock) _installClockTick.set(now);
    });

    void syncBridgeConfig();
    if (sourcesChanged || rawChanged) {
      schedulePersistBridgeCounts();
    }
    if (sourcesChanged || rawChanged || reason === "startup" || reason === "manual") {
      void xAssistant.refresh();
    }

    if (injected.rawBookmarks.length > 0) {
      if (untracked(() => _installChecks().firstBatchCheck.status) !== "succeeded") {
        _installChecks.update((prev) => ({
          ...prev,
          firstBatchCheck: { status: "succeeded", checkedAt: now },
        }));
      }
      resolveStuckPoint("await_connection", "retry", now);
      resolveStuckPoint("first_batch", "retry", now);
      if (untracked(() => _onboardingSession()).completionMethod !== "extension") {
        markOnboardingCompleted("extension", now);
      }
    } else {
      const awaiting = untracked(() => _installAwaitingSince());
      if (awaiting !== null && now - awaiting >= FIRST_BATCH_WAIT_TIMEOUT_MS) {
        const connected = Boolean(extConn?.connectedAt) || injectedSources.length > 0;
        recordStuckPoint(
          "first_batch",
          connected ? "connected_no_inject" : "no_extension_connection",
          now,
        );
      }
    }

    const nextItemCount = untracked(() => _items()).length;
    if (
      _hasCompletedInitialSync &&
      prevSourceCount === 0 &&
      mergedSources.length > 0 &&
      nextItemCount > prevItemCount
    ) {
      _firstSyncNotice.set({
        sourceCount: mergedSources.length,
        addedCount: nextItemCount - prevItemCount,
      });
    }
    _hasCompletedInitialSync = true;

    const suppressToast = Boolean(options?.silent) || isBackgroundReason;
    if (!suppressToast) {
      if (reconciled.summary.failedCount > 0) {
        showToast(
          t("toast.syncPartial", {
            succeeded: reconciled.summary.succeededCount,
            failed: reconciled.summary.failedCount,
          }),
        );
      } else if (reason === "manual") {
        if (injectedSources.length > 0) {
          showToast(t("toast.refreshedWithExtensionHint", { count: nextItemCount }));
        } else if (mergedSources.length > 0) {
          showToast(
            t("toast.refreshed", {
              sources: mergedSources.length,
              count: nextItemCount,
            }),
          );
        } else {
          showToast(t("toast.refreshedEmpty"));
        }
      }
    }
    return true;
  } catch {
    if (epoch !== _storeEpoch) return false;
    if (showRefreshingState || untracked(() => _sources()).length === 0) {
      _syncStatus.set("error");
    }
    return false;
  }
}

async function runSerializedRefresh(
  options?: RefreshLibraryOptions,
): Promise<boolean> {
  if (_refreshInFlight) {
    return new Promise<boolean>((resolve) => {
      const incoming = options ?? {};
      if (!_queuedRefresh) {
        _queuedRefresh = {
          options: { ...incoming },
          resolvers: [resolve],
        };
      } else {
        _queuedRefresh.options = mergeQueuedRefreshOptions(
          _queuedRefresh.options,
          incoming,
        );
        _queuedRefresh.resolvers.push(resolve);
      }
    });
  }

  const epoch = _storeEpoch;
  let runPromise!: Promise<boolean>;
  runPromise = (async () => {
    let firstResult = false;
    try {
      firstResult = await executeRefreshPass(options, epoch);
      while (_queuedRefresh && epoch === _storeEpoch) {
        const next = _queuedRefresh;
        _queuedRefresh = null;
        const ok = await executeRefreshPass(next.options, epoch);
        for (const resolve of next.resolvers) resolve(ok);
      }
      return firstResult;
    } finally {
      if (_refreshInFlight === runPromise) {
        _refreshInFlight = null;
      }
      if (_queuedRefresh && epoch !== _storeEpoch) {
        const dropped = _queuedRefresh;
        _queuedRefresh = null;
        for (const resolve of dropped.resolvers) resolve(false);
      }
    }
  })();

  _refreshInFlight = runPromise;
  return runPromise;
}

/**
 * Re-reads local direct-read browser Bookmarks files, already-received extension snapshots,
 * and already-imported static file caches on this device (one-way, read-only).
 * Never overwrites or advances an extension source's `syncedAt`/`receivedAt` or a file source's `importedAt`.
 */
export async function refreshLibrary(
  options?: RefreshLibraryOptions,
): Promise<void> {
  await runSerializedRefresh(options);
}

export const syncAll = refreshLibrary;

function updateSummaryFromSources(
  nextSources: readonly Source[],
  unmappedErrors: SourceSyncSummary["unmappedErrors"] = [],
  at = Date.now(),
): void {
  let succeededCount = 0;
  const failedSourceIds: string[] = [];
  for (const s of nextSources) {
    if (s.syncStatus?.state === "error") failedSourceIds.push(s.id);
    else if (s.syncStatus?.state === "ok" || (s.lastSyncedAt ?? 0) > 0) {
      succeededCount += 1;
    }
  }
  _syncSummary.set({
    succeededCount,
    failedCount: failedSourceIds.length + unmappedErrors.length,
    failedSourceIds,
    unmappedErrors,
    at,
  });
  _syncStatus.set(deriveOverallSyncStatus(nextSources, unmappedErrors.length));
}

export async function retrySource(sourceId: string): Promise<boolean> {
  const src = untracked(() => _sources().find((s) => s.id === sourceId));
  if (!src) return false;
  if (untracked(() => _retryingSourceIds()[sourceId])) return false;

  _retryingSourceIds.update((prev) => ({ ...prev, [sourceId]: true }));
  const now = Date.now();
  const prevUnmapped = untracked(() => _syncSummary()?.unmappedErrors ?? []);

  const applyFailure = (err: { code: string; message: string; at: number }) => {
    batch(() => {
      _sources.update((list) =>
        list.map((s) => {
          if (s.id !== sourceId) return s;
          const prevSuccessAt = s.syncStatus?.lastSuccessAt ?? s.lastSyncedAt;
          return {
            ...s,
            lastSyncedAt: prevSuccessAt,
            syncStatus: {
              state: "error",
              lastSuccessAt: prevSuccessAt,
              lastError: err,
              ...(s.autoSync !== undefined ? { autoSyncEnabled: s.autoSync } : {}),
            },
          };
        }),
      );
      updateSummaryFromSources(untracked(() => _sources()), prevUnmapped, now);
    });
    showToast(t("toast.retryFailed", { source: src.name }));
  };

  const applySuccess = (updatedSource: Source, bookmarks: RawBookmark[], successAt: number) => {
    batch(() => {
      _sources.update((list) =>
        list.map((s) => {
          if (s.id !== sourceId) return s;
          return {
            ...updatedSource,
            enabled: s.enabled,
            lastSyncedAt: successAt,
            syncStatus: {
              state: "ok",
              lastSuccessAt: successAt,
              ...(updatedSource.autoSync !== undefined
                ? { autoSyncEnabled: updatedSource.autoSync }
                : {}),
            },
          };
        }),
      );
      _rawBookmarks.update((list) => [
        ...list.filter((b) => b.sourceId !== sourceId),
        ...bookmarks,
      ]);
      _lastSyncedAt.set(now);
      updateSummaryFromSources(untracked(() => _sources()), prevUnmapped, now);
    });
    showToast(t("toast.retrySucceeded", { source: src.name }));
  };

  try {
    if (src.origin === "extension" || src.origin === "x") {
      const injected = await loadInjectedAccounts();
      _lastInjectedSignature = injected.signature;
      const err = injected.errors.find((e) => e.sourceId === sourceId);
      if (err) {
        applyFailure({ code: err.code, message: err.message, at: now });
        return false;
      }
      const next = injected.sources.find((s) => s.id === sourceId);
      if (!next) {
        applyFailure({ code: "E_NOT_FOUND", message: "Extension snapshot not found", at: now });
        return false;
      }
      applySuccess(
        next,
        injected.rawBookmarks.filter((b) => b.sourceId === sourceId),
        next.lastSyncedAt ?? now,
      );
      return true;
    }

    if (src.origin === "imported") {
      const imported = await loadImportedSources();
      const targetKey = `/${fnv1aHex(sourceId)}.json`;
      const err = imported.errors.find(
        (e) => e.sourceId === sourceId || e.path.endsWith(targetKey),
      );
      if (err) {
        applyFailure({ code: err.code, message: err.message, at: now });
        return false;
      }
      const next = imported.sources.find((s) => s.id === sourceId);
      if (!next) {
        applyFailure({ code: "E_NOT_FOUND", message: "Imported snapshot not found", at: now });
        return false;
      }
      applySuccess(
        next,
        imported.rawBookmarks.filter((b) => b.sourceId === sourceId),
        next.lastSyncedAt ?? now,
      );
      return true;
    }

    const text = await fs.readFile(src.bookmarksPath, "utf8");
    const parsed = parseBookmarksJson(text, src.id);
    let mtimeMs = src.mtimeMs;
    try {
      const stats = await fs.stat(src.bookmarksPath);
      mtimeMs = stats.mtimeMs;
    } catch {
      // Optional stat refresh
    }
    applySuccess({ ...src, origin: "local", mtimeMs, lastReadAt: now }, parsed, now);
    return true;
  } catch (err) {
    applyFailure(normalizeSourceError(err, now, "E_READ_FAILED"));
    return false;
  } finally {
    _retryingSourceIds.update((prev) => {
      const next = { ...prev };
      delete next[sourceId];
      return next;
    });
  }
}

export async function ensureBridgeStarted(options?: {
  recordMetric?: boolean;
}): Promise<boolean> {
  const now = Date.now();
  const ok = await startLocalBridge((status, diag) => {
    _bridgeStatus.set(status);
    _bridgeDiagnostics.set(diag);
  });
  _installChecks.update((prev) => ({
    ...prev,
    bridge: ok
      ? { status: "succeeded", checkedAt: now }
      : { status: "failed", code: "bridge_start_failed", checkedAt: now },
  }));
  const shouldRecord =
    options?.recordMetric === true ||
    untracked(() => _onboardingSession()).startedAt !== null;
  if (ok) {
    resolveStuckPoint("bridge", "retry", now);
  } else if (shouldRecord) {
    recordStuckPoint("bridge", "bridge_start_failed", now);
  }
  return ok;
}

export function shutdownBridge(): void {
  stopLocalBridge();
  const diag = getBridgeDiagnostics();
  _bridgeStatus.set(diag.status);
  _bridgeDiagnostics.set(diag);
}

/**
 * Lightweight 2.5s poller: detects new Google account injections from the companion Chrome extension,
 * extension connection heartbeats, first-batch wait timeouts, and macOS Full Disk Access unlocks.
 */
export async function pollInjectedChanges(
  options?: Pick<
    RefreshLibraryOptions,
    | "dataDirOverride"
    | "now"
    | "discover"
    | "loadInjected"
    | "loadImported"
    | "readInjectedSig"
  >,
): Promise<boolean> {
  if (_pollInjectedInFlight || _refreshInFlight !== null) return false;
  _pollInjectedInFlight = true;
  const epoch = _storeEpoch;
  try {
    const now = options?.now ?? Date.now();
    if (isAwaitingOnboardingFirstBatch()) {
      _installClockTick.set(now);
    }

    const readSig = options?.readInjectedSig ?? readInjectedSignature;
    const [sig, extConn] = await Promise.all([
      readSig(options?.dataDirOverride),
      readExtensionConnection(options?.dataDirOverride),
    ]);
    if (epoch !== _storeEpoch) return false;

    const prevConn = untracked(() => _extensionConnection());
    if (
      extConn?.connectedAt !== prevConn?.connectedAt ||
      extConn?.browser !== prevConn?.browser ||
      extConn?.lastInjectedAt !== prevConn?.lastInjectedAt ||
      extConn?.lastInjectedBookmarkCount !== prevConn?.lastInjectedBookmarkCount ||
      extConn?.lastInjectedSourceId !== prevConn?.lastInjectedSourceId
    ) {
      _extensionConnection.set(extConn);
      if (extConn?.connectedAt) {
        resolveStuckPoint("await_connection", "retry", now);
      }
      if (
        extConn?.lastInjectedAt &&
        (extConn.lastInjectedBookmarkCount ?? 0) === 0
      ) {
        recordStuckPoint("first_batch", "zero_bookmarks", now);
      }
    }

    if (sig !== _lastInjectedSignature) {
      const isInitialSync = !_hasCompletedInitialSync;
      const ok = await runSerializedRefresh({
        silent: true,
        reason:
          sig.length > 0 && !isInitialSync
            ? "extension-received"
            : isInitialSync
              ? "startup"
              : "background",
        dataDirOverride: options?.dataDirOverride,
        now: options?.now,
        discover: options?.discover,
        loadInjected: options?.loadInjected,
        loadImported: options?.loadImported,
      });
      return ok;
    }

    const awaiting = untracked(() => _installAwaitingSince());
    if (awaiting !== null && now - awaiting >= FIRST_BATCH_WAIT_TIMEOUT_MS) {
      const progress = untracked(() => installProgress());
      if (!progress.firstBatchReceived && progress.firstBatchReason) {
        recordStuckPoint("first_batch", progress.firstBatchReason, now);
      }
    }

    // If user clicked "Open System Privacy Settings", auto-check whether local discovery unlocked
    if (_waitingForPermission) {
      const discovered = await (options?.discover ?? discoverSources)();
      if (epoch !== _storeEpoch) return false;
      if (discovered.sources.length > 0) {
        _waitingForPermission = false;
        return await runSerializedRefresh({
          silent: true,
          reason: "background",
          dataDirOverride: options?.dataDirOverride,
          now: options?.now,
          discover: options?.discover,
          loadInjected: options?.loadInjected,
          loadImported: options?.loadImported,
        });
      }
    }
    return false;
  } finally {
    _pollInjectedInFlight = false;
  }
}

export async function pollSourceChanges(
  options?: Pick<RefreshLibraryOptions, "dataDirOverride" | "now" | "discover">,
): Promise<boolean> {
  if (_pollSourceInFlight || _refreshInFlight !== null) return false;
  _pollSourceInFlight = true;
  const epoch = _storeEpoch;
  try {
    const current = untracked(() => _sources());
    if (current.length === 0) return false;

    for (const src of current) {
      if (!src.enabled) continue;
      if (src.origin && src.origin !== "local") continue;
      try {
        const stats = await fs.stat(src.bookmarksPath);
        if (epoch !== _storeEpoch) return false;
        const recoveredFromError = src.syncStatus?.state === "error";
        const mtimeChanged =
          src.mtimeMs !== undefined && stats.mtimeMs !== src.mtimeMs;
        if (recoveredFromError || mtimeChanged) {
          return await runSerializedRefresh({
            silent: true,
            reason: "background",
            dataDirOverride: options?.dataDirOverride,
            now: options?.now,
            discover: options?.discover,
          });
        }
      } catch {
        // Ignore transient stat failures during background polling
      }
    }
    return false;
  } finally {
    _pollSourceInFlight = false;
  }
}

export async function openExtensionFolder(options?: {
  silent?: boolean;
}): Promise<boolean> {
  const now = Date.now();
  let dir = untracked(() => _extensionDir());
  if (!dir) {
    try {
      dir = await materializeExtensionBundle();
      _extensionDir.set(dir);
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      _installChecks.update((prev) => ({
        ...prev,
        prepareFolder: { status: "failed", code: "write_failed", detail, checkedAt: now },
        openFolder: { status: "failed", code: "open_failed", detail, checkedAt: now },
      }));
      recordStuckPoint("prepare_folder", "write_failed", now);
      if (!options?.silent) showToast(t("toast.folderFailed"));
      return false;
    }
  }

  if (!dir) {
    _installChecks.update((prev) => ({
      ...prev,
      prepareFolder: { status: "failed", code: "no_data_dir", checkedAt: now },
      openFolder: { status: "failed", code: "no_data_dir", checkedAt: now },
    }));
    recordStuckPoint("prepare_folder", "no_data_dir", now);
    if (!options?.silent) showToast(t("toast.noFolder"));
    return false;
  }

  const res = await tryOpenExtensionFolder(dir, openPath, revealPath, now);
  _installChecks.update((prev) => ({ ...prev, openFolder: res }));
  if (res.status === "succeeded") {
    resolveStuckPoint("open_folder", "retry", now);
    if (!options?.silent) showToast(t("toast.folderOpened"));
    return true;
  }
  recordStuckPoint("open_folder", "open_failed", now);
  if (!options?.silent) showToast(t("toast.openFolderFailed"));
  return false;
}

export async function copyExtensionsUrl(options?: {
  url?: string;
  silent?: boolean;
}): Promise<boolean> {
  const now = Date.now();
  const guide = untracked(() => browserInstallGuide());
  const targetUrl = options?.url ?? (guide.verified ? guide.extensionsUrl : null);
  if (!targetUrl) {
    _installChecks.update((prev) => ({
      ...prev,
      copyUrl: { status: "skipped", code: "unverified_browser", checkedAt: now },
    }));
    if (!options?.silent) showToast(t("toast.unverifiedBrowserUrl"));
    return false;
  }

  const res = await tryCopyText(targetUrl, (v) => Clipboard.writeText(v), now);
  _installChecks.update((prev) => ({ ...prev, copyUrl: res }));
  if (res.status === "succeeded") {
    resolveStuckPoint("copy_url", "retry", now);
    if (!options?.silent) showToast(t("toast.copiedUrlFor", { url: targetUrl }));
    return true;
  }
  recordStuckPoint("copy_url", "clipboard_denied", now);
  if (!options?.silent) showToast(t("toast.copyFailedFor", { url: targetUrl }));
  return false;
}

export async function copyExtensionPath(): Promise<boolean> {
  const now = Date.now();
  const dir = untracked(() => _extensionDir());
  if (!dir) {
    showToast(t("toast.noFolder"));
    return false;
  }
  const res = await tryCopyText(dir, (v) => Clipboard.writeText(v), now);
  _installChecks.update((prev) => ({ ...prev, copyPath: res }));
  if (res.status === "succeeded") {
    resolveStuckPoint("open_folder", "manual_path", now);
    showToast(t("toast.pathCopied"));
    return true;
  }
  showToast(t("toast.copyPathFailed"));
  return false;
}

export async function checkFirstBatchStatus(): Promise<boolean> {
  const now = Date.now();
  _installClockTick.set(now);
  await pollInjectedChanges();
  const progress = untracked(() => installProgress());
  if (progress.firstBatchReceived) {
    _installChecks.update((prev) => ({
      ...prev,
      firstBatchCheck: { status: "succeeded", checkedAt: now },
    }));
    resolveStuckPoint("first_batch", "retry", now);
    resolveStuckPoint("await_connection", "retry", now);
    showToast(t("toast.firstBatchOk"));
    return true;
  }
  const code = progress.firstBatchReason
    ?? (progress.extensionConnected ? "connected_no_inject" : "no_extension_connection");
  _installChecks.update((prev) => ({
    ...prev,
    firstBatchCheck: { status: "failed", code, checkedAt: now },
  }));
  recordStuckPoint("first_batch", code, now);
  showToast(
    code === "zero_bookmarks"
      ? t("toast.firstBatchEmpty")
      : code === "connected_no_inject"
        ? t("toast.firstBatchWaitingInject")
        : t("toast.firstBatchNoConn"),
  );
  return false;
}

/**
 * Materializes the self-contained MV3 extension into `${dataDir}/chrome-extension/`,
 * starts the local bridge, copies the verified browser's extensions URL (never assuming Chrome),
 * opens the folder, and reports the REAL outcome of every step without faking success.
 */
export async function prepareExtensionInstall(options?: {
  browser?: InstallBrowserChoice;
  skipOpen?: boolean;
}): Promise<boolean> {
  const now = Date.now();
  const chosen = options?.browser ?? untracked(() => _installBrowser());
  if (options?.browser) _installBrowser.set(chosen);
  const guide = getBrowserInstallGuide(chosen);
  markOnboardingStarted(chosen, now);
  _installClockTick.set(now);

  const bridgeOk = await ensureBridgeStarted({ recordMetric: true });

  let dir: string | null = null;
  try {
    dir = await materializeExtensionBundle();
    _extensionDir.set(dir);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    _installChecks.update((prev) => ({
      ...prev,
      prepareFolder: { status: "failed", code: "write_failed", detail, checkedAt: now },
    }));
    recordStuckPoint("prepare_folder", "write_failed", now);
    showToast(t("toast.folderFailed"));
    return false;
  }

  if (!dir) {
    _installChecks.update((prev) => ({
      ...prev,
      prepareFolder: { status: "failed", code: "no_data_dir", checkedAt: now },
    }));
    recordStuckPoint("prepare_folder", "no_data_dir", now);
    showToast(t("toast.noFolder"));
    return false;
  }

  _installChecks.update((prev) => ({
    ...prev,
    prepareFolder: { status: "succeeded", detail: dir!, checkedAt: now },
    firstBatchCheck: { status: "idle" },
  }));
  resolveStuckPoint("prepare_folder", "retry", now);
  if (untracked(() => _installAwaitingSince()) === null) {
    _installAwaitingSince.set(now);
  }

  const copyOk = guide.verified
    ? await copyExtensionsUrl({ url: guide.extensionsUrl, silent: true })
    : (() => {
        _installChecks.update((prev) => ({
          ...prev,
          copyUrl: { status: "skipped", code: "unverified_browser", checkedAt: now },
        }));
        return true;
      })();

  const openOk = options?.skipOpen
    ? true
    : await openExtensionFolder({ silent: true });

  const failedSteps: string[] = [];
  if (!bridgeOk) failedSteps.push(t("sources.failBridgeShort"));
  if (!copyOk) failedSteps.push(t("sources.failCopyShort"));
  if (!openOk) failedSteps.push(t("sources.failOpenShort"));

  if (failedSteps.length > 0) {
    showToast(t("toast.preparedPartial", { issues: failedSteps.join(" · ") }));
    return false;
  }

  if (guide.verified) {
    showToast(
      t("toast.preparedAll", {
        browser: guide.shortName,
        url: guide.extensionsUrl,
      }),
    );
  } else {
    showToast(t("toast.preparedUnverified"));
  }
  return true;
}

export async function openSystemPrivacySettings(): Promise<void> {
  _waitingForPermission = true;
  try {
    await openUrl(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles",
    );
    showToast(
      t("toast.access"),
    );
  } catch {
    showToast(t("toast.manualAccess"));
  }
}

export function setImportItemAction(
  itemId: string,
  action: ImportResolutionAction,
): void {
  _pendingImportPlan.update((plan) => {
    if (!plan) return null;
    return {
      ...plan,
      items: plan.items.map((item) => {
        if (item.id !== itemId || item.kind !== "name-conflict") return item;
        const replaceTargetSourceId =
          action === "replace"
            ? item.replaceTargetSourceId ?? item.conflictCandidates[0]?.targetSourceId
            : item.replaceTargetSourceId;
        return {
          ...item,
          action,
          replaceTargetSourceId,
        };
      }),
    };
  });
}

export function setImportItemReplaceTarget(
  itemId: string,
  targetSourceId: string,
): void {
  _pendingImportPlan.update((plan) => {
    if (!plan) return null;
    return {
      ...plan,
      items: plan.items.map((item) =>
        item.id === itemId && item.kind === "name-conflict"
          ? { ...item, replaceTargetSourceId: targetSourceId, action: "replace" }
          : item,
      ),
    };
  });
}

export function cancelPendingImport(): ImportBatchReport | null {
  const plan = untracked(() => _pendingImportPlan());
  if (!plan) return null;

  const reportItems: ImportFileReportItem[] = plan.items.map((item) => {
    if (item.kind === "invalid") {
      return {
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "failed",
        detail: "error",
        errorCode: item.errorCode,
        errorMessage: item.errorMessage,
      };
    }
    if (item.kind === "exact-duplicate") {
      return {
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "skipped",
        detail: "exact-duplicate",
        sourceId: item.matchedSourceId,
        sourceName: item.matchedSourceName,
        bookmarkCount: item.parsed?.bookmarks.length,
      };
    }
    return {
      id: item.id,
      fileName: item.fileName,
      filePath: item.filePath,
      status: "cancelled",
      detail: "cancelled",
      bookmarkCount: item.parsed?.bookmarks.length,
    };
  });

  const report = buildImportBatchReport(reportItems);
  batch(() => {
    _pendingImportPlan.set(null);
    _lastImportReport.set(report);
    _importReportOpen.set(false);
  });
  showToast(t("importConflict.cancelledToast"));
  return report;
}

async function executeImportPlan(plan: ImportPlan): Promise<ImportBatchReport> {
  const opts = untracked(() => _normalizeOptions());
  let workingSources = [...untracked(() => _sources())];
  let workingRaw = [...untracked(() => _rawBookmarks())];
  let workingUserData = untracked(() => _userData());
  let userDataDirty = false;
  let touchedSources = false;
  let restoredMetaCount = 0;
  let nextSourceFilter = untracked(() => _sourceFilter());
  const summaries: string[] = [];
  const reportItems: ImportFileReportItem[] = [];
  const createdRecoveryPoints: ImportRecoveryPoint[] = [];

  for (const item of plan.items) {
    if (item.kind === "invalid") {
      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "failed",
        detail: "error",
        errorCode: item.errorCode,
        errorMessage: item.errorMessage,
      });
      continue;
    }

    if (item.kind === "exact-duplicate") {
      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "skipped",
        detail: "exact-duplicate",
        sourceId: item.matchedSourceId,
        sourceName: item.matchedSourceName,
        bookmarkCount: item.parsed?.bookmarks.length,
      });
      continue;
    }

    if (item.action === "skip") {
      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "skipped",
        detail: "user-skipped",
        bookmarkCount: item.parsed?.bookmarks.length,
      });
      continue;
    }

    const parsed = item.parsed;
    if (!parsed) {
      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "failed",
        detail: "error",
        errorCode: "parseFailed",
      });
      continue;
    }

    if (parsed.kind === "json-backup" && parsed.userData) {
      workingUserData = mergeUserData(workingUserData, parsed.userData);
      const count = Object.keys(parsed.userData).length;
      restoredMetaCount += count;
      userDataDirty = true;
      summaries.push(parsed.summary);
      _metadataImportState.set({
        importedAt: Date.now(),
        fileName: item.fileName,
        userData: mergeUserData(_metadataImportState()?.userData ?? {}, parsed.userData),
        backupSourceCount: parsed.backupSources?.length ?? 0,
        backupAccounts: (parsed.backupSources ?? [])
          .map((s) => s.account?.trim())
          .filter((a): a is string => Boolean(a)),
        dismissed: false,
      });
      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "success",
        detail: "backup-restored",
        restoredMetaCount: count,
      });
      continue;
    }

    const mergeParsedTags = () => {
      if (Object.keys(parsed.tagsByCanonicalUrl).length === 0) return;
      const nextData: UserData = { ...workingUserData };
      for (const [canon, tags] of Object.entries(parsed.tagsByCanonicalUrl)) {
        const id = fnv1aHex(canon);
        const existing = nextData[id] ?? {};
        nextData[id] = {
          ...existing,
          tags: Array.from(new Set([...(existing.tags ?? []), ...tags])),
        };
      }
      workingUserData = nextData;
      userDataDirty = true;
    };

    if (item.action === "replace") {
      const targetSource = workingSources.find(
        (s) => s.id === item.replaceTargetSourceId,
      );
      if (!targetSource) {
        reportItems.push({
          id: item.id,
          fileName: item.fileName,
          filePath: item.filePath,
          status: "failed",
          detail: "error",
          errorCode: "targetMissing",
        });
        continue;
      }

      if (createdRecoveryPoints.some((point) => point.replacedSource.id === targetSource.id)) {
        // The second preview was computed against the original snapshot.
        reportItems.push({
          id: item.id, fileName: item.fileName, filePath: item.filePath,
          status: "failed", detail: "error", errorCode: "targetChanged",
        });
        continue;
      }

      const targetBookmarks = workingRaw.filter(
        (b) => b.sourceId === targetSource.id,
      );
      const preview = computeImportReplacePreview(
        targetSource,
        targetBookmarks,
        parsed.bookmarks,
        opts,
      );
      const now = Date.now();
      const { source, bookmarks } = materializeReplacementSource(
        item,
        targetSource,
        now,
      );

      // Step 1: Always persist a recovery point BEFORE replacing the existing source.
      const recoveryPoint: ImportRecoveryPoint = {
        id: `rec_${now}_${fnv1aHex(`${targetSource.id}|${source.id}|${item.id}`)}`,
        schemaVersion: 1,
        createdAt: now,
        reason: "replace-imported-source",
        replacedSource: { ...targetSource },
        replacedBookmarks: targetBookmarks.map((b) => ({
          ...b,
          folderPath: [...b.folderPath],
        })),
        replacementSourceId: source.id,
        replacementSourceName: source.name,
        addedCount: preview.addedCount,
        removedCount: preview.removedCount,
        updatedCount: preview.updatedCount,
        unchangedCount: preview.unchangedCount,
      };

      try {
        await saveImportRecoveryPoint(recoveryPoint);
      } catch (err) {
        reportItems.push({
          id: item.id,
          fileName: item.fileName,
          filePath: item.filePath,
          status: "failed",
          detail: "error",
          errorCode: "recoveryFailed",
          errorMessage: err instanceof Error ? err.message : undefined,
        });
        continue;
      }

      try {
        await saveImportedSource(source, bookmarks);
      } catch (err) {
        reportItems.push({
          id: item.id,
          fileName: item.fileName,
          filePath: item.filePath,
          status: "failed",
          detail: "error",
          errorMessage: err instanceof Error ? err.message : undefined,
        });
        continue;
      }

      workingSources = workingSources.map((s) =>
        s.id === targetSource.id ? source : s,
      );
      workingRaw = [
        ...workingRaw.filter((b) => b.sourceId !== targetSource.id),
        ...bookmarks,
      ];
      if (nextSourceFilter === targetSource.id) {
        nextSourceFilter = source.id;
      }
      mergeParsedTags();
      createdRecoveryPoints.push(recoveryPoint);
      summaries.push(parsed.summary);
      touchedSources = true;

      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "success",
        detail: "replaced",
        sourceId: source.id,
        sourceName: source.name,
        bookmarkCount: bookmarks.length,
        diff: {
          addedCount: preview.addedCount,
          removedCount: preview.removedCount,
          updatedCount: preview.updatedCount,
          unchangedCount: preview.unchangedCount,
        },
        recoveryPointId: recoveryPoint.id,
      });
      continue;
    }

    // Default path: "import" (brand new) or "keep-separate" (independent source for same-name conflict)
    const existingIds = new Set(workingSources.map((s) => s.id));
    const { source, bookmarks } = materializeIndependentSource(
      item,
      existingIds,
    );

    try {
      await saveImportedSource(source, bookmarks);
    } catch (err) {
      reportItems.push({
        id: item.id,
        fileName: item.fileName,
        filePath: item.filePath,
        status: "failed",
        detail: "error",
        errorMessage: err instanceof Error ? err.message : undefined,
      });
      continue;
    }

    workingSources = [...workingSources, source];
    workingRaw = [...workingRaw, ...bookmarks];
    mergeParsedTags();
    summaries.push(parsed.summary);
    touchedSources = true;

    reportItems.push({
      id: item.id,
      fileName: item.fileName,
      filePath: item.filePath,
      status: "success",
      detail: item.kind === "name-conflict" ? "kept-separate" : "imported",
      sourceId: source.id,
      sourceName: source.name,
      bookmarkCount: bookmarks.length,
    });
  }

  const report = buildImportBatchReport(reportItems);
  const shouldOpenOverlay =
    report.skippedCount > 0 ||
    report.failedCount > 0 ||
    report.recoveryPointIds.length > 0;

  const prevSourceCountForNotice = untracked(() => _sources().length);
  const prevItemCountForNotice = untracked(() => _items().length);
  batch(() => {
    if (userDataDirty) {
      _userData.set(workingUserData);
    }
    if (touchedSources) {
      _sources.set(workingSources);
      _rawBookmarks.set(workingRaw);
      _lastSyncedAt.set(Date.now());
      _syncStatus.set("ready");
      if (plan.mode === "import") {
        _activePage.set("library");
        _activeView.set("all");
        setSourceFilter(null);
        _selectedId.set(null);
      } else {
        setSourceFilter(nextSourceFilter);
      }
    }
    if (createdRecoveryPoints.length > 0) {
      _importRecoveryPoints.update((prev) =>
        [...createdRecoveryPoints.reverse(), ...prev].slice(0, 20),
      );
    }
    _lastImportReport.set(report);
    _importReportOpen.set(shouldOpenOverlay);
  });
  if (touchedSources && plan.mode === "import") {
    markOnboardingCompleted("file-import", Date.now());
    const nextItemCount = untracked(() => _items()).length;
    if (prevSourceCountForNotice === 0 && nextItemCount > prevItemCountForNotice) {
      _firstSyncNotice.set({
        sourceCount: workingSources.length,
        addedCount: nextItemCount - prevItemCountForNotice,
      });
    }
  }

  if (userDataDirty) {
    schedulePersist({ immediate: true });
  }

  // Emit clear, situation-specific toast feedback
  if (
    report.items.length === 1 &&
    report.items[0]?.detail === "exact-duplicate"
  ) {
    const dup = report.items[0];
    showToast(
      t("importReport.duplicateToast", {
        file: dup.fileName,
        source: dup.sourceName ?? dup.fileName,
      }),
    );
  } else if (report.items.length > 1) {
    showToast(
      t("importReport.batchToast", {
        success: report.successCount,
        skipped: report.skippedCount,
        failed: report.failedCount,
      }),
    );
  } else if (
    report.items.length === 1 &&
    report.items[0]?.detail === "replaced" &&
    report.items[0].diff
  ) {
    const rep = report.items[0];
    showToast(
      t("importReport.replacedToast", {
        source: rep.sourceName ?? rep.fileName,
        added: rep.diff!.addedCount,
        removed: rep.diff!.removedCount,
      }),
    );
  } else if (
    report.items.length === 1 &&
    report.items[0]?.detail === "kept-separate"
  ) {
    const kept = report.items[0];
    showToast(
      t("importReport.keptSeparateToast", {
        source: kept.sourceName ?? kept.fileName,
        count: kept.bookmarkCount ?? 0,
      }),
    );
  } else if (report.items.length === 1 && report.items[0]?.status === "failed") {
    const failed = report.items[0];
    showToast(
      failed.errorCode === "invalidBackup"
        ? t("importFile.invalidBackup")
        : failed.errorCode === "tooLarge"
          ? t("toast.tooLarge")
          : failed.errorCode === "noBookmarks"
            ? t("importFile.noBookmarks")
            : failed.errorMessage || t("toast.parseFailed"),
    );
  } else if (touchedSources) {
    showToast(t("toast.imported", { summary: summaries.join(" · ") }));
  } else if (restoredMetaCount > 0) {
    showToast(t("toast.restored", { count: restoredMetaCount }));
  }

  return report;
}

export async function confirmPendingImport(): Promise<ImportBatchReport | null> {
  const plan = untracked(() => _pendingImportPlan());
  if (!plan) return null;
  _pendingImportPlan.set(null);
  return await executeImportPlan(plan);
}

/**
 * Restores an imported source from a pre-replacement recovery point snapshot.
 */
export async function restoreRecoveryPoint(pointId: string): Promise<boolean> {
  const point = untracked(() =>
    _importRecoveryPoints().find((p) => p.id === pointId),
  );
  if (!point) return false;

  const restoredSource: Source = {
    ...point.replacedSource,
    origin: "imported",
  };
  await saveImportedSource(restoredSource, point.replacedBookmarks);
  await removeImportRecoveryPoint(point.id);

  batch(() => {
    _sources.update((prev) => {
      const withoutIds = new Set(
        [point.replacementSourceId, restoredSource.id].filter(Boolean),
      );
      return [...prev.filter((s) => !withoutIds.has(s.id)), restoredSource];
    });
    _rawBookmarks.update((prev) => {
      const withoutIds = new Set(
        [point.replacementSourceId, restoredSource.id].filter(Boolean),
      );
      return [
        ...prev.filter((b) => !withoutIds.has(b.sourceId)),
        ...point.replacedBookmarks,
      ];
    });
    _importRecoveryPoints.update((prev) =>
      prev.filter((p) => p.id !== point.id),
    );
    _lastSyncedAt.set(Date.now());
  });

  showToast(
    t("importReport.restoredSnapshotToast", {
      source: restoredSource.name,
      count: point.replacedBookmarks.length,
    }),
  );
  return true;
}

export async function deleteRecoveryPoint(pointId: string): Promise<void> {
  await removeImportRecoveryPoint(pointId);
  _importRecoveryPoints.update((prev) => prev.filter((p) => p.id !== pointId));
}

/**
 * Core import entry point: analyzes incoming entries against existing sources.
 * Opens the conflict/replace preview dialog when a same-name conflict or explicit update
 * requires user decision; otherwise executes immediately and produces a per-file report.
 */
export async function importFileEntries(
  entries: readonly ImportEntryInput[],
  options?: {
    mode?: "import" | "update-source";
    updateTargetSourceId?: string;
  },
): Promise<number> {
  if (entries.length === 0) return 0;

  const plan = planImportEntries(
    entries,
    untracked(() => _sources()),
    untracked(() => _rawBookmarks()),
    {
      normalizeOpts: untracked(() => _normalizeOptions()),
      mode: options?.mode ?? "import",
      updateTargetSourceId: options?.updateTargetSourceId,
    },
  );

  if (plan.hasConflicts) {
    batch(() => {
      _importReportOpen.set(false);
      _pendingImportPlan.set(plan);
    });
    return 0;
  }

  const report = await executeImportPlan(plan);
  return report.totalImportedBookmarks;
}

/**
 * Opens the native file picker so users can pick Chrome `Bookmarks`, exported `.html`, or JSON backup files.
 */
export async function pickAndImportFiles(): Promise<number> {
  try {
    const picked = await Picker.pickFiles({ multiple: true });
    if (!picked || picked.length === 0) return 0;

    const entries: ImportEntryInput[] = [];
    for (const item of picked) {
      const relativePath = item.relativePath?.trim() || undefined;
      if (item.status === "read" && item.file) {
        try {
          const content = await item.file.text();
          entries.push({ name: item.name, content, relativePath });
        } catch (err) {
          entries.push({
            name: item.name,
            relativePath,
            readErrorCode: "unreadable",
            readError: err instanceof Error ? err.message : undefined,
          });
        }
      } else {
        entries.push({
          name: item.name,
          relativePath,
          readErrorCode: item.status === "tooLarge" ? "tooLarge" : "unreadable",
        });
      }
    }
    return await importFileEntries(entries);
  } catch (err) {
    showToast(
      t("toast.pickerFailed", { error: err instanceof Error ? err.message : t("toast.pickerDenied") }),
    );
    return 0;
  }
}

/**
 * Lets the user pick an updated file for an existing imported source, previewing +/- counts
 * and creating a recovery point before replacing (or skipping if content is identical).
 */
export async function pickAndUpdateImportedSource(
  targetSourceId: string,
): Promise<number> {
  try {
    const picked = await Picker.pickFiles({ multiple: false });
    if (!picked || picked.length === 0) return 0;

    const item = picked[0]!;
    const relativePath = item.relativePath?.trim() || undefined;
    let entry: ImportEntryInput;
    if (item.status === "read" && item.file) {
      try {
        const content = await item.file.text();
        entry = { name: item.name, content, relativePath };
      } catch (err) {
        entry = {
          name: item.name,
          relativePath,
          readErrorCode: "unreadable",
          readError: err instanceof Error ? err.message : undefined,
        };
      }
    } else {
      entry = {
        name: item.name,
        relativePath,
        readErrorCode: item.status === "tooLarge" ? "tooLarge" : "unreadable",
      };
    }

    return await importFileEntries([entry], {
      mode: "update-source",
      updateTargetSourceId: targetSourceId,
    });
  } catch (err) {
    showToast(
      t("toast.pickerFailed", { error: err instanceof Error ? err.message : t("toast.pickerDenied") }),
    );
    return 0;
  }
}

/**
 * Handles drag-and-drop of local Chrome `Bookmarks`, Netscape `.html`, or JSON backup files onto the app window.
 */
export async function importDroppedFiles(payload: {
  uris: string[];
  files: { file: File | null; name: string; status: string; relativePath?: string }[];
}): Promise<number> {
  _isDragOver.set(false);
  const entries: ImportEntryInput[] = [];

  for (const uri of payload.uris) {
    const filePath = uri.startsWith("file:") ? fileURLToPath(uri) : uri;
    const name = filePath.split(/[\\/]/).pop() || "Bookmarks";
    try {
      const content = await fs.readFile(filePath, "utf8");
      entries.push({ name, content, path: filePath });
    } catch (err) {
      entries.push({
        name,
        path: filePath,
        readErrorCode: "unreadable",
        readError: err instanceof Error ? err.message : undefined,
      });
    }
  }

  for (const item of payload.files) {
    const relativePath = item.relativePath?.trim() || undefined;
    if (item.status === "read" && item.file) {
      try {
        const content = await item.file.text();
        entries.push({ name: item.name, content, relativePath });
      } catch (err) {
        entries.push({
          name: item.name,
          relativePath,
          readErrorCode: "unreadable",
          readError: err instanceof Error ? err.message : undefined,
        });
      }
    } else {
      entries.push({
        name: item.name,
        relativePath,
        readErrorCode: item.status === "tooLarge" ? "tooLarge" : "unreadable",
      });
    }
  }

  if (entries.length === 0) {
    showToast(t("toast.drop"));
    return 0;
  }
  return await importFileEntries(entries);
}

/**
 * Removes an extension-synced or manually imported source from disk and the current library.
 */
export async function removeSavedSource(
  sourceId: string,
  options?: {
    removeInjected?: (id: string) => Promise<boolean>;
    removeImported?: (id: string) => Promise<boolean>;
  },
): Promise<boolean> {
  const src = untracked(() => sourceById(sourceId));
  if (!src) return false;
  const label = src.account ?? src.name;

  if (src.origin === "extension" || src.origin === "x") {
    if (src.origin === "x") xAssistant.configure(sourceId);
    const remover = options?.removeInjected ?? removeInjectedAccount;
    let removed = false;
    try {
      removed = await remover(sourceId);
    } catch {
      removed = false;
    }
    if (!removed) {
      showToast(src.origin === "x" ? t("x.removeFailed") : t("toast.removeFailed", { source: label }));
      return false;
    }
    _lastInjectedSignature = await readInjectedSignature();
  } else if (src.origin === "imported") {
    const remover = options?.removeImported ?? removeImportedSource;
    let removed = false;
    try {
      await remover(sourceId);
      removed = true;
    } catch {
      removed = false;
    }
    if (!removed) {
      showToast(t("toast.removeFailed", { source: label }));
      return false;
    }
  } else {
    const ok = await setSourceEnabled(sourceId, false);
    if (ok) showToast(t("toast.disabled"));
    return ok;
  }

  const removedAlias = untracked(() => _sourceAliases())[sourceId];
  const hadAlias = removedAlias !== undefined;
  batch(() => {
    _sources.update((prev) => prev.filter((s) => s.id !== sourceId));
    _rawBookmarks.update((prev) => prev.filter((b) => b.sourceId !== sourceId));
    if (hadAlias) {
      _sourceAliases.update((prev) => {
        const next = { ...prev };
        delete next[sourceId];
        return next;
      });
    }
    _pendingMigrations.update((prev) =>
      prev
        .filter((r) => r.targetSourceId !== sourceId)
        .map((r) => ({
          ...r,
          candidates: r.candidates.filter((c) => c.sourceId !== sourceId),
        }))
        .filter((r) => r.candidates.length > 0),
    );
    if (_sourceFilter() === sourceId) setSourceFilter(null);
    updateSummaryFromSources(
      untracked(() => _sources()),
      untracked(() => _syncSummary()?.unmappedErrors ?? []),
    );
    if (_sources().length === 0) {
      _addSourceOpen.set(false);
      _firstSyncNotice.set(null);
    }
  });
  if (hadAlias) schedulePersistAliases();
  schedulePersistBridgeCounts();
  const removedLabel = resolveSourceTitle(src, removedAlias, t("sources.unnamed")).title;
  showToast(t("toast.removed", { source: removedLabel }));
  return true;
}

export async function disconnectSavedSource(
  sourceId: string,
  options?: {
    removeInjected?: (id: string) => Promise<boolean>;
    saveDisconnected?: (records: readonly DisconnectedSourceRecord[]) => Promise<boolean>;
  },
): Promise<boolean> {
  const src = untracked(() => sourceById(sourceId));
  if (!src) return false;
  if (src.origin !== "extension") {
    return await removeSavedSource(sourceId);
  }

  const label = src.account ?? src.name;
  const prevDisconnected = untracked(() => _disconnectedSources());
  const record: DisconnectedSourceRecord = {
    sourceId: src.id,
    browser: src.browser,
    accountEmail: src.account,
    accountId: src.accountId,
    profileName: src.name,
    disconnectedAt: Date.now(),
  };
  const nextDisconnected = [
    ...prevDisconnected.filter((r) => r.sourceId !== src.id),
    record,
  ];

  const saver = options?.saveDisconnected ?? saveDisconnectedSources;
  let saved = false;
  try {
    saved = await saver(nextDisconnected);
  } catch {
    saved = false;
  }
  if (!saved) {
    showToast(t("toast.disconnectFailed", { source: label }));
    return false;
  }

  const remover = options?.removeInjected ?? removeInjectedAccount;
  let removed = false;
  try {
    removed = await remover(sourceId);
  } catch {
    removed = false;
  }
  if (!removed) {
    try {
      await saver(prevDisconnected);
    } catch {
      // Best-effort rollback
    }
    showToast(t("toast.disconnectFailed", { source: label }));
    return false;
  }

  _lastInjectedSignature = await readInjectedSignature();
  batch(() => {
    _disconnectedSources.set(nextDisconnected);
    _sources.update((prev) => prev.filter((s) => s.id !== sourceId));
    _rawBookmarks.update((prev) => prev.filter((b) => b.sourceId !== sourceId));
    if (_sourceFilter() === sourceId) setSourceFilter(null);
    updateSummaryFromSources(
      untracked(() => _sources()),
      untracked(() => _syncSummary()?.unmappedErrors ?? []),
    );
    if (_sources().length === 0) {
      _addSourceOpen.set(false);
      _firstSyncNotice.set(null);
    }
  });
  schedulePersistBridgeCounts();
  showToast(t("toast.disconnected", { source: label }));
  return true;
}

export async function reconnectDisconnectedSource(
  sourceId: string,
  options?: {
    removeRecord?: (id: string) => Promise<boolean>;
  },
): Promise<boolean> {
  const prev = untracked(() => _disconnectedSources());
  const target = prev.find((r) => r.sourceId === sourceId);
  if (!target) return false;
  const label = target.accountEmail ?? target.profileName ?? sourceId;

  const remover = options?.removeRecord ?? removeDisconnectedSource;
  let removed = false;
  try {
    removed = await remover(sourceId);
  } catch {
    removed = false;
  }
  if (!removed) {
    showToast(t("toast.reconnectFailed", { source: label }));
    return false;
  }

  _disconnectedSources.set(prev.filter((r) => r.sourceId !== sourceId));
  showToast(t("toast.reconnected", { source: label }));
  return true;
}

/**
 * Resolves an ambiguous legacy snapshot match after explicit user review.
 */
export async function resolveLegacyMigration(
  reviewId: string,
  legacySourceId: string,
  action: "claim" | "keep_separate",
): Promise<boolean> {
  const res = await resolveLegacyMigrationReview({
    reviewId,
    legacySourceId,
    action,
  });
  if (!res.ok) {
    showToast(t("toast.migrationFailed"));
    return false;
  }

  _lastInjectedSignature = await readInjectedSignature();
  await syncAll({ silent: true });
  showToast(
    action === "claim"
      ? t("toast.migrationClaimed")
      : t("toast.migrationKeptSeparate"),
  );
  return true;
}

export function preferredSourceId(item: LibraryItem, filter?: string | null, queryText?: string): string | undefined {
  if (filter === undefined) return resolveLibraryItem(item).sourceId;
  return resolveItemOccurrence(item, {
    sourceId: filter,
    allowedSourceIds: queryText ? matchSourceIdsForQuery(queryText, _sources()) : null,
    queryTerms: queryText ? parseQuery(queryText).terms : null,
  }).sourceId;
}

export function itemSourceIds(
  item: LibraryItem,
  preferred?: string,
): string[] {
  const sorted = [...item.occurrences].sort(
    (a, b) => (b.dateLastUsed ?? b.dateAdded) - (a.dateLastUsed ?? a.dateAdded),
  );
  const ids: string[] = [];
  if (preferred && sorted.some((occ) => occ.sourceId === preferred)) {
    ids.push(preferred);
  }
  for (const occ of sorted) {
    if (!ids.includes(occ.sourceId)) {
      ids.push(occ.sourceId);
    }
  }
  return ids;
}

export function reliableLocalSources(
  preferred?: Source,
  platform?: string,
): Source[] {
  const candidates = _sources().filter(
    (s) => s.enabled && launchCapability(s, platform) === "profile",
  );
  if (!preferred) return candidates;
  const preferredAccount = preferred.account?.trim().toLowerCase();
  const preferredName = preferred.name.trim().toLowerCase();
  return [...candidates].sort((a, b) => {
    const score = (s: Source) => {
      let n = 0;
      if (s.browser === preferred.browser) n += 4;
      if (preferredAccount && s.account?.trim().toLowerCase() === preferredAccount) {
        n += 8;
      }
      if (s.name.trim().toLowerCase() === preferredName) n += 2;
      return n;
    };
    return score(b) - score(a);
  });
}

export interface OpenItemOptions extends ResolveOccurrenceOptions {
  retryUrl?: string;
  surface?: LaunchSurface;
  mode?: LaunchMode;
  platform?: string;
}

export async function openItem(
  id: string,
  target?: string | OpenItemOptions,
  overrides: OpenItemOptions = {},
): Promise<OpenInSourceResult | null> {
  const item = untracked(_items).find((i) => i.id === id);
  if (!item) return null;

  const options = typeof target === "string" ? { ...overrides, sourceId: target } : target ?? overrides;
  const surface = options.surface ?? (untracked(_quickOpen) ? "quick" : "main");
  const resolve = surface === "quick" ? resolveQuickItem : resolveLibraryItem;
  const base = resolve(item);
  const explicit = options.sourceId != null;
  const resolved = resolve(item, {
    ...(explicit ? { allowedSourceIds: null, occurrence: options.sourceId === base.sourceId ? base.occurrence : null } : {}),
    ...options,
    fallbackOccurrence: base.occurrence,
    fallbackSourceId: base.sourceId,
  });
  const targetSourceId = options.mode === "default" ? undefined : options.sourceId ?? resolved.sourceId;
  const src = targetSourceId ? sourceById(targetSourceId) : undefined;
  // X snapshots already store their exact post URL. A merged Chrome copy may
  // have its own query or fragment, so use the same occurrence as the inspector.
  const url = options.retryUrl ?? resolved.url;
  const plan = planLaunch(src, url, options.platform);
  const mode = options.mode ?? plan.capability;
  const sourceLabel = src && mode !== "default" ? formatDistinctSourceLabel(src.id) : undefined;
  const seq = ++_launchSeq;

  if (untracked(_launchDialog)) {
    _launchDialog.update((prev) =>
      prev ? { ...prev, busy: true, copied: false } : null,
    );
  }

  const res = await openInSource(src, url, {
    mode,
    platform: options.platform,
  });

  if (seq !== _launchSeq) return res;

  if (res.opened) {
    batch(() => {
      _recentOpenedIds.update((prev) =>
        [id, ...prev.filter((x) => x !== id)].slice(0, 12),
      );
      _launchDialog.set(null);
      if (surface === "quick") {
        _quickOpen.set(false);
      }
    });

    if (res.method === "profile" && src) {
      showToast(
        t("toast.openedProfile", {
          browser: sourceLabel ?? formatSourceLabel(src.id),
          profile: plan.profileDir ?? src.profileDir,
          title: item.title,
        }),
      );
    } else if (res.method === "browser" && src) {
      showToast(
        t("toast.openedBrowserOnly", {
          browser: plan.browserLabel ?? getBrowserMeta(src.browser).shortLabel,
          title: item.title,
        }),
      );
    } else {
      showToast(t("toast.defaultOpened", { title: item.title }));
    }
    return res;
  }

  // Launch failed: never record as recently opened, never show success toast, never silently fall back.
  clearToast();
  _launchDialog.set({
    surface,
    itemId: item.id,
    title: item.title,
    url,
    sourceId: src?.id,
    sourceLabel,
    browserLabel: plan.browserLabel,
    profileDir: plan.profileDir,
    capability: res.capability,
    attemptedMode: res.method,
    reason: res.reason,
    error: res.error,
    busy: false,
    copied: false,
  });
  return res;
}

export async function retryFailedLaunch(
  alternative?: { mode: "default" } | { mode: "profile"; sourceId: string },
): Promise<OpenInSourceResult | null> {
  const dlg = untracked(_launchDialog);
  if (!dlg || dlg.busy) return null;
  return openItem(dlg.itemId, {
    surface: dlg.surface,
    sourceId: alternative?.mode === "profile" ? alternative.sourceId : dlg.sourceId,
    retryUrl: dlg.url,
    mode: alternative?.mode ?? dlg.attemptedMode,
  });
}

export async function copyLaunchDialogUrl(): Promise<boolean> {
  const dlg = untracked(_launchDialog);
  if (!dlg) return false;
  try {
    await Clipboard.writeText(dlg.url);
    _launchDialog.update((prev) => (prev ? { ...prev, copied: true } : null));
    showToast(t("toast.copied"));
    return true;
  } catch {
    showToast(t("toast.clipboard"));
    return false;
  }
}

export interface CopyLinkOptions {
  sourceId?: string | null;
  occurrence?: OccurrenceRef | null;
  allowedSourceIds?: readonly string[] | null;
  queryTerms?: readonly string[] | null;
}

export async function copyLink(
  id: string,
  format: "url" | "markdown" = "url",
  target?: CopyLinkOptions,
): Promise<void> {
  const item = findAnyItem(id);
  if (!item) return;

  const resolved = target
    ? resolveLibraryItem(item, target)
    : resolveLibraryItem(item);
  const payload =
    format === "markdown" ? `[${item.title}](${resolved.url})` : resolved.url;
  try {
    await Clipboard.writeText(payload);
    showToast(format === "markdown" ? t("toast.markdown") : t("toast.copied"));
  } catch {
    showToast(t("toast.clipboard"));
  }
}

export interface ExportHtmlResult {
  exported: boolean;
  count: number;
  filePath: string | null;
  plan: ExportPlan;
  reason?: "empty" | "write_failed" | "error";
}

export interface ExportHtmlOptions {
  mode?: ExportScopeMode;
  sourceId?: string | null;
  includeTags?: boolean;
  includeNotes?: boolean;
  now?: Date;
  dataDirOverride?: string | null;
  writer?: (html: string) => Promise<string | null>;
}

function isExportModeSourceScoped(mode: ExportScopeMode): boolean {
  if (mode === "source") return true;
  if (mode === "all") return false;
  if (sourceFilter()) return true;
  return parseQuery(_query()).sources.length > 0;
}

export function openExportDialog(): void {
  const activeFilter = untracked(() => sourceFilter());
  const currentQuery = untracked(() => _query());
  const currentView = untracked(() => _activeView());
  const enabled = untracked(() => _sources().filter((s) => s.enabled));

  const defaultMode = resolveDefaultExportScope({
    query: currentQuery,
    activeView: currentView,
    sourceFilter: activeFilter,
  });

  let defaultSourceId: string | null = activeFilter;
  if (!defaultSourceId) {
    const parsed = parseQuery(currentQuery);
    if (parsed.sources.length > 0) {
      defaultSourceId =
        enabled.find((s) => matchesQuerySourceFilters(s, parsed.sources))
          ?.id ?? null;
    }
  }
  if (!defaultSourceId) {
    defaultSourceId = enabled[0]?.id ?? null;
  }

  const sourceScoped =
    defaultMode === "source" ||
    (defaultMode === "current" &&
      (activeFilter !== null || parseQuery(currentQuery).sources.length > 0));

  batch(() => {
    _exportScopeMode.set(defaultMode);
    _exportSelectedSourceId.set(defaultSourceId);
    _exportTagsTouched.set(false);
    _exportIncludeTags.set(!sourceScoped);
    _exportIncludeNotes.set(false);
    _exportError.set(null);
    _exportDialogOpen.set(true);
  });
}

export function closeExportDialog(): void {
  batch(() => {
    _exportError.set(null);
    _exportDialogOpen.set(false);
  });
}

export function setExportScopeMode(mode: ExportScopeMode): void {
  batch(() => {
    _exportError.set(null);
    _exportScopeMode.set(mode);
    if (mode === "source" && !untracked(() => exportSelectedSourceId())) {
      const first = untracked(() => _sources().find((s) => s.enabled)?.id ?? null);
      _exportSelectedSourceId.set(first);
    }
    if (!untracked(() => _exportTagsTouched())) {
      _exportIncludeTags.set(!untracked(() => isExportModeSourceScoped(mode)));
    }
  });
}

export function setExportSelectedSourceId(sourceId: string | null): void {
  batch(() => {
    _exportSelectedSourceId.set(sourceId);
    if (untracked(() => _exportScopeMode()) !== "source") {
      _exportScopeMode.set("source");
    }
    if (!untracked(() => _exportTagsTouched())) {
      _exportIncludeTags.set(false);
    }
  });
}

export function setExportIncludeTags(include: boolean): void {
  batch(() => {
    _exportTagsTouched.set(true);
    _exportIncludeTags.set(include);
  });
}

export function setExportIncludeNotes(include: boolean): void {
  _exportIncludeNotes.set(include);
}

async function writeResolvedExportPlan(
  plan: ExportPlan,
  options?: {
    now?: Date;
    dataDirOverride?: string | null;
    writer?: (html: string) => Promise<string | null>;
  },
): Promise<ExportHtmlResult> {
  if (plan.count === 0) {
    showToast(t("toast.empty"));
    return {
      exported: false,
      count: 0,
      filePath: null,
      plan,
      reason: "empty",
    };
  }
  try {
    const html = renderExportPlanToNetscapeHtml(plan);
    const outPath = options?.writer
      ? await options.writer(html)
      : await writeExportFile(html, options?.now, options?.dataDirOverride);
    if (outPath) {
      batch(() => {
        _exportError.set(null);
        _exportDialogOpen.set(false);
      });
      showToast(t("toast.exported", { count: plan.count }));
      try {
        await revealPath(outPath);
      } catch {
        // Ignore if revealPath is unavailable headless
      }
      return {
        exported: true,
        count: plan.count,
        filePath: outPath,
        plan,
      };
    }
    const writeErr = t("toast.writeFailed");
    _exportError.set(writeErr);
    showToast(writeErr);
    return {
      exported: false,
      count: plan.count,
      filePath: null,
      plan,
      reason: "write_failed",
    };
  } catch {
    const htmlErr = t("toast.htmlFailed");
    _exportError.set(htmlErr);
    showToast(htmlErr);
    return {
      exported: false,
      count: plan.count,
      filePath: null,
      plan,
      reason: "error",
    };
  }
}

export async function confirmExportHtml(options?: {
  now?: Date;
  dataDirOverride?: string | null;
  writer?: (html: string) => Promise<string | null>;
}): Promise<ExportHtmlResult> {
  const plan = untracked(() => _exportPlan());
  return await writeResolvedExportPlan(plan, options);
}

export async function exportHtml(
  options?: ExportHtmlOptions,
): Promise<ExportHtmlResult> {
  const activeFilter = untracked(() => sourceFilter());
  const currentQuery = untracked(() => _query());
  const currentView = untracked(() => _activeView());
  const mode =
    options?.mode ??
    resolveDefaultExportScope({
      query: currentQuery,
      activeView: currentView,
      sourceFilter: activeFilter,
    });
  const plan = resolveExportPlan({
    mode,
    sourceId:
      options?.sourceId !== undefined
        ? options.sourceId
        : mode === "source"
          ? activeFilter
          : null,
    allVisibleItems: untracked(() => _items()),
    currentItems: untracked(() => _results().map((h) => h.item)),
    sources: untracked(() => _sources()),
    activeSourceFilter: activeFilter,
    activeQuery: currentQuery,
    activeView: currentView,
    fields: {
      includeTags: options?.includeTags,
      includeNotes: options?.includeNotes,
    },
  });
  return await writeResolvedExportPlan(plan, {
    now: options?.now,
    dataDirOverride: options?.dataDirOverride,
    writer: options?.writer,
  });
}

export async function exportBackup(options?: {
  label?: string;
  now?: Date;
}): Promise<BackupWriteResult> {
  const now = options?.now ?? new Date();
  try {
    const scoped = filterDefaultExportData(
      untracked(() => _sources()),
      untracked(() => _rawBookmarks()),
      untracked(() => _userData()),
      untracked(() => _normalizeOptions()),
    );
    const json = exportBackupJson({
      kind: "manual",
      label: options?.label,
      exportedAt: now.getTime(),
      sources: scoped.sources,
      userData: scoped.userData,
      rules: [...DEFAULT_AUTO_TAG_RULES],
    });
    const outPath = await writeBackupFile(json, { kind: "manual", now });
    await refreshBackupRecords();
    showToast(t("toast.json"));
    try {
      await revealPath(outPath);
    } catch {
      // Ignore if revealPath is unavailable headless
    }
    return { ok: true, path: outPath };
  } catch (err) {
    const info = classifyPersistenceError(err);
    showToast(
      t("toast.jsonFailedReason", { reason: describePersistenceError(info) }),
    );
    return { ok: false, error: info };
  }
}

// Reapply edits received during a batch against the committed (or unchanged)
// library. A failed batch must also release any pending debounced note save.
const deferredEdits: Array<() => void> = [];

function finishBatch(): void {
  _batchApplying.set(false);
  for (const edit of deferredEdits.splice(0)) edit();
  if (untracked(() => _saveState()) === "pending") void flushUserDataSave();
}

async function waitForInFlightPersist(): Promise<void> {
  clearPersistTimer();
  if (_persistInFlight) {
    try {
      await _persistInFlight;
    } catch {
      // Ignore; batch operation will write the authoritative snapshot next
    }
  }
}

export async function runAutoTagRules(options?: {
  now?: Date;
}): Promise<number> {
  if (untracked(() => _batchApplying())) return 0;

  const currentUserData = cloneUserData(untracked(() => _userData()));
  const res = applyRulesToLibrary(
    untracked(() => _webItems()),
    DEFAULT_AUTO_TAG_RULES,
    currentUserData,
    untracked(() => _sources().filter((s) => s.enabled)),
  );
  if (res.tagsAdded === 0) {
    _autoTagError.set(null);
    showToast(t("toast.complete"));
    return 0;
  }

  _batchApplying.set(true);
  const now = options?.now ?? new Date();
  const baseRevision = _userDataRevision;
  try {
    let backupPath: string;
    if (
      _pendingAutoTagBackup &&
      _pendingAutoTagBackup.revision === baseRevision &&
      (await persistencePathExists(_pendingAutoTagBackup.path))
    ) {
      backupPath = _pendingAutoTagBackup.path;
    } else {
      try {
        const backupJson = exportBackupJson({
          kind: "rule-organize",
          label: "auto-tag-rules",
          exportedAt: now.getTime(),
          sources: untracked(() => _sources()),
          userData: currentUserData,
          rules: [...DEFAULT_AUTO_TAG_RULES],
        });
        backupPath = await writeBackupFile(backupJson, {
          kind: "rule-organize",
          now,
        });
        _pendingAutoTagBackup = { revision: baseRevision, path: backupPath };
      } catch (err) {
        const errInfo = classifyPersistenceError(err);
        _autoTagError.set({
          operation: "auto-tag-rules",
          error: errInfo,
          failedAt: Date.now(),
        });
        showToast(
          t("toast.batchAborted", { reason: describePersistenceError(errInfo) }),
        );
        return 0;
      }
    }

    await waitForInFlightPersist();
    const saveRes = await saveUserDataResult(res.userData);
    if (!saveRes.ok) {
      _autoTagError.set({
        operation: "auto-tag-rules",
        error: saveRes.error,
        failedAt: Date.now(),
      });
      await refreshBackupRecords();
      showToast(
        t("toast.batchAborted", {
          reason: describePersistenceError(saveRes.error),
        }),
      );
      return 0;
    }

    _pendingAutoTagBackup = null;
    _userDataRevision += 1;
    _lastSavedRevision = _userDataRevision;
    _pendingSuccessToast = null;
    batch(() => {
      _userData.set(res.userData);
      _unsavedItemRevisions.set({});
      _saveState.set("saved");
      _saveError.set(null);
      _lastSavedAt.set(Date.now());
      _autoTagError.set(null);
    });
    await refreshBackupRecords();
    showToast(t("toast.tagged", { count: res.taggedCount, tags: res.tagsAdded }));
    return res.tagsAdded;
  } finally {
    finishBatch();
  }
}

export async function retryAutoTagRules(options?: {
  now?: Date;
}): Promise<number> {
  if (!untracked(() => _autoTagError())) return 0;
  return runAutoTagRules(options);
}

export async function mergeDuplicateTitles(
  choices?: Record<string, string>,
  options?: { now?: Date },
): Promise<number> {
  if (untracked(() => _batchApplying())) return 0;
  const groups = untracked(() => _duplicateGroups());
  if (groups.length === 0) return 0;
  const current = cloneUserData(untracked(() => _userData()));
  const plan = buildMergePlan(groups, choices, current);
  if (plan.mergedCount === 0) return 0;

  _batchApplying.set(true);
  const now = options?.now ?? new Date();
  try {
    try {
      const backupJson = exportBackupJson({
        kind: "rule-organize",
        label: "merge-duplicates",
        exportedAt: now.getTime(),
        sources: untracked(() => _sources()),
        userData: current,
        rules: [...DEFAULT_AUTO_TAG_RULES],
      });
      await writeBackupFile(backupJson, { kind: "rule-organize", now });
    } catch (err) {
      const errInfo = classifyPersistenceError(err);
      showToast(
        t("toast.batchAborted", { reason: describePersistenceError(errInfo) }),
      );
      return 0;
    }

    await waitForInFlightPersist();
    const nextData = applyMergePlan(current, plan);
    const saveRes = await saveUserDataResult(nextData);
    if (!saveRes.ok) {
      await refreshBackupRecords();
      showToast(
        t("toast.batchAborted", {
          reason: describePersistenceError(saveRes.error),
        }),
      );
      return 0;
    }

    _userDataRevision += 1;
    _lastSavedRevision = _userDataRevision;
    _pendingSuccessToast = null;
    batch(() => {
      _userData.set(nextData);
      _unsavedItemRevisions.set({});
      _saveState.set("saved");
      _saveError.set(null);
      _lastSavedAt.set(Date.now());
    });
    await refreshBackupRecords();
    showToast(t("toast.duplicates", { count: plan.mergedCount }));
    return plan.mergedCount;
  } finally {
    finishBatch();
  }
}

export function setOrganizeOption<K extends keyof OrganizeOptions>(
  key: K,
  value: OrganizeOptions[K],
): void {
  _organizeOptions.update((prev) => ({ ...prev, [key]: value }));
}

export function ruleExcludedIds(): ReadonlySet<string> {
  return _ruleExcludedIds();
}

export function aiExcludedIds(): ReadonlySet<string> {
  return _aiExcludedIds();
}

export function lastAppliedBatchCount(): number {
  const kind = _lastUndoKind();
  if (kind === "ai") return _lastAiPlan()?.items.length ?? 0;
  if (kind === "rule") return _lastOrganizePlan()?.summary.totalAffectedItems ?? 0;
  return 0;
}

const _ruleItemIds = computed<string[]>(() =>
  collectOrganizeItemIds(_organizePlan()),
);

const _ruleSelectedPlan = computed<OrganizePlan>(() => {
  const plan = _organizePlan();
  const excluded = _ruleExcludedIds();
  if (excluded.size === 0) return plan;
  const selected = _ruleItemIds().filter((id) => !excluded.has(id));
  return selectOrganizePlan(plan, selected);
});

export function ruleSelectedPlan(): OrganizePlan {
  return _ruleSelectedPlan();
}

export function ruleSelectedCount(): number {
  return _ruleSelectedPlan().summary.totalAffectedItems;
}

export function ruleExcludedCount(): number {
  const excluded = _ruleExcludedIds();
  if (excluded.size === 0) return 0;
  let count = 0;
  for (const id of _ruleItemIds()) {
    if (excluded.has(id)) count += 1;
  }
  return count;
}

const _aiSelectedCount = computed<number>(() => {
  const plan = _aiPendingPlan();
  if (!plan) return 0;
  const excluded = _aiExcludedIds();
  if (excluded.size === 0) return plan.items.length;
  let count = 0;
  for (const item of plan.items) {
    if (!excluded.has(item.itemId)) count += 1;
  }
  return count;
});

export function aiSelectedCount(): number {
  return _aiSelectedCount();
}

export function aiExcludedCount(): number {
  const plan = _aiPendingPlan();
  if (!plan) return 0;
  return Math.max(0, plan.items.length - _aiSelectedCount());
}

export function toggleRuleItemExcluded(itemId: string): void {
  _ruleExcludedIds.update((prev) => {
    const next = new Set(prev);
    if (next.has(itemId)) next.delete(itemId);
    else next.add(itemId);
    return next;
  });
}

export function setRuleItemsExcluded(
  itemIds: readonly string[],
  excluded: boolean,
): void {
  _ruleExcludedIds.update((prev) => {
    const next = new Set(prev);
    for (const id of itemIds) {
      if (excluded) next.add(id);
      else next.delete(id);
    }
    return next;
  });
}

export function clearRuleExclusions(): void {
  _ruleExcludedIds.set(new Set());
}

export function selectOnlyRuleItems(itemIds: readonly string[]): void {
  const keep = new Set(itemIds);
  const all = untracked(() => _ruleItemIds());
  const next = new Set<string>();
  for (const id of all) {
    if (!keep.has(id)) next.add(id);
  }
  _ruleExcludedIds.set(next);
}

export function toggleAiItemExcluded(itemId: string): void {
  _aiExcludedIds.update((prev) => {
    const next = new Set(prev);
    if (next.has(itemId)) next.delete(itemId);
    else next.add(itemId);
    return next;
  });
}

export function setAiItemsExcluded(
  itemIds: readonly string[],
  excluded: boolean,
): void {
  _aiExcludedIds.update((prev) => {
    const next = new Set(prev);
    for (const id of itemIds) {
      if (excluded) next.add(id);
      else next.delete(id);
    }
    return next;
  });
}

export function clearAiReviewExclusions(): void {
  _aiExcludedIds.set(new Set());
}

export function selectOnlyAiItems(itemIds: readonly string[]): void {
  const keep = new Set(itemIds);
  const plan = untracked(() => _aiPendingPlan());
  const next = new Set<string>();
  if (plan) {
    for (const item of plan.items) {
      if (!keep.has(item.itemId)) next.add(item.itemId);
    }
  }
  _aiExcludedIds.set(next);
}

export function setDuplicateTitleChoice(itemId: string, title: string): void {
  _duplicateChoices.update((prev) => ({ ...prev, [itemId]: title }));
}

/**
 * Executes the current one-click automated organization plan:
 * strictly writes a versioned safety JSON backup snapshot and persists `library.json`
 * BEFORE committing any in-memory changes. On write failure, aborts cleanly, keeps
 * existing data untouched, preserves the preview, and exposes an idempotent retry entry.
 */
export async function runAutoOrganize(options?: {
  now?: Date;
  selectedItemIds?: readonly string[];
}): Promise<OrganizeRunResult> {
  const fullPlan = untracked(() => _organizePlan());
  const allIds = collectOrganizeItemIds(fullPlan);
  const excluded = untracked(() => _ruleExcludedIds());
  const targetIds = options?.selectedItemIds
    ? options.selectedItemIds.filter((id) => fullPlan.userDataPatch[id] !== undefined)
    : allIds.filter((id) => !excluded.has(id));
  const currentUserData = cloneUserData(untracked(() => _userData()));
  const plan = selectOrganizePlan(fullPlan, targetIds, currentUserData);
  const summary = plan.summary;

  if (untracked(() => _batchApplying())) {
    return { ok: false, applied: false, summary };
  }

  if (summary.totalAffectedItems === 0) {
    _ruleOrganizeError.set(null);
    showToast(allIds.length === 0 ? t("toast.clean") : t("toast.noneSelected"));
    return { ok: true, applied: false, summary };
  }

  _batchApplying.set(true);
  const now = options?.now ?? new Date();
  const baseRevision = _userDataRevision;

  try {
    let backupPath: string;
    if (
      _pendingRuleBackup &&
      _pendingRuleBackup.revision === baseRevision &&
      (await persistencePathExists(_pendingRuleBackup.path))
    ) {
      backupPath = _pendingRuleBackup.path;
    } else {
      try {
        const backupJson = exportBackupJson({
          kind: "rule-organize",
          exportedAt: now.getTime(),
          sources: untracked(() => _sources()),
          userData: currentUserData,
          rules: [...DEFAULT_AUTO_TAG_RULES],
        });
        backupPath = await writeBackupFile(backupJson, {
          kind: "rule-organize",
          now,
        });
        _pendingRuleBackup = { revision: baseRevision, path: backupPath };
      } catch (err) {
        const errInfo = classifyPersistenceError(err);
        _ruleOrganizeError.set({
          operation: "rule-organize",
          error: errInfo,
          failedAt: Date.now(),
        });
        showToast(
          t("toast.batchAborted", { reason: describePersistenceError(errInfo) }),
        );
        return { ok: false, applied: false, summary, error: errInfo };
      }
    }

    await waitForInFlightPersist();
    const nextData = applyOrganizePlan(currentUserData, plan);
    const saveRes = await saveUserDataResult(nextData);
    if (!saveRes.ok) {
      _ruleOrganizeError.set({
        operation: "rule-organize",
        error: saveRes.error,
        failedAt: Date.now(),
      });
      await refreshBackupRecords();
      showToast(
        t("toast.batchAborted", {
          reason: describePersistenceError(saveRes.error),
        }),
      );
      return {
        ok: false,
        applied: false,
        summary,
        backupPath,
        error: saveRes.error,
      };
    }

    _pendingRuleBackup = null;
    _userDataRevision += 1;
    _lastSavedRevision = _userDataRevision;
    _pendingSuccessToast = null;

    const appliedIds = Object.keys(plan.userDataPatch);
    const appliedSet = new Set(appliedIds);
    const excludedCount = Math.max(
      0,
      fullPlan.summary.totalAffectedItems - summary.totalAffectedItems,
    );
    batch(() => {
      _userData.set(nextData);
      _unsavedItemRevisions.set({});
      _saveState.set("saved");
      _saveError.set(null);
      _lastSavedAt.set(Date.now());
      _ruleOrganizeError.set(null);
      _lastOrganizePlan.set(plan);
      _lastAiPlan.set(null);
      _lastAiHealthSnapshot.set({});
      _lastUndoKind.set("rule");
      _lastOrganizeReport.set({
        summary,
        appliedAt: now.getTime(),
        backupPath,
        mode: "rule",
        excludedCount,
        remainingCount: excludedCount,
        appliedItemIds: appliedIds,
      });
      _duplicateChoices.update((prev) => {
        const next: Record<string, string> = {};
        for (const [id, title] of Object.entries(prev)) {
          if (!appliedSet.has(id)) next[id] = title;
        }
        return next;
      });
      _ruleExcludedIds.update((prev) => {
        const next = new Set<string>();
        for (const id of prev) {
          if (!appliedSet.has(id)) next.add(id);
        }
        return next;
      });
    });
    await refreshBackupRecords();

    const parts: string[] = [];
    if (summary.tagsAddedCount > 0) parts.push(t("toast.tags", { count: summary.tagsAddedCount }));
    if (summary.duplicateMergeCount > 0)
      parts.push(t("toast.groups", { count: summary.duplicateMergeCount }));
    if (summary.titleCleanCount > 0)
      parts.push(t("toast.titles", { count: summary.titleCleanCount }));
    if (summary.staleCount > 0) parts.push(t("toast.archived", { count: summary.staleCount }));

    showToast(
      excludedCount > 0
        ? t("toast.organizedBatch", {
            count: summary.totalAffectedItems,
            excluded: excludedCount,
            details: parts.join(" · "),
          })
        : t("toast.organized", {
            count: summary.totalAffectedItems,
            details: parts.join(" · "),
          }),
    );
    return { ok: true, applied: true, summary, backupPath };
  } finally {
    finishBatch();
  }
}

/**
 * Idempotent retry entry after a failed rule-based organize attempt.
 */
export async function retryRuleOrganize(options?: {
  now?: Date;
}): Promise<OrganizeRunResult> {
  if (!untracked(() => _ruleOrganizeError())) {
    return {
      ok: true,
      applied: false,
      summary: untracked(() => _organizePlan()).summary,
    };
  }
  return runAutoOrganize(options);
}

async function persistProvidersNow(): Promise<boolean> {
  if (_persistProvidersTimer !== undefined) {
    clearTimeout(_persistProvidersTimer);
    _persistProvidersTimer = undefined;
  }
  return saveProviderInstances(
    untracked(() => _aiProviderInstances()),
    undefined,
    { preserveLegacyKeys: _credentialManager.getPendingLegacyMap() },
  );
}

function schedulePersistProviders(): void {
  if (_persistProvidersTimer !== undefined) {
    clearTimeout(_persistProvidersTimer);
  }
  _persistProvidersTimer = setTimeout(() => {
    _persistProvidersTimer = undefined;
    void persistProvidersNow();
  }, 200) as unknown as number;
}

/**
 * Probes all configured AI provider instances (or a single specified instance) in parallel.
 */
let currentProbe: Promise<void> | null = null;

function invalidateProvider(id: string): void {
  _aiProviderStatuses.update((prev) => {
    const next = { ...prev };
    delete next[id];
    return next;
  });
}

export async function refreshAiProviders(
  onlyInstanceId?: string,
): Promise<Record<string, AiProviderProbeStatus>> {
  // Do not drop a login refresh or a newly added account while another probe runs.
  while (currentProbe) await currentProbe;
  const all = untracked(() => _aiProviderInstances());
  const targets = all.filter((i) => !onlyInstanceId || i.id === onlyInstanceId);
  if (!targets.length) return untracked(() => _aiProviderStatuses());

  _aiProbing.set(true);
  currentProbe = (async () => {
    const availability = await _credentialManager.checkAvailability(true);
    const credStates: Record<string, ProviderCredentialState> = {};
    for (const inst of targets) {
      if (inst.kind === "openai-compatible") {
        if (inst.credentialRef) {
          await _credentialManager.verifyStoredRef(inst.credentialRef);
        }
        credStates[inst.id] = _credentialManager.getStorageState(
          inst.id,
          inst.credentialRef,
        );
      }
    }

    const valid = targets.filter((i) => !googleConfigIssue(i, all));
    const probed = valid.length
      ? await probeAiProviderInstances(valid, credStates)
      : {};
    const now = Date.now();
    const latest = untracked(() => _aiProviderInstances());
    const updates: Record<string, AiProviderProbeStatus> = {};
    for (const inst of targets) {
      const live = latest.find((i) => i.id === inst.id);
      if (!live || live.configDir !== inst.configDir || live.binaryPath !== inst.binaryPath ||
          live.enabled !== inst.enabled || live.kind !== inst.kind) continue;
      const hint = googleConfigIssue(live, latest);
      if (hint) {
        updates[inst.id] = { instanceId: inst.id, kind: inst.kind, installed: false,
          ready: false, authStatus: "check_failed", checkedAt: now,
          get hint() { return googleConfigIssue(live, latest); } };
      } else if (probed[inst.id]) {
        updates[inst.id] = probed[inst.id]!;
      }
    }
    batch(() => {
      // A background probe can reorder automatic candidates during review.
      if (untracked(_aiConfirmOpen)) {
        const choice = untracked(_aiProviderChoice);
        const statuses = untracked(_aiProviderStatuses);
        const before = resolveRunnableProviders(latest, statuses, choice)[0];
        const after = resolveRunnableProviders(latest, { ...statuses, ...updates }, choice)[0];
        if (before?.id !== after?.id) cancelAiOrganizeConfirm();
      }
      _aiProviderStatuses.update((prev) => ({ ...prev, ...updates }));
      _aiProvidersCheckedAt.set(now);
      _credentialAvailability.set(availability);
      _credentialRevision.update((n) => n + 1);
      const selected = untracked(() => _aiProviderChoice());
      if (updates[selected]?.kind === "google" && updates[selected]?.ready) _aiError.set(null);
    });
  })();
  try {
    await currentProbe;
    return untracked(() => _aiProviderStatuses());
  } finally {
    currentProbe = null;
    _aiProbing.set(false);
  }
}

export async function loginGoogleProvider(id: string): Promise<void> {
  const all = untracked(() => _aiProviderInstances());
  const inst = all.find((i) => i.id === id);
  const path = untracked(() => _aiProviderStatuses())[id]?.path;
  if (!inst?.enabled || !path || googleConfigIssue(inst, all)) {
    showToast(t("toast.checkDir"));
    return;
  }
  showToast(await launchGoogleLogin(inst, path)
    ? t("toast.signIn")
    : t("toast.terminal"));
}

export function toggleAiProviderEnabled(id: string, enabled: boolean): void {
  if (!enabled) disconnectXProvider(id);
  batch(() => {
    _aiProviderInstances.update((list) =>
      list.map((inst) => (inst.id === id ? { ...inst, enabled } : inst)),
    );
    invalidateProvider(id);
    _aiConfirmOpen.set(false);
    if (!enabled) {
      _aiAuthorizedFallbackIds.update((prev) => prev.filter((x) => x !== id));
      if (untracked(() => _aiProviderChoice()) === id) {
        _aiProviderChoice.set("auto");
        _aiAllowFallback.set(false);
        _aiAuthorizedFallbackIds.set([]);
      }
    }
  });
  schedulePersistProviders();
  if (enabled) {
    void refreshAiProviders(id);
  }
}

export function updateAiProviderInstance(
  id: string,
  patch: Partial<AiProviderInstance>,
): void {
  const current = _aiProviderInstances().find(p => p.id === id);
  if (current && (["kind", "apiBaseUrl", "binaryPath", "configDir", "credentialRef", "defaultModel", "enabled"] as const)
    .some(key => key in patch && current[key] !== patch[key])) disconnectXProvider(id);
  if ("binaryPath" in patch || "configDir" in patch) invalidateProvider(id);
  // Defensively ensure no plaintext apiKey can ever be attached via untyped callers.
  const safePatch = { ...patch } as Record<string, unknown>;
  delete safePatch.apiKey;
  batch(() => {
    _aiProviderInstances.update((list) =>
      list.map((inst) => (inst.id === id ? { ...inst, ...safePatch, id } : inst)),
    );
    _aiConfirmOpen.set(false);
  });
  schedulePersistProviders();
}

export async function saveProviderApiKey(
  id: string,
  rawSecret: string,
  mode: "keychain" | "session" = "keychain",
): Promise<SaveCredentialResult> {
  const target = untracked(() => _aiProviderInstances()).find((i) => i.id === id);
  if (!target || target.kind !== "openai-compatible") {
    return {
      ok: false,
      mode: "none",
      backend: untracked(() => _credentialAvailability()).backend,
      errorCode: "invalid_provider",
    };
  }

  _credentialSaving.set(true);
  _credentialSaveError.set(null);
  try {
    const res = await _credentialManager.saveSecret(id, rawSecret, {
      existingRef: target.credentialRef,
      mode,
    });
    if (!res.ok) {
      batch(() => {
        _credentialSaveError.set(res.errorCode ?? "keychain_write_failed");
        bumpCredentialState();
      });
      showToast(t("toast.keySaveFailed"));
      return res;
    }

    batch(() => {
      _aiProviderInstances.update((list) =>
        list.map((inst) =>
          inst.id === id
            ? {
                ...inst,
                credentialRef:
                  res.mode === "keychain" ? res.credentialRef : undefined,
              }
            : inst,
        ),
      );
      _credentialSaveError.set(null);
      bumpCredentialState();
    });
    await persistProvidersNow();
    showToast(
      res.mode === "keychain"
        ? t("toast.keySavedSystem")
        : t("toast.keySavedSession"),
    );
    void refreshAiProviders(id);
    return res;
  } finally {
    _credentialSaving.set(false);
  }
}

export async function deleteProviderApiKey(id: string): Promise<boolean> {
  const target = untracked(() => _aiProviderInstances()).find((i) => i.id === id);
  if (!target || target.kind !== "openai-compatible") return false;

  _credentialSaving.set(true);
  _credentialSaveError.set(null);
  try {
    const del = await _credentialManager.deleteSecret(id, target.credentialRef);
    batch(() => {
      _aiProviderInstances.update((list) =>
        list.map((inst) =>
          inst.id === id ? { ...inst, credentialRef: undefined } : inst,
        ),
      );
      bumpCredentialState();
    });
    await persistProvidersNow();
    showToast(
      del.keychainDeleted
        ? t("toast.keyDeleted")
        : t("toast.keyDeletedPartial"),
    );
    void refreshAiProviders(id);
    return true;
  } finally {
    _credentialSaving.set(false);
  }
}

export async function retryMigrateProviderApiKey(id: string): Promise<boolean> {
  const target = untracked(() => _aiProviderInstances()).find((i) => i.id === id);
  const legacySecret = _credentialManager.getPendingLegacySecret(id);
  if (!target || target.kind !== "openai-compatible" || !legacySecret) {
    return false;
  }

  _credentialSaving.set(true);
  _credentialSaveError.set(null);
  try {
    await _credentialManager.checkAvailability(true);
    const res = await _credentialManager.migrateLegacyKey(
      id,
      legacySecret,
      target.credentialRef,
    );
    if (!res.ok || !res.credentialRef) {
      batch(() => {
        _credentialSaveError.set(res.errorCode ?? "migration_failed");
        bumpCredentialState();
      });
      showToast(t("toast.keyMigrationRetryFailed"));
      return false;
    }

    const prevRef = target.credentialRef;
    _aiProviderInstances.update((list) =>
      list.map((inst) =>
        inst.id === id ? { ...inst, credentialRef: res.credentialRef } : inst,
      ),
    );
    const persisted = await persistProvidersNow();
    if (!persisted) {
      await _credentialManager.rollbackMigratedKey(
        id,
        legacySecret,
        res.credentialRef,
        "config_save_failed",
      );
      batch(() => {
        _aiProviderInstances.update((list) =>
          list.map((inst) =>
            inst.id === id ? { ...inst, credentialRef: prevRef } : inst,
          ),
        );
        _credentialSaveError.set("config_save_failed");
        bumpCredentialState();
      });
      showToast(t("toast.keyMigrationRetryFailed"));
      return false;
    }

    bumpCredentialState();
    showToast(t("toast.keyMigrated"));
    void refreshAiProviders(id);
    return true;
  } finally {
    _credentialSaving.set(false);
  }
}

export async function usePendingLegacyKeyForSession(
  id: string,
): Promise<boolean> {
  const target = untracked(() => _aiProviderInstances()).find((i) => i.id === id);
  if (!target || target.kind !== "openai-compatible") return false;
  const converted = _credentialManager.convertPendingLegacyToSession(id);
  if (!converted) return false;

  batch(() => {
    _aiProviderInstances.update((list) =>
      list.map((inst) =>
        inst.id === id ? { ...inst, credentialRef: undefined } : inst,
      ),
    );
    _credentialSaveError.set(null);
    bumpCredentialState();
  });
  await persistProvidersNow();
  showToast(t("toast.keyConvertedSession"));
  void refreshAiProviders(id);
  return true;
}

export function addAiProviderInstance(
  kind: AiProviderKind,
  customName?: string,
): AiProviderInstance {
  const existing = untracked(() => _aiProviderInstances());
  const created = createProviderInstance(kind, existing, customName);
  batch(() => {
    _aiProviderInstances.set([...existing, created]);
    _selectedProviderId.set(created.id);
  });
  schedulePersistProviders();
  showToast(t("toast.providerAdded", { name: created.displayName }));
  void refreshAiProviders(created.id);
  return created;
}

function disconnectXProvider(id: string) {
  for (const [account, provider] of Object.entries(xAssistant.bindings())) {
    if (provider === id) xAssistant.configure(account);
  }
}

export function removeAiProviderInstance(id: string): boolean {
  const existing = untracked(() => _aiProviderInstances());
  if (existing.length <= 1) {
    showToast(t("toast.lastProvider"));
    return false;
  }
  const target = existing.find((i) => i.id === id);
  if (!target) return false;
  const remaining = existing.filter((i) => i.id !== id);
  disconnectXProvider(id);
  if (target.kind === "openai-compatible") {
    void _credentialManager.deleteSecret(id, target.credentialRef).then(() => {
      bumpCredentialState();
    });
  }
  batch(() => {
    _aiProviderInstances.set(remaining);
    _aiProviderStatuses.update((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    if (untracked(() => _selectedProviderId()) === id) {
      _selectedProviderId.set(remaining[0]!.id);
    }
    if (untracked(() => _aiProviderChoice()) === id) {
      _aiProviderChoice.set("auto");
      _aiAllowFallback.set(false);
      _aiAuthorizedFallbackIds.set([]);
    } else {
      _aiAuthorizedFallbackIds.update((prev) => prev.filter((x) => x !== id));
    }
    _aiConfirmOpen.set(false);
  });
  schedulePersistProviders();
  showToast(t("toast.providerRemoved", { name: target.displayName }));
  return true;
}

export function resetAiProviderInstance(id: string): void {
  const target = untracked(() => _aiProviderInstances()).find((i) => i.id === id);
  if (!target) return;
  disconnectXProvider(id);
  const meta = AI_PROVIDER_KIND_META[target.kind];
  if (target.kind === "openai-compatible") {
    void _credentialManager.deleteSecret(id, target.credentialRef).then(() => {
      bumpCredentialState();
    });
  }
  invalidateProvider(id);
  _aiProviderInstances.update((list) =>
    list.map((inst) =>
      inst.id === id
        ? {
            id: inst.id,
            kind: inst.kind,
            displayName: inst.builtIn ? meta.defaultName : inst.displayName,
            enabled: inst.enabled,
            builtIn: inst.builtIn,
            ...(inst.kind === "google" && !inst.builtIn
              ? { configDir: `~/.zbin-chrom/accounts/${inst.id}-${Date.now()}` }
              : {}),
            ...(inst.kind === "openai-compatible"
              ? {
                  apiBaseUrl: "http://127.0.0.1:11434/v1",
                  defaultModel: "qwen2.5:7b",
                }
              : {}),
          }
        : inst,
    ),
  );
  schedulePersistProviders();
  showToast(t("toast.reset", { name: target.displayName }));
  void refreshAiProviders(id);
}

export async function copyProviderLoginCommand(command: string): Promise<void> {
  try {
    await Clipboard.writeText(command);
    showToast(t("toast.commandCopied"));
  } catch {
    showToast(t("toast.commandFailed"));
  }
}

/**
 * Validates prerequisites and opens the pre-execution confirmation panel without
 * issuing any website fetch or AI model call.
 */
export function requestAiOrganizeConfirm(): boolean {
  if (untracked(() => _aiRunning())) return false;

  const scopeRes = untracked(() => _aiScopeResolution());
  if (scopeRes.baseCount === 0) {
    showToast(t("toast.noItems"));
    return false;
  }

  const all = untracked(() => _aiProviderInstances());
  const choice = untracked(() => _aiProviderChoice());
  const statuses = untracked(() => _aiProviderStatuses());
  const runnable = resolveRunnableProviders(all, statuses, choice);
  if (!runnable.length && all.some((i) => i.kind === "google" && i.enabled)) {
    _aiError.set(statuses[choice]?.hint || "worker.signIn");
    return false;
  }
  if (runnable.length === 0) {
    showToast(t("toast.enable"));
    return false;
  }

  batch(() => {
    _aiError.set(null);
    setAiAllowFallback(false);
    _aiConfirmOpen.set(true);
  });
  return true;
}

/**
 * Cancels the pre-execution confirmation panel without issuing any website fetch or model call.
 */
export function cancelAiOrganizeConfirm(): void {
  batch(() => {
    _aiConfirmOpen.set(false);
    setAiAllowFallback(false);
    _aiFetchSiteInfo.set(false);
  });
}

/**
 * Starts the AI organization workflow strictly with the user-confirmed scope,
 * isolated mixed records, website-fetch choice, and authorized provider list.
 */
export async function startAiOrganize(): Promise<void> {
  if (untracked(() => _aiRunning() || !_aiConfirmOpen())) return;

  const consent = untracked(() => _aiConsentPlan());
  const targetItems = consent.scopeResolution.items;
  if (targetItems.length === 0) {
    showToast(t("toast.noItems"));
    return;
  }

  const all = untracked(() => _aiProviderInstances());
  const choice = untracked(() => _aiProviderChoice());
  const statuses = untracked(() => _aiProviderStatuses());
  const authorizedInstances = consent.authorizedInstances;
  if (!authorizedInstances.length && all.some((i) => i.kind === "google" && i.enabled)) {
    _aiError.set(statuses[choice]?.hint || "worker.signIn");
    return;
  }
  if (authorizedInstances.length === 0) {
    showToast(t("toast.enable"));
    return;
  }

  _pendingAiBackup = null;
  const allowFailover =
    consent.allowFallback && authorizedInstances.length > 1;
  const authorizedInstanceIds = authorizedInstances.map((i) => i.id);

  batch(() => {
    _aiConfirmOpen.set(false);
    setAiAllowFallback(false);
    _aiFetchSiteInfo.set(false);
    _aiRunning.set(true);
    _aiError.set(null);
    _aiApplyError.set(null);
    _aiPendingPlan.set(null);
    _aiExcludedIds.set(new Set());
    _aiProgress.set({
      phase: consent.fetchSiteInfo ? "fetching" : "analyzing",
      get message() { return t("toast.preparing", { name: authorizedInstances[0]!.displayName }); },
      done: 0,
      total: targetItems.length,
    });
  });

  const handle = startAiBookmarkOrganize({
    items: targetItems,
    currentUserData: untracked(() => _userData()),
    instruction: untracked(aiInstruction),
    instances: authorizedInstances,
    fetchSiteInfo: consent.fetchSiteInfo,
    allowFailover,
    authorizedInstanceIds,
    credentialManager: _credentialManager,
    onProgress: (p) => _aiProgress.set(p),
    onGoogleAuthError: (id, hint) => {
      const original = authorizedInstances.find((i) => i.id === id);
      const live = untracked(() => _aiProviderInstances()).find((i) => i.id === id);
      if (!live?.enabled || live.binaryPath !== original?.binaryPath || live.configDir !== original?.configDir) return;
      _aiProviderStatuses.update((prev) => ({
        ...prev,
        [id]: { ...prev[id], instanceId: id, kind: "google", installed: true, ready: false,
          identity: undefined, authMethodLabel: undefined, authStatus: "unauthenticated", hint, checkedAt: Date.now() },
      }));
    },
    onPartialPlan: (partial) => _aiPendingPlan.set(partial),
  });
  _activeAiHandle = handle;

  try {
    const plan = await handle.promise;
    batch(() => {
      _aiPendingPlan.set(plan);
      _aiRunning.set(false);
      _aiError.set(null);
    });
    const provName =
      plan.providerDisplayName ||
      (plan.providerUsed === "google"
        ? "Google (Gemini)"
        : plan.providerUsed === "claude"
          ? "Claude"
          : "Codex (OpenAI)");
    const secStr =
      plan.elapsedMs > 0 ? ` · ${(plan.elapsedMs / 1000).toFixed(1)}s` : "";
    showToast(
      t("toast.preview", { name: provName, count: plan.items.length, time: secStr }),
    );
  } catch (err) {
    const knownSecrets = _credentialManager.collectKnownSecretsForRedaction();
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactSecrets(rawMsg, knownSecrets);
    batch(() => {
      _aiRunning.set(false);
      _aiProgress.set(null);
      if (rawMsg !== "worker.cancelled") {
        _aiError.set(
          err instanceof AiRunError
            ? new AiRunError(() => redactSecrets(err.describe(), knownSecrets))
            : safeMsg,
        );
      }
    });
    showToast(redactSecrets(providerText(safeMsg), knownSecrets));
  } finally {
    if (_activeAiHandle === handle) {
      _activeAiHandle = null;
    }
  }
}

export function cancelAiOrganize(): void {
  if (_activeAiHandle) {
    _activeAiHandle.cancel();
    _activeAiHandle = null;
  }
  batch(() => {
    _aiRunning.set(false);
    _aiProgress.set(null);
  });
}

export function discardPendingAiPlan(): void {
  _pendingAiBackup = null;
  batch(() => {
    _aiPendingPlan.set(null);
    _aiExcludedIds.set(new Set());
    _aiProgress.set(null);
    _aiApplyError.set(null);
  });
}

/**
 * Applies the generated AI organization preview plan:
 * strictly requires both the versioned `"ai-organize"` safety backup AND `library.json`
 * persistence to succeed before mutating state or discarding the preview.
 * On failure, existing data is untouched, the preview stays open, and retry applies only once.
 */
export async function applyPendingAiPlan(options?: {
  now?: Date;
  selectedItemIds?: readonly string[];
}): Promise<boolean> {
  if (untracked(() => _batchApplying())) return false;
  const fullPlan = untracked(() => _aiPendingPlan());
  if (!fullPlan || fullPlan.items.length === 0 || _appliedAiPlans.has(fullPlan)) return false;

  const excluded = untracked(() => _aiExcludedIds());
  const targetIds = options?.selectedItemIds
    ? options.selectedItemIds
    : fullPlan.items
        .map((item) => item.itemId)
        .filter((id) => !excluded.has(id));
  const currentUserData = cloneUserData(untracked(() => _userData()));
  const plan = selectAiOrganizePlan(fullPlan, targetIds, currentUserData);
  if (plan.items.length === 0) {
    showToast(t("toast.noneSelected"));
    return false;
  }

  _batchApplying.set(true);
  const now = options?.now ?? new Date();
  const baseRevision = _userDataRevision;
  const provLabel =
    plan.providerDisplayName ||
    (plan.providerUsed === "google"
      ? t("toast.googleName")
      : plan.providerUsed === "claude"
        ? t("toast.claudeName")
        : t("toast.codexName"));

  try {
    let backupPath: string;
    if (
      _pendingAiBackup &&
      _pendingAiBackup.plan === fullPlan &&
      _pendingAiBackup.revision === baseRevision &&
      (await persistencePathExists(_pendingAiBackup.path))
    ) {
      backupPath = _pendingAiBackup.path;
    } else {
      try {
        const backupJson = exportBackupJson({
          kind: "ai-organize",
          label: provLabel,
          exportedAt: now.getTime(),
          sources: untracked(() => _sources()),
          userData: currentUserData,
          rules: [...DEFAULT_AUTO_TAG_RULES],
        });
        backupPath = await writeBackupFile(backupJson, {
          kind: "ai-organize",
          now,
        });
        _pendingAiBackup = { plan: fullPlan, revision: baseRevision, path: backupPath };
      } catch (err) {
        const errInfo = classifyPersistenceError(err);
        _aiApplyError.set({
          operation: "ai-organize",
          error: errInfo,
          failedAt: Date.now(),
        });
        showToast(
          t("toast.batchAborted", { reason: describePersistenceError(errInfo) }),
        );
        return false;
      }
    }

    await waitForInFlightPersist();
    const appliedPlan = { ...plan, ...prepareAiChanges(plan.items, currentUserData) };
    const nextData = applyAiOrganizePlan(currentUserData, appliedPlan);
    const saveRes = await saveUserDataResult(nextData);
    if (!saveRes.ok) {
      _aiApplyError.set({
        operation: "ai-organize",
        error: saveRes.error,
        failedAt: Date.now(),
      });
      await refreshBackupRecords();
      showToast(
        t("toast.batchAborted", {
          reason: describePersistenceError(saveRes.error),
        }),
      );
      return false;
    }

    const tagsAddedCount = plan.items.reduce(
      (acc, item) => acc + item.addedTags.length,
      0,
    );
    const titleCleanCount = plan.items.filter(
      (item) => item.afterTitle !== item.beforeTitle,
    ).length;

    const appliedIds = plan.items.map((item) => item.itemId);
    const remainingPlan = removeItemsFromAiPlan(fullPlan, appliedIds);
    const remainingCount = remainingPlan?.items.length ?? 0;
    const excludedCount = Math.max(0, fullPlan.items.length - plan.items.length);
    const prevHealthMap = untracked(() => _healthMap());
    const healthSnapshot: Record<string, HealthState | undefined> = {};
    for (const canon of plan.deadCanonicalUrls) {
      healthSnapshot[canon] = prevHealthMap[canon];
    }

    if (!remainingPlan) _appliedAiPlans.add(fullPlan);
    _pendingAiBackup = null;
    _userDataRevision += 1;
    _lastSavedRevision = _userDataRevision;
    _pendingSuccessToast = null;

    batch(() => {
      _userData.set(nextData);
      _unsavedItemRevisions.set({});
      _saveState.set("saved");
      _saveError.set(null);
      _lastSavedAt.set(Date.now());
      _aiApplyError.set(null);
      if (plan.deadCanonicalUrls.length > 0) {
        _healthMap.update((prev) => {
          const next = { ...prev };
          for (const canon of plan.deadCanonicalUrls) {
            next[canon] = "dead";
          }
          return next;
        });
      }
      _lastAiPlan.set(appliedPlan);
      _lastAiHealthSnapshot.set(healthSnapshot);
      _lastOrganizePlan.set(null);
      _lastUndoKind.set("ai");
      _aiPendingPlan.set(remainingPlan);
      _aiExcludedIds.set(
        remainingPlan
          ? new Set(
              remainingPlan.items
                .map((item) => item.itemId)
                .filter((id) => excluded.has(id)),
            )
          : new Set(),
      );
      _aiProgress.set(null);
      _lastOrganizeReport.set({
        summary: {
          totalAffectedItems: plan.items.length,
          autoTagCount: plan.items.length,
          tagsAddedCount,
          duplicateMergeCount: 0,
          titleCleanCount,
          staleCount: plan.deadCanonicalUrls.length,
          healthBefore: 0,
          healthAfter: 100,
        },
        appliedAt: now.getTime(),
        backupPath,
        mode: "ai",
        providerLabel: provLabel,
        excludedCount,
        remainingCount,
        appliedItemIds: appliedIds,
      });
    });
    await refreshBackupRecords();

    showToast(
      remainingCount > 0
        ? t("toast.appliedBatch", {
            name: provLabel,
            count: plan.items.length,
            remaining: remainingCount,
          })
        : t("toast.applied", { name: provLabel, count: plan.items.length }),
    );
    return true;
  } finally {
    finishBatch();
  }
}

/**
 * Idempotent retry entry after a failed AI organize apply attempt.
 */
export async function retryApplyPendingAiPlan(options?: {
  now?: Date;
}): Promise<boolean> {
  if (!untracked(() => _aiApplyError()) || !untracked(() => _aiPendingPlan())) {
    return false;
  }
  return applyPendingAiPlan(options);
}

/**
 * Restores library metadata (`userData`) from a selected time-ordered backup recovery point.
 * Creates a `"pre-restore"` safety snapshot by default and persists `library.json` BEFORE
 * mutating in-memory state so failed restores never corrupt existing data.
 */
export async function restoreBackupRecord(
  recordIdOrPath: string,
  options?: { createSafetyBackup?: boolean; now?: Date },
): Promise<RestoreBackupResult> {
  if (untracked(() => _batchApplying())) {
    return { ok: false, restoredCount: 0 };
  }

  const existingRecord = untracked(() => _backupRecords()).find(
    (r) => r.id === recordIdOrPath || r.path === recordIdOrPath,
  );
  const filePath = existingRecord?.path ?? recordIdOrPath;

  _batchApplying.set(true);
  let payload;
  try {
    payload = await readBackupRecord(filePath);
  } catch (err) {
    const errInfo = classifyPersistenceError(err, filePath);
    _restoreError.set({
      operation: "restore-backup",
      error: errInfo,
      failedAt: Date.now(),
      targetId: recordIdOrPath,
    });
    showToast(
      err instanceof BackupParseError
        ? t("importFile.invalidBackup")
        : t("toast.restoreFailed", { reason: describePersistenceError(errInfo) }),
    );
    finishBatch();
    return { ok: false, restoredCount: 0, error: errInfo };
  }

  const now = options?.now ?? new Date();
  const createSafetyBackup = options?.createSafetyBackup ?? true;
  const baseRevision = _userDataRevision;
  const currentUserData = cloneUserData(untracked(() => _userData()));

  try {
    let safetyBackupPath: string | null = null;
    if (createSafetyBackup) {
      if (
        _pendingRestoreBackup &&
        _pendingRestoreBackup.targetPath === filePath &&
        _pendingRestoreBackup.revision === baseRevision &&
        (await persistencePathExists(_pendingRestoreBackup.path))
      ) {
        safetyBackupPath = _pendingRestoreBackup.path;
      } else {
        try {
          const safetyJson = exportBackupJson({
            kind: "pre-restore",
            label: basename(filePath),
            exportedAt: now.getTime(),
            sources: untracked(() => _sources()),
            userData: currentUserData,
            rules: [...DEFAULT_AUTO_TAG_RULES],
          });
          safetyBackupPath = await writeBackupFile(safetyJson, {
            kind: "pre-restore",
            now,
          });
          _pendingRestoreBackup = {
            targetPath: filePath,
            revision: baseRevision,
            path: safetyBackupPath,
          };
        } catch (err) {
          const errInfo = classifyPersistenceError(err);
          _restoreError.set({
            operation: "restore-backup",
            error: errInfo,
            failedAt: Date.now(),
            targetId: recordIdOrPath,
          });
          showToast(
            t("toast.restoreFailed", { reason: describePersistenceError(errInfo) }),
          );
          return { ok: false, restoredCount: 0, error: errInfo };
        }
      }
    }

    await waitForInFlightPersist();
    const restoredData = cloneUserData(payload.userData);
    const saveRes = await saveUserDataResult(restoredData);
    if (!saveRes.ok) {
      _restoreError.set({
        operation: "restore-backup",
        error: saveRes.error,
        failedAt: Date.now(),
        targetId: recordIdOrPath,
      });
      await refreshBackupRecords();
      showToast(
        t("toast.restoreFailed", {
          reason: describePersistenceError(saveRes.error),
        }),
      );
      return {
        ok: false,
        restoredCount: 0,
        backupPath: safetyBackupPath,
        error: saveRes.error,
      };
    }

    _pendingRuleBackup = null;
    _pendingAiBackup = null;
    _pendingAutoTagBackup = null;
    _pendingRestoreBackup = null;
    _userDataRevision += 1;
    _lastSavedRevision = _userDataRevision;
    _pendingSuccessToast = null;

    batch(() => {
      _userData.set(restoredData);
      _unsavedItemRevisions.set({});
      _saveState.set("saved");
      _saveError.set(null);
      _lastSavedAt.set(Date.now());
      _restoreError.set(null);
      _ruleOrganizeError.set(null);
      _aiApplyError.set(null);
      _autoTagError.set(null);
      _lastOrganizePlan.set(null);
      _lastAiPlan.set(null);
      _lastUndoKind.set(null);
      _lastOrganizeReport.set(null);
    });
    await refreshBackupRecords();

    const restoredCount = Object.keys(restoredData).length;
    showToast(t("toast.backupRestored", { count: restoredCount }));
    return {
      ok: true,
      restoredCount,
      backupPath: safetyBackupPath,
      restoredFrom: filePath,
    };
  } finally {
    finishBatch();
  }
}

export async function retryRestoreBackup(options?: {
  createSafetyBackup?: boolean;
  now?: Date;
}): Promise<RestoreBackupResult> {
  const err = untracked(() => _restoreError());
  if (!err?.targetId) return { ok: false, restoredCount: 0 };
  return restoreBackupRecord(err.targetId, options);
}

/**
 * Reverts the most recent one-click organization (either rule-based or AI-generated) back to its exact prior state.
 * Persists `library.json` BEFORE mutating state or clearing the undo handle.
 */
export async function undoLastOrganize(): Promise<boolean> {
  if (untracked(() => _batchApplying())) return false;
  const kind = untracked(() => _lastUndoKind());
  if (!kind) return false;

  const currentUserData = cloneUserData(untracked(() => _userData()));
  let restored: UserData;
  let undoneCount = 0;
  if (kind === "ai") {
    const plan = untracked(() => _lastAiPlan());
    if (!plan) return false;
    undoneCount = plan.items.length;
    restored = revertAiOrganizePlan(currentUserData, plan);
  } else {
    const plan = untracked(() => _lastOrganizePlan());
    if (!plan) return false;
    undoneCount = plan.summary.totalAffectedItems;
    restored = revertOrganizePlan(currentUserData, plan);
  }

  _batchApplying.set(true);
  try {
    await waitForInFlightPersist();
    const saveRes = await saveUserDataResult(restored);
    if (!saveRes.ok) {
      _ruleOrganizeError.set({
        operation: "undo-organize",
        error: saveRes.error,
        failedAt: Date.now(),
      });
      showToast(
        t("toast.undoFailed", {
          reason: describePersistenceError(saveRes.error),
        }),
      );
      return false;
    }

    _userDataRevision += 1;
    _lastSavedRevision = _userDataRevision;
    _pendingSuccessToast = null;
    batch(() => {
      _userData.set(restored);
      if (kind === "ai") {
        const snap = untracked(() => _lastAiHealthSnapshot());
        const keys = Object.keys(snap);
        if (keys.length > 0) {
          _healthMap.update((prev) => {
            const next = { ...prev };
            for (const canon of keys) {
              if (snap[canon] === undefined) delete next[canon];
              else next[canon] = snap[canon]!;
            }
            return next;
          });
        }
      }
      _unsavedItemRevisions.set({});
      _saveState.set("saved");
      _saveError.set(null);
      _lastSavedAt.set(Date.now());
      _ruleOrganizeError.set(null);
      _lastAiPlan.set(null);
      _lastAiHealthSnapshot.set({});
      _lastOrganizePlan.set(null);
      _lastUndoKind.set(null);
      _lastOrganizeReport.set(null);
    });
    showToast(
      kind === "ai"
        ? t("toast.undoAIBatch", { count: undoneCount })
        : t("toast.undoBatch", { count: undoneCount }),
    );
    return true;
  } finally {
    finishBatch();
  }
}

export function importNetscapeHtml(
  html: string,
  sourceName: string = t("toast.defaultSource"),
): number {
  const normalized = normalizeImportContent(html);
  const contentHash = sha256Hex(normalized);
  const sourceId = `imported:html-${contentHash.slice(0, 16)}`;
  const parsed = parseNetscapeHtml(
    normalized,
    sourceId,
    untracked(() => _normalizeOptions()),
  );
  if (parsed.bookmarks.length === 0) {
    showToast(t("toast.noHtml"));
    return 0;
  }

  const now = Date.now();
  const newSource: Source = {
    id: sourceId,
    browser: "chrome",
    profileDir: sourceName,
    name: sourceName,
    origin: "imported",
    bookmarksPath: `imported://${sourceName}`,
    enabled: true,
    lastSyncedAt: now,
    contentHash,
    importFileName: sourceName,
  };

  batch(() => {
    _sources.update((prev) => [
      ...prev.filter((s) => s.id !== sourceId),
      newSource,
    ]);
    _rawBookmarks.update((prev) => [
      ...prev.filter((b) => b.sourceId !== sourceId),
      ...parsed.bookmarks,
    ]);
    if (Object.keys(parsed.tagsByCanonicalUrl).length > 0) {
      _userData.update((prev) => {
        const next: UserData = { ...prev };
        for (const [canon, tags] of Object.entries(parsed.tagsByCanonicalUrl)) {
          const id = fnv1aHex(canon);
          const existing = next[id] ?? {};
          next[id] = {
            ...existing,
            tags: Array.from(new Set([...(existing.tags ?? []), ...tags])),
          };
        }
        return next;
      });
    }
  });
  schedulePersist({ immediate: true });
  showToast(t("toast.html", { count: parsed.bookmarks.length, source: sourceName }));
  return parsed.bookmarks.length;
}

export function userDataSnapshot(): UserData {
  return cloneUserData(untracked(() => _userData()));
}

export function setPersistDebounceMsForTesting(ms: number): void {
  _persistDebounceMs = Math.max(0, ms);
}

export function seedLibraryForTesting(params: {
  sources: readonly Source[];
  rawBookmarks: readonly RawBookmark[];
  userData?: UserData;
  healthMap?: Record<string, HealthState>;
}): void {
  clearPersistTimer();
  _pendingSuccessToast = null;
  _pendingRuleBackup = null;
  _pendingAiBackup = null;
  _pendingAutoTagBackup = null;
  _pendingRestoreBackup = null;
  _initializedUserData = true;
  _userDataRevision = 0;
  _lastSavedRevision = 0;
  batch(() => {
    _sources.set(params.sources.map((s) => ({ ...s })));
    _rawBookmarks.set(
      params.rawBookmarks.map((b) => ({
        ...b,
        folderPath: [...b.folderPath],
      })),
    );
    _userData.set(cloneUserData(params.userData ?? {}));
    _healthMap.set({ ...(params.healthMap ?? {}) });
    _unsavedItemRevisions.set({});
    _saveState.set("idle");
    _saveError.set(null);
    _ruleOrganizeError.set(null);
    _aiApplyError.set(null);
    _autoTagError.set(null);
    _restoreError.set(null);
    _aiPendingPlan.set(null);
    _lastOrganizePlan.set(null);
    _lastAiPlan.set(null);
    _lastUndoKind.set(null);
    _lastOrganizeReport.set(null);
    _duplicateChoices.set({});
    _backupRecords.set([]);
    _toast.set(null);
  });
}

export function setPendingAiPlanForTesting(plan: AiOrganizePlan | null): void {
  _pendingAiBackup = null;
  batch(() => {
    _aiPendingPlan.set(plan);
    _aiApplyError.set(null);
  });
}

export async function reloadUserDataFromDiskForTesting(): Promise<UserData> {
  clearPersistTimer();
  const loaded = await loadUserData();
  _initializedUserData = true;
  _userDataRevision = 0;
  _lastSavedRevision = 0;
  _pendingSuccessToast = null;
  batch(() => {
    _userData.set(cloneUserData(loaded));
    _unsavedItemRevisions.set({});
    _saveState.set("idle");
    _saveError.set(null);
  });
  return cloneUserData(loaded);
}

export function resetStoreForTesting(): void {
  _storeEpoch += 1;
  clearPersistTimer();
  if (_toastTimer !== undefined) {
    clearTimeout(_toastTimer);
    _toastTimer = undefined;
  }
  if (_persistBridgeCountsTimer !== undefined) {
    clearTimeout(_persistBridgeCountsTimer);
    _persistBridgeCountsTimer = undefined;
  }
  if (_queuedRefresh) {
    const dropped = _queuedRefresh;
    _queuedRefresh = null;
    for (const resolve of dropped.resolvers) resolve(false);
  }
  _refreshInFlight = null;
  _pollInjectedInFlight = false;
  _pollSourceInFlight = false;
  deferredEdits.length = 0;
  _initializedUserData = false;
  _initializedProviders = false;
  _initializedOnboarding = false;
  _initializedSourcePrefs = false;
  _initializedSourceAliases = false;
  _initializedBackups = false;
  _initializedSettings = false;
  _initializedDedupeRollback = false;
  _settingsDirtyBeforeInit = false;
  _hasCompletedInitialSync = false;
  _sourcePrefs = {};
  _lastInjectedSignature = "";
  _lastBridgeConfigJson = "";
  _lastBridgeCountsJson = "";
  _waitingForPermission = false;
  _userDataRevision = 0;
  _lastSavedRevision = 0;
  _persistDebounceMs = 300;
  _persistInFlight = null;
  _pendingSuccessToast = null;
  _pendingRuleBackup = null;
  _pendingAiBackup = null;
  _pendingAutoTagBackup = null;
  _pendingRestoreBackup = null;
  batch(() => {
    _sources.set([]);
    _disconnectedSources.set([]);
    _rawBookmarks.set([]);
    _userData.set({});
    _healthMap.set({});
    _query.set("");
    _quickQuery.set("");
    _activeView.set("all");
    _sourceFilter.set(null);
    _activePage.set("library");
    _selectedId.set(null);
    _selectionScrollTick.set(0);
    _selectedOccurrence.set(null);
    _syncStatus.set("idle");
    _lastSyncedAt.set(null);
    _syncSummary.set(null);
    _discoveryErrors.set([]);
    _pendingMigrations.set([]);
    _extensionConnection.set(null);
    _extensionRuntimeReport.set(null);
    _installAwaitingSince.set(null);
    _firstSyncNotice.set(null);
    _addSourceOpen.set(false);
    _retryingSourceIds.set({});
    _sourceToggleErrors.set({});
    _toast.set(null);
    _organizeOptions.set({ ...DEFAULT_ORGANIZE_OPTIONS });
    _duplicateChoices.set({});
    _lastOrganizePlan.set(null);
    _lastAiPlan.set(null);
    _lastUndoKind.set(null);
    _lastOrganizeReport.set(null);
    _aiPendingPlan.set(null);
    _aiProgress.set(null);
    _aiError.set(null);
    _aiRunning.set(false);
    _saveState.set("idle");
    _saveError.set(null);
    _unsavedItemRevisions.set({});
    _lastSavedAt.set(null);
    _batchApplying.set(false);
    _ruleOrganizeError.set(null);
    _aiApplyError.set(null);
    _autoTagError.set(null);
    _restoreError.set(null);
    _backupRecords.set([]);
    _backupRecordsLoading.set(false);
  });
}
