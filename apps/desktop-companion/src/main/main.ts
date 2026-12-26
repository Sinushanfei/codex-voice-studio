import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { app, BrowserWindow, globalShortcut, ipcMain, Menu, Tray, nativeImage, screen, shell } from "electron";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, networkInterfaces, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import {
  CodexSessionMonitor,
  ConversationService,
  createDefaultSessionMonitorStatus,
  defaultCodexSessionsRoot,
  extractRemoteLogReply,
  extractSessionMonitorReply,
  isWithinSessionHistoryWindow,
  SESSION_HISTORY_WINDOW_MS,
  type BridgeStatus,
  type ChatRequest,
  type MonitorSessionItem,
  type PendingReadItem,
  type SessionMonitorReply
} from "@codex-voice-studio/core";
import { isTrustedDotRequest, matchesDotToken, normalizeDotReply } from "./dotRelay";
import { SubtitleOverlay } from "./subtitleOverlay";
import { fitWindowSize, MIN_WINDOW_SIZE, readWindowSize, writeWindowSize } from "./windowSize";
import { diagnosticsDirectory, diagnosticsSnapshot, writeDiagnosticsLog } from "./logging";
import { attachWledLivePreview } from "./wledLive";
import { WledLightingController, type LightingActionResult, normalizeLightingSettings, parseEffectDetails, type LightingSceneId } from "./wled";

let pixelPreview: ReturnType<typeof attachWledLivePreview> | null = null;
if (app.isPackaged) process.env.VOICE_STUDIO_EXTERNAL_CODEX_REQUIRED = "1";
const conversationService = new ConversationService();
const lightingController = new WledLightingController(() => {
  if(mainWindowRef && !mainWindowRef.isDestroyed()) publishBridgeStatus(mainWindowRef);
  pixelPreview?.sync();
});
const TEST_ISOLATION_DATA_ROOT = join(tmpdir(), `codex-voice-studio-smoke-${process.pid}`);
// Dedicated regression fixture: only the isolated fake-speech process may
// exercise scene writes to a validated loopback-only WLED test server.
const lightingLifecycleSmokeEndpoint=(()=>{
  if(process.env.VOICE_STUDIO_TEST_ISOLATION!=="1"||process.env.VOICE_STUDIO_TEST_SPEECH_BACKEND!=="1"||
     process.env.VOICE_STUDIO_WLED_LIFECYCLE_SMOKE!=="1")return null;
  const url=new URL(process.env.VOICE_STUDIO_TEST_WLED_ENDPOINT||"");
  if(url.protocol!=="http:"||url.hostname!=="127.0.0.1"||!url.port||url.username||url.password||url.pathname!=="/")throw new Error("WLED smoke endpoint must be loopback");
  return url.origin;
})();
// GPU compositing is substantially cheaper for the translucent, scrollable UI.
// Keep the old workaround available for machines with a broken GPU driver.
if (process.env.VOICE_STUDIO_DISABLE_GPU === "1") {
  app.disableHardwareAcceleration();
}
if (process.env.VOICE_STUDIO_TEST_ISOLATION === "1") {
  app.setPath("userData", TEST_ISOLATION_DATA_ROOT);
}
if (process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_SMOKE === "1") {
  app.setName("Codex Voice Studio Shortcut Smoke");
}
const APP_USER_MODEL_ID = "com.codex.voice.studio";
const hasSingleInstanceLock = app.requestSingleInstanceLock();
let speechProcess: ChildProcessWithoutNullStreams | null = null;
let progressiveMacProcess: ChildProcessWithoutNullStreams | null = null;
let speechStartGeneration = 0;
const subtitleOverlay = new SubtitleOverlay();
type ActiveReading = { id: string; text: string; sessionKey?: string };
let activeReading: ActiveReading | null = null;
function beginReading(reading: ActiveReading): void {
  activeReading = reading;
  if (mainWindowRef && !mainWindowRef.isDestroyed()) sendToRenderer(mainWindowRef, "speech:reading", { ...reading, active: true });
}
function endReading(id?: string): void {
  const reading = activeReading;
  if (!reading || (id && reading.id !== id)) return;
  activeReading = null;
  if (mainWindowRef && !mainWindowRef.isDestroyed()) sendToRenderer(mainWindowRef, "speech:reading", { ...reading, text: "", active: false });
}

const smokeSpeechRequests: Array<{ text: string; locale: string; rate: number }> = [];
const smokeSpeechCompletions: Array<() => void> = [];
let tray: Tray | null = null;
let relayServer: Server | null = null;
let dotRelayTokenValue: string | null = null;
let dotLastReceivedAt: string | null = null;
const dotSessionReads = new Map<string, QueuedReadItem>();
let remoteRelayServer: Server | null = null;
let sessionMonitor: CodexSessionMonitor | null = null;
let mainWindowRef: BrowserWindow | null = null;
let isQuitting = false;
const RAW_TEXT_RELAY_PORT = Number.parseInt(process.env.VOICE_STUDIO_RELAY_PORT || "47641", 10);
const RAW_TEXT_RELAY_HOST = "127.0.0.1";
const REMOTE_LOG_RELAY_PORT = Number.parseInt(process.env.VOICE_STUDIO_REMOTE_LOG_PORT || "47642", 10);
const REMOTE_LOG_RELAY_HOST = process.env.VOICE_STUDIO_ENABLE_LAN_RELAY === "1" ? "0.0.0.0" : "127.0.0.1";
let preferredMonitorSessionId: string | null = null;
let pinnedMonitorSessionId: string | null = null;
let pendingReads: QueuedReadItem[] = [];
let activeSessionReads: QueuedReadItem[] = [];
let currentRead: QueuedReadItem | null = null;
let isPumpingSpeech = false;
let speechPlaybackToken = 0;
let speechPlaybackPaused = false;
let sessionTitleCache = new Map<string, string>();
let sessionTitleIndexMtimeMs = -1;
let monitoredSessionReads = new Map<string, QueuedReadItem>();
let monitoredSessionFileReads = new Map<string, QueuedReadItem>();
let storedSessionReads = new Map<string, QueuedReadItem>();
let storedSessionReplyHistory: QueuedReadItem[] = [];
let monitoredSessionFilesRoot = "";
let monitoredSessionFilesRefreshedAt = 0;
let lightingSleepTimer: NodeJS.Timeout | null = null;
let lightingCompleteHoldTimer: NodeJS.Timeout | null = null;
let lightingErrorAlarmActive = false;
let lightingSyncQueue: Promise<void> = Promise.resolve();
let lightingSyncGeneration = 0;
let bridgeStatusPublishTimer: NodeJS.Timeout | null = null;
let conversationStuckTimer: NodeJS.Timeout | null = null;
let registeredShortcuts = false;
const smokeShortcutActions = new Map<string, () => void>();
const recentSpeechFingerprints = new Map<string, number>();
const SPEECH_DUPLICATE_WINDOW_MS = 30_000;
const MAX_MONITORED_SESSION_FILES = 12;
const SESSION_REPLY_HISTORY_FILE = "recent-session-replies.json";
const MAX_REMOTE_RELAY_KEYS = 256;
const MAX_STORED_REPLIES = 500;
const remoteRelayReplyKeys = new Set<string>();
const remoteRelayReplyOrder: string[] = [];
type Locale = "zh-CN" | "en-US";

interface ShortcutSettings {
  show: string;
  pause: string;
  stop: string;
  hide: string;
}

const DEFAULT_SHORTCUTS: ShortcutSettings = {
  show: "CommandOrControl+Alt+V",
  pause: "CommandOrControl+Alt+P",
  stop: "CommandOrControl+Alt+S",
  hide: "CommandOrControl+Alt+V"
};

function shortcutDeliverySmokeSettings(action: string): ShortcutSettings {
  const key = "Command+Alt+Shift+K";
  const others = ["Command+Alt+Shift+J", "Command+Alt+Shift+L", "Command+Alt+Shift+M"];
  const actions: Array<keyof ShortcutSettings> = ["show", "pause", "stop", "hide"];
  const selected = actions.includes(action as keyof ShortcutSettings) ? action as keyof ShortcutSettings : "hide";
  const result = {} as ShortcutSettings;
  let otherIndex = 0;

  for (const name of actions) {
    result[name] = name === selected ? key : others[otherIndex++];
  }

  if (selected === "hide") result.show = key;
  result.hide = result.show;
  return result;
}

const SHORTCUT_MODIFIERS = new Set([
  "CommandOrControl",
  "Command",
  "Control",
  "Ctrl",
  "Alt",
  "Option",
  "AltGr",
  "Shift",
  "Super",
  "Meta"
]);

function normalizeShortcutValue(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }

  const candidate = value.trim();
  const tokens = candidate.split("+").map((token) => token.trim()).filter(Boolean);
  const key = tokens.at(-1) || "";
  const modifiers = tokens.slice(0, -1);
  const validKey = /^(?:[A-Za-z0-9]|F(?:[1-9]|1[0-2])|Space|Tab|Enter|Escape|Esc|Backspace|Delete|Insert|Home|End|PageUp|PageDown|Up|Down|Left|Right|Plus|Minus|Comma|Period|Slash|Semicolon|Quote|BracketLeft|BracketRight|Backslash|Capslock|Numlock|Scrolllock)$/i.test(
    key
  );
  const validModifiers = modifiers.length > 0 && modifiers.every((modifier) => SHORTCUT_MODIFIERS.has(modifier));

  if (!validKey || !validModifiers || new Set(modifiers).size !== modifiers.length) {
    return fallback;
  }

  // Optional global hotkeys must not intercept standard editing/window commands.
  // A user-configured Cmd+C, for example, would otherwise prevent Copy even in
  // other apps. Option/Alt combinations used by Voice Studio remain available.
  const primaryModifiers = process.platform === "darwin"
    ? new Set(["CommandOrControl", "Command", "Super", "Meta"])
    : new Set(["CommandOrControl", "Control", "Ctrl"]);
  const primary = modifiers.some(modifier => primaryModifiers.has(modifier));
  const upperKey = key.toUpperCase();
  const plainNative = primary && modifiers.every(modifier => primaryModifiers.has(modifier)) &&
    ["A", "C", "V", "X", "Z", "W", "Q", "H", "M", "0", "PLUS", "MINUS"].includes(upperKey);
  const shiftedNative = primary && modifiers.includes("Shift") &&
    modifiers.every(modifier => primaryModifiers.has(modifier) || modifier === "Shift") &&
    ["Z", "W"].includes(upperKey);
  const windowsRedo = process.platform !== "darwin" && primary &&
    modifiers.every(modifier => primaryModifiers.has(modifier)) && upperKey === "Y";
  if (plainNative || shiftedNative || windowsRedo) return fallback;

  return [...modifiers, key].join("+");
}

function normalizeShortcutSettings(settings: Record<string, unknown>): ShortcutSettings {
  const raw = typeof settings.shortcuts === "object" && settings.shortcuts !== null
    ? settings.shortcuts as Record<string, unknown>
    : {};

  return {
    show: normalizeShortcutValue(raw.show, DEFAULT_SHORTCUTS.show),
    pause: normalizeShortcutValue(raw.pause, DEFAULT_SHORTCUTS.pause),
    stop: normalizeShortcutValue(raw.stop, DEFAULT_SHORTCUTS.stop),
    hide: normalizeShortcutValue(raw.show, DEFAULT_SHORTCUTS.show)
  };
}

interface QueuedReadItem extends PendingReadItem {
  text: string;
  /** Original Markdown for rendering in this process; never additional history on disk. */
  displayText?: string;
  lightingTone?: string;
  sessionKey: string;
}

const legacyNativeStrings = {
  "zh-CN": {
    openWindow: "打开 Codex Voice Studio",
    hideWindow: "隐藏窗口",
    stopSpeech: "停止朗读",
    quit: "退出",
    appMenu: "Codex Voice Studio",
    fileMenu: "文件",
    viewMenu: "查看",
    windowMenu: "窗口",
    showWindow: "显示主窗口",
    reload: "重新加载",
    forceReload: "强制重新加载",
    actualSize: "实际大小",
    zoomIn: "放大",
    zoomOut: "缩小",
    toggleFullscreen: "切换全屏",
    minimize: "最小化",
    close: "关闭",
    about: "关于 Codex Voice Studio",
    services: "服务",
    hideApp: "隐藏 Codex Voice Studio",
    hideOthers: "隐藏其他",
    unhide: "显示全部"
  },
  "en-US": {
    openWindow: "Open Codex Voice Studio",
    hideWindow: "Hide Window",
    stopSpeech: "Stop Speech",
    quit: "Quit",
    appMenu: "Codex Voice Studio",
    fileMenu: "File",
    viewMenu: "View",
    windowMenu: "Window",
    showWindow: "Show Main Window",
    reload: "Reload",
    forceReload: "Force Reload",
    actualSize: "Actual Size",
    zoomIn: "Zoom In",
    zoomOut: "Zoom Out",
    toggleFullscreen: "Toggle Full Screen",
    minimize: "Minimize",
    close: "Close",
    about: "About Codex Voice Studio",
    services: "Services",
    hideApp: "Hide Codex Voice Studio",
    hideOthers: "Hide Others",
    unhide: "Show All"
  }
} as const satisfies Record<Locale, Record<string, string>>;

const nativeStrings = {
  "zh-CN": {
    openWindow: "打开 Codex Voice Studio",
    hideWindow: "隐藏窗口",
    stopSpeech: "停止朗读",
    openLogs: "打开日志目录",
    quit: "退出",
    appMenu: "Codex Voice Studio",
    fileMenu: "文件",
    viewMenu: "查看",
    windowMenu: "窗口",
    showWindow: "显示主窗口",
    reload: "重新加载",
    forceReload: "强制重新加载",
    actualSize: "实际大小",
    zoomIn: "放大",
    zoomOut: "缩小",
    toggleFullscreen: "切换全屏",
    minimize: "最小化",
    close: "关闭",
    about: "关于 Codex Voice Studio",
    services: "服务",
    hideApp: "隐藏 Codex Voice Studio",
    hideOthers: "隐藏其他",
    unhide: "显示全部"
  },
  "en-US": {
    openWindow: "Open Codex Voice Studio",
    hideWindow: "Hide Window",
    stopSpeech: "Stop Speech",
    openLogs: "Open Logs Folder",
    quit: "Quit",
    appMenu: "Codex Voice Studio",
    fileMenu: "File",
    viewMenu: "View",
    windowMenu: "Window",
    showWindow: "Show Main Window",
    reload: "Reload",
    forceReload: "Force Reload",
    actualSize: "Actual Size",
    zoomIn: "Zoom In",
    zoomOut: "Zoom Out",
    toggleFullscreen: "Toggle Full Screen",
    minimize: "Minimize",
    close: "Close",
    about: "About Codex Voice Studio",
    services: "Services",
    hideApp: "Hide Codex Voice Studio",
    hideOthers: "Hide Others",
    unhide: "Show All"
  }
} as const satisfies Record<Locale, Record<string, string>>;

if (!hasSingleInstanceLock) {
  app.quit();
  app.exit(0);
}

function resolveAssetPath(fileName: string): string | null {
  const distPath = resolve(__dirname, "..", "assets", fileName);
  if (existsSync(distPath)) {
    return distPath;
  }

  const sourcePath = resolve(__dirname, "..", "..", "assets", fileName);
  if (existsSync(sourcePath)) {
    return sourcePath;
  }

  return null;
}

function releaseAssetPath(...segments: string[]): string | null {
  return resolveAssetPath(join("release", ...segments));
}

function appIconPath(kind: "tray" | "window" = "window"): string {
  if (kind === "tray") {
    const trayPngAsset = releaseAssetPath("png", "app-icon-32.png") || resolveAssetPath("app-icon.png");
    if (trayPngAsset) {
      return trayPngAsset;
    }
  }

  const packagedPngAsset = releaseAssetPath("png", "app-icon-256.png");
  if (packagedPngAsset) {
    return packagedPngAsset;
  }

  const basePngAsset = resolveAssetPath("app-icon.png");
  if (basePngAsset) {
    return basePngAsset;
  }

  if (process.platform === "win32") {
    const packagedWindowsIcon = releaseAssetPath("win", "app-icon.ico");
    if (packagedWindowsIcon) {
      return packagedWindowsIcon;
    }
  }

  const svgAsset = resolveAssetPath("app-icon.svg");
  if (svgAsset) {
    return svgAsset;
  }

  return resolve(__dirname, "..", "..", "assets", "app-icon.png");
}

function createTrayIcon() {
  const iconPath = appIconPath("tray");
  const trayImage = nativeImage.createFromPath(iconPath);

  if (process.platform === "win32") {
    if (trayImage.isEmpty()) {
      writeDiagnosticsLog("WARN", "Tray icon image could not be loaded for Windows.", {
        iconPath
      });
    }

    return trayImage;
  }

  return trayImage.resize({
    width: 18,
    height: 18
  });
}

function normalizeLocale(value: unknown): Locale {
  return value === "en-US" ? "en-US" : "zh-CN";
}

function settingsPath(): string {
  const dir = app.getPath("userData");
  mkdirSync(dir, { recursive: true });
  return join(dir, "voice-studio-settings.json");
}

function loadSettings(): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(settingsPath(), "utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

function saveSettings(settings: Record<string, unknown>): void {
  const current = loadSettings();
  const merged = { ...current, ...settings };
  if (merged.shortcuts && typeof merged.shortcuts === "object") merged.shortcuts = normalizeShortcutSettings(merged);
  if (typeof merged.remoteRelayToken !== "string" && typeof current.remoteRelayToken === "string") {
    merged.remoteRelayToken = current.remoteRelayToken;
  }
  const path = settingsPath();
  const tmp = path + ".tmp";
  writeFileSync(tmp, JSON.stringify(merged, null, 2), { encoding: "utf8", mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

function clampRate(rate: number): number {
  if (Number.isNaN(rate)) {
    return 1.25;
  }

  return Math.min(2, Math.max(0.7, rate));
}

function toWindowsRate(rate: number): number {
  return Math.max(-10, Math.min(10, Math.round((clampRate(rate) - 1) * 8)));
}

function toMacWordsPerMinute(rate: number): number {
  return Math.round(180 * clampRate(rate));
}

function isSpeechProcessActive(
  processRef: ChildProcessWithoutNullStreams | null
): processRef is ChildProcessWithoutNullStreams {
  return Boolean(processRef && processRef.exitCode === null && processRef.signalCode === null);
}

function stopSpeechProcess(): void {
  speechStartGeneration += 1;
  const processRef = speechProcess;
  const progressive = progressiveMacProcess === processRef && processRef !== null;
  if (isSpeechProcessActive(processRef)) {
    if (progressive) {
      try { processRef.stdin.write("stop\n"); } catch { /* terminate below */ }
      const timer = setTimeout(() => {
        if (isSpeechProcessActive(processRef)) processRef.kill();
      }, 450);
      timer.unref();
    } else {
      if (speechPlaybackPaused && process.platform !== "win32") {
        try { processRef.kill("SIGCONT"); } catch { /* already stopped */ }
      }
      processRef.kill();
    }
  }
  if (speechProcess === processRef) speechProcess = null;
  if (progressive) progressiveMacProcess = null;
  speechPlaybackPaused = false;
  subtitleOverlay.close();
  endReading();
}

function pauseSpeechPlayback(): { ok: boolean; error?: string } {
  if (speechPlaybackPaused) {
    return { ok: true };
  }

  const processRef = speechProcess;
  if (isSpeechProcessActive(processRef)) {
    try {
      if (process.platform === "win32" || progressiveMacProcess === processRef) {
        processRef.stdin.write("pause\n");
      } else {
        processRef.kill("SIGSTOP");
      }
      speechPlaybackPaused = true;
      subtitleOverlay.setPaused(true);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Failed to pause speech playback."
      };
    }
  }

  if (currentRead || activeSessionReads.length > 0) {
    speechPlaybackPaused = true;
    return { ok: true };
  }

  return { ok: false, error: "No active speech playback is available to pause." };
}

function resumeSpeechPlayback(mainWindow: BrowserWindow): { ok: boolean; error?: string } {
  if (!speechPlaybackPaused) {
    return { ok: true };
  }

  const processRef = speechProcess;
  if (isSpeechProcessActive(processRef)) {
    try {
      if (process.platform === "win32" || progressiveMacProcess === processRef) {
        processRef.stdin.write("resume\n");
      } else {
        processRef.kill("SIGCONT");
      }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Failed to resume speech playback."
      };
    }
  }

  speechPlaybackPaused = false;
  subtitleOverlay.setPaused(false);
  void pumpSpeechQueue(mainWindow);
  return { ok: true };
}

function toggleSpeechPlayback(mainWindow: BrowserWindow): void {
  const result = speechPlaybackPaused ? resumeSpeechPlayback(mainWindow) : pauseSpeechPlayback();
  if (!result.ok) {
    writeDiagnosticsLog("WARN", "Speech pause toggle failed.", { error: result.error });
    return;
  }

  publishSpeechStatus(mainWindow, { status: speechPlaybackPaused ? "paused" : "resumed" });
  publishBridgeStatus(mainWindow);
}

function basenameFromReference(rawValue: string): string {
  const unwrapped = rawValue.trim().replace(/^<|>$/g, "");
  const withoutFileScheme = unwrapped.replace(/^file:\/\/\/?/i, "");
  const withoutLineSuffix = withoutFileScheme.replace(/:\d+(?::\d+)?$/, "");
  const normalized = withoutLineSuffix.replace(/\\/g, "/");
  return basename(normalized) || rawValue;
}

function sanitizeSpeechText(text: string): string {
  const normalizedText = text
    .normalize("NFKC")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/\t+/g, " ")
    .replace(/\r\n?/g, "\n");

  const normalizedLinks = normalizedText.replace(
    /\[([^\]]+)\]\((?:<)?([^)]+?)(?:>)?\)/g,
    (_match, label: string) => label.trim()
  );

  const collapsedWindowsPaths = normalizedLinks.replace(
    /<?[A-Za-z]:\\[^\r\n<>"]+>?/g,
    (match) => basenameFromReference(match)
  );

  const collapsedUnixPaths = collapsedWindowsPaths.replace(
    /(?:<)?\/(?:Users|Volumes|Applications|private|tmp|var|opt|Library|System|home)[^\s<>)"]+(?:>)?/g,
    (match) => basenameFromReference(match)
  );

  const collapsedFileUrls = collapsedUnixPaths.replace(
    /file:\/\/\/[^\s<>)"]+/gi,
    (match) => basenameFromReference(match)
  );

  return collapsedFileUrls
    .replace(/```[^\n]*\n?/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*(?:[-*+]\s+|\d+[.)]\s+)/gm, "")
    .replace(/^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/gm, "")
    .replace(/\|/g, " ")
    .replace(/[`*_~]/g, "")
    .replace(/={3,}/g, " ")
    .replace(/-{3,}/g, " ")
    .replace(/\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function speechFingerprint(text: string): string {
  const normalized = sanitizeSpeechText(text).toLocaleLowerCase();
  return normalized ? createHash("sha1").update(normalized).digest("hex") : "";
}

function rememberSpeechFingerprint(text: string): boolean {
  const fingerprint = speechFingerprint(text);
  if (!fingerprint) {
    return false;
  }

  const now = Date.now();
  for (const [key, timestamp] of recentSpeechFingerprints) {
    if (now - timestamp >= SPEECH_DUPLICATE_WINDOW_MS) {
      recentSpeechFingerprints.delete(key);
    }
  }

  const previous = recentSpeechFingerprints.get(fingerprint);
  recentSpeechFingerprints.set(fingerprint, now);
  return previous !== undefined && now - previous < SPEECH_DUPLICATE_WINDOW_MS;
}

function sendToRenderer(
  mainWindow: BrowserWindow,
  channel: string,
  payload: Record<string, unknown>
): void {
  if (mainWindow.isDestroyed()) {
    return;
  }

  mainWindow.webContents.send(channel, payload);
}

function buildWindowsSpeechScript(text: string, locale: string, rate: number): string {
  const textBase64 = Buffer.from(text, "utf8").toString("base64");
  const windowsRate = toWindowsRate(rate);

  return `
Add-Type -AssemblyName System.Speech
$decoded = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${textBase64}'))
$locale = '${locale}'
$speaker = New-Object System.Speech.Synthesis.SpeechSynthesizer
$speaker.Rate = ${windowsRate}
$voice = $speaker.GetInstalledVoices() |
  ForEach-Object { $_.VoiceInfo } |
  Where-Object { $_.Culture.Name -eq $locale -or $_.Culture.Name -like ($locale.Split('-')[0] + '*') } |
  Select-Object -First 1
if ($voice) { $speaker.SelectVoice($voice.Name) }
$speaker.SpeakAsync($decoded)
$inputTask = [Console]::In.ReadLineAsync()
while ($speaker.State -ne [System.Speech.Synthesis.SynthesizerState]::Ready) {
  if ($inputTask.IsCompleted) {
    $command = $inputTask.GetAwaiter().GetResult()
    if ($command -eq 'pause') { $speaker.Pause() }
    elseif ($command -eq 'resume') { $speaker.Resume() }
    elseif ($command -eq 'stop') { $speaker.SpeakAsyncCancelAll(); break }
    $inputTask = [Console]::In.ReadLineAsync()
  }
  Start-Sleep -Milliseconds 40
}
$speaker.Dispose()
`;
}

async function speakText(
  mainWindow: BrowserWindow,
  text: string,
  locale: string,
  rate: number
): Promise<{ ok: boolean; backend: string; error?: string }> {
  // Start the lighting request while the native voice prepares, not after
  // audio has already begun. A short read/replay needs a visible reading scene.
  const generation=speechStartGeneration+1,playbackToken=speechPlaybackToken;
  beginSpeechLighting(text);
  const result = await startSpeechPlayback(text, locale, rate);
  const stillCurrent=()=>generation===speechStartGeneration&&playbackToken===speechPlaybackToken;

  if (result.ok && stillCurrent()) {
    publishBridgeStatus(mainWindow);
    if(result.completion)void result.completion.then(() => {
      // A previous native process can finish *after* a new replay started.
      // That completion is not allowed to overwrite the new speaking scene.
      if (!stillCurrent()) return;
      publishSpeechStatus(mainWindow, { status: "stopped" });
      publishBridgeStatus(mainWindow);
      void syncLightingState("complete", loadSettings());
    });
  } else if (stillCurrent()) {
    // Failed audio is not a completed read.
    void syncLightingState("idle", loadSettings());
  }

  return {
    ok: result.ok,
    backend: result.backend,
    error: result.error
  };
}

async function startSpeechPlayback(
  text: string,
  locale: string,
  rate: number,
  displayText: string = text
): Promise<{
  ok: boolean;
  backend: string;
  error?: string;
  completion?: Promise<void>;
}> {
  stopSpeechProcess();
  const preparedText = sanitizeSpeechText(text) || text;
  const generation = speechStartGeneration;
  const reading: ActiveReading = { id: randomBytes(12).toString("hex"), text: displayText||preparedText,
    ...(currentRead ? { sessionKey: currentRead.sessionKey } : {}) };

  if (
    process.env.VOICE_STUDIO_TEST_ISOLATION === "1" &&
    process.env.VOICE_STUDIO_TEST_SPEECH_BACKEND === "1"
  ) {
    smokeSpeechRequests.push({ text: preparedText, locale, rate });
    const completion = new Promise<void>((resolvePromise) => {
      smokeSpeechCompletions.push(resolvePromise);
    });
    beginReading(reading);
    void completion.then(() => endReading(reading.id));
    return { ok: true, backend: "smoke-test-no-audio", completion };
  }

  if (process.platform === "win32") {
    try {
      const script = buildWindowsSpeechScript(preparedText, locale, rate);
      const encoded = Buffer.from(script, "utf16le").toString("base64");
      let resolveCompletion: (() => void) | null = null;
      const completion = new Promise<void>((resolve) => {
        resolveCompletion = resolve;
      });

      const processRef = spawn(
        "powershell",
        ["-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
        {
          windowsHide: true,
          stdio: ["pipe", "ignore", "ignore"]
        }
      ) as unknown as ChildProcessWithoutNullStreams;

      speechProcess = processRef;
      beginReading(reading);

      processRef.once("exit", () => {
        if (speechProcess === processRef) {
          speechProcess = null;
        }

        endReading(reading.id);
        resolveCompletion?.();
      });

      return { ok: true, backend: "windows-system-speech", completion };
    } catch (error) {
      return {
        ok: false,
        backend: "windows-system-speech",
        error: error instanceof Error ? error.message : "Failed to start Windows speech backend."
      };
    }
  }

  if (process.platform === "darwin") {
    try {
      const unpacked = join(process.resourcesPath, "app.asar.unpacked", "dist", "native", "speech-progress");
      const development = join(__dirname, "..", "native", "speech-progress");
      const helper = existsSync(unpacked) ? unpacked : development;
      if (existsSync(helper)) {
        // Ready the hidden window before starting so the first real word
        // boundary never has to wait for a renderer.
        await subtitleOverlay.prepare(reading.id, preparedText, loadSettings().subtitleOverlayEnabled !== false);
        if (generation !== speechStartGeneration) {
          subtitleOverlay.finish(reading.id, false);
          return { ok: false, backend: "macos-speech-progress", error: "Playback was superseded." };
        }
        let resolveCompletion!: () => void;
        const completion = new Promise<void>(resolve => { resolveCompletion = resolve; });
        const processRef = spawn(helper, [], { stdio: ["pipe", "pipe", "ignore"] }) as unknown as ChildProcessWithoutNullStreams;
        speechProcess = processRef;
        progressiveMacProcess = processRef;
        let resolveStarted!: (value: boolean) => void;
        const startPromise = new Promise<boolean>(resolve => { resolveStarted = resolve; });
        let started = false, completed = false, finished = false;
        const lines = createInterface({ input: processRef.stdout, crlfDelay: Infinity });
        const finish = () => {
          if (finished) return;
          finished = true;
          lines.close();
          if (speechProcess === processRef) speechProcess = null;
          if (progressiveMacProcess === processRef) progressiveMacProcess = null;
          subtitleOverlay.finish(reading.id, completed);
          endReading(reading.id);
          resolveStarted(started);
          resolveCompletion();
        };
        lines.on("line", line => {
          if (generation !== speechStartGeneration || finished) return;
          let event: {type?:string;start?:number;length?:number;completed?:boolean};
          try { event = JSON.parse(line); } catch { return; }
          if (event.type === "started" && !started) {
            started = true;
            beginReading(reading);
            resolveStarted(true);
          }
          if (event.type === "word" && Number.isSafeInteger(event.start) && Number.isSafeInteger(event.length)) {
            subtitleOverlay.word(reading.id, event.start!, event.length!);
          }
          if (event.type === "done") completed = event.completed === true;
        });
        processRef.once("close", finish);
        processRef.once("error", finish);
        processRef.stdin.on("error", finish);
        processRef.stdin.write(JSON.stringify({ text: preparedText, rate: toMacWordsPerMinute(rate) }) + "\n", "utf8");
        const waitTimer = setTimeout(() => resolveStarted(false), 6000);
        const didStart = await startPromise;
        clearTimeout(waitTimer);
        if (didStart) return { ok: true, backend: "macos-speech-progress", completion };
        if (generation !== speechStartGeneration) return { ok: false, backend: "macos-speech-progress", error: "Playback was stopped." };
        if (isSpeechProcessActive(processRef)) processRef.kill();
        finish();
        writeDiagnosticsLog("WARN", "Native word-progress speech did not start; using system speech without subtitles.");
      }
      // Missing/unsupported helper: retain original speech without inventing
      // subtitle timing. Text remains on stdin rather than process arguments.
      let resolveCompletion!: () => void;
      const completion = new Promise<void>(resolve => { resolveCompletion = resolve; });
      const processRef = spawn("/usr/bin/say", ["-r", `${toMacWordsPerMinute(rate)}`, "-f", "-"], {
        stdio: ["pipe", "ignore", "ignore"]
      }) as unknown as ChildProcessWithoutNullStreams;
      speechProcess = processRef;
      const finish = () => {
        if (speechProcess === processRef) speechProcess = null;
        endReading(reading.id);
        resolveCompletion();
      };
      processRef.once("exit", finish);
      processRef.once("error", finish);
      processRef.stdin.on("error", finish);
      const started = await new Promise<boolean>(resolve => {
        processRef.once("spawn", () => resolve(true));
        processRef.once("error", () => resolve(false));
      });
      if (!started) return { ok: false, backend: "macos-say", error: "Could not start system speech." };
      beginReading(reading);
      processRef.stdin.end(preparedText, "utf8");
      return { ok: true, backend: "macos-say", completion };
    } catch (error) {
      subtitleOverlay.finish(reading.id, false);
      endReading(reading.id);
      return {
        ok: false, backend: "macos-speech-progress",
        error: error instanceof Error ? error.message : "Failed to start macOS speech backend."
      };
    }
  }

  return { ok: false, backend: "unsupported", error: "No supported speech backend for this OS." };
}

function publishSpeechStatus(
  mainWindow: BrowserWindow,
  payload: { status: "paused" | "resumed" | "stopped" }
): void {
  sendToRenderer(mainWindow, "speech:status", payload);
}

function currentSpeechLocale(
  settings: Record<string, unknown>,
  fallbackLocale = "zh-CN"
): string {
  return typeof settings.locale === "string" ? settings.locale : fallbackLocale;
}

function currentSpeechRate(settings: Record<string, unknown>, fallbackRate = 1.25): number {
  return typeof settings.speechRate === "number" ? settings.speechRate : fallbackRate;
}

function currentMonitorEnabled(settings: Record<string, unknown>): boolean {
  return settings.monitorAllCodexWindows !== false;
}

function clearLightingSleepTimer(): void {
  if (lightingSleepTimer) {
    clearTimeout(lightingSleepTimer);
    lightingSleepTimer = null;
  }
}

function clearLightingCompleteHoldTimer(): void {
  if (lightingCompleteHoldTimer) {
    clearTimeout(lightingCompleteHoldTimer);
    lightingCompleteHoldTimer = null;
  }
}

function refreshLightingSleepTimer(settings: Record<string, unknown>): void {
  clearLightingSleepTimer();

  const normalized = normalizeLightingSettings(settings);
  if (!normalized.enabled || !normalized.sleepEnabled || lightingController.isSleeping()) {
    return;
  }

  if (lightingController.getCurrentState() !== "idle") {
    return;
  }

  lightingSleepTimer = setTimeout(() => {
    lightingSleepTimer = null;

    void (async () => {
      const latestSettings = loadSettings();
      const latestLighting = normalizeLightingSettings(latestSettings);

      if (!latestLighting.enabled || !latestLighting.sleepEnabled) {
        return;
      }

      if (lightingController.getCurrentState() !== "idle") {
        return;
      }

      const result = await lightingController.sleep(latestSettings);
      if (!result.ok && result.error) {
        writeDiagnosticsLog("WARN", "Failed to put lighting to sleep after inactivity.", {
          error: result.error
        });
      }
    })();
  }, normalized.sleepAfterMs);
}

function scheduleLightingSleepAfterCompleteHold(settings: Record<string, unknown>): void {
  clearLightingCompleteHoldTimer();
  const normalized = normalizeLightingSettings(settings);

  lightingCompleteHoldTimer = setTimeout(() => {
    lightingCompleteHoldTimer = null;
    refreshLightingSleepTimer(loadSettings());
  }, normalized.speechCompleteHoldMs + 120);
}

function beginSpeechLighting(text:string,tone?:unknown):void{
  // An actual requested playback supersedes stale errors, completion holds,
  // and a prior reply's lighting context; passive metadata refresh never does.
  lightingErrorAlarmActive=false;
  lightingController.setReplyContext(text,tone);
  void syncLightingState("speaking",loadSettings());
}

function syncLightingState(
  sceneId: LightingSceneId,
  settings: Record<string, unknown>
): Promise<void> {
  const generation = ++lightingSyncGeneration;
  if (sceneId === "error") {
    lightingErrorAlarmActive = true;
  }
  if(sceneId!=="idle")clearLightingSleepTimer();
  if(sceneId!=="complete"){
    clearLightingCompleteHoldTimer();
    lightingController.cancelCompletionHold();
  }

  const nextSync = lightingSyncQueue.then(async () => {
    if (generation !== lightingSyncGeneration) {
      return;
    }

    if (sceneId !== "error" && lightingErrorAlarmActive) {
      return;
    }

    // enterSpeaking/Thinking/Complete already power on with the target
    // scene. Reapplying the previous idle scene first costs an extra request
    // and can hide the actual reading lighting on short replies.
    const result =
      sceneId === "thinking"
        ? await lightingController.enterThinking(settings)
        : sceneId === "speaking"
          ? await lightingController.enterSpeaking(settings)
        : sceneId === "complete"
          ? await lightingController.enterComplete(settings)
          : sceneId === "error"
            ? await lightingController.enterError(settings)
          : await lightingController.enterIdle(settings);

    if (!result.ok && result.error) {
      writeDiagnosticsLog("WARN", "Lighting scene update failed.", {
        sceneId,
        error: result.error
      });
    }

    // A newer speech/stop intent may have arrived while the HTTP request
    // was running. Never append its predecessor's idle/sleep hold afterward.
    if(generation!==lightingSyncGeneration)return;
    pixelPreview?.sync();
    if (sceneId === "idle") {
      refreshLightingSleepTimer(settings);
    } else if (sceneId === "complete" && result.ok) {
      scheduleLightingSleepAfterCompleteHold(settings);
    }
  });

  lightingSyncQueue = nextSync.catch(() => undefined);
  return nextSync;
}

const CODEX_ERROR_REPLY_PATTERNS = [
  /selected model is at capacity/i,
  /model(?:\s+is)?\s+at\s+capacity/i,
  /try\s+(?:a\s+)?different\s+model/i,
  /(?:request|response|generation|codex).{0,48}(?:failed|error|unavailable|timed?\s*out)/i,
  /(?:模型|服务).{0,24}(?:容量|不可用|失败|超时)/i,
  /(?:请求|生成).{0,24}(?:失败|错误|超时)/i,
  /请(?:稍后)?重试/i
];

function isCodexErrorReply(text: string): boolean {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length > 0 && CODEX_ERROR_REPLY_PATTERNS.some((pattern) => pattern.test(normalized));
}

function activateCodexErrorAlarm(
  mainWindow: BrowserWindow,
  text: string,
  source: "local-session" | "remote-log"
): void {
  clearConversationStuckTimer();
  writeDiagnosticsLog("WARN", "Detected a Codex error reply; activating the lighting alarm.", {
    source,
    preview: text.slice(0, 240)
  });
  void syncLightingState("error", loadSettings());
}

function stringsFor(locale: Locale) {
  return nativeStrings[locale];
}

function diagnosticsState() {
  return diagnosticsSnapshot(app.getVersion());
}

async function openDiagnosticsDirectory(): Promise<{ ok: boolean; path?: string; error?: string }> {
  const targetPath = diagnosticsDirectory();
  const error = await shell.openPath(targetPath);

  if (error) {
    writeDiagnosticsLog("ERROR", "Failed to open diagnostics directory.", {
      targetPath,
      error
    });
    return { ok: false, error };
  }

  writeDiagnosticsLog("INFO", "Opened diagnostics directory.", {
    targetPath
  });
  return { ok: true, path: targetPath };
}

function toggleMainWindow(mainWindow: BrowserWindow): void {
  if (mainWindow.isVisible() && !mainWindow.isMinimized()) mainWindow.hide();
  else showMainWindow(mainWindow);
}

function showMainWindow(mainWindow: BrowserWindow): void {
  mainWindow.show();
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.focus();
}

function buildTrayMenu(mainWindow: BrowserWindow, locale: Locale, shortcuts = DEFAULT_SHORTCUTS): Menu {
  const strings = stringsFor(locale);

  return Menu.buildFromTemplate([
    {
      label: strings.openWindow,
      click: () => {
        showMainWindow(mainWindow);
      }
    },
    {
      label: strings.hideWindow,
      click: () => {
        mainWindow.hide();
      }
    },
    {
      label: strings.stopSpeech,
      click: () => {
        stopAutoPlayback(mainWindow, { preservePending: false,returnToIdle:true });
      }
    },
    {
      label: strings.openLogs,
      click: () => {
        void openDiagnosticsDirectory();
      }
    },
    { type: "separator" },
    {
      label: strings.quit,
      click: () => {
        isQuitting = true;
        app.quit();
      }
    }
  ]);
}

function buildApplicationMenu(mainWindow: BrowserWindow, locale: Locale, shortcuts = DEFAULT_SHORTCUTS): Menu {
  const strings = stringsFor(locale);
  const isMac = process.platform === "darwin";
  const editStrings = locale === "zh-CN"
    ? { menu: "编辑", undo: "撤销", redo: "重做", cut: "剪切", copy: "复制", paste: "粘贴", pasteMatch: "粘贴并匹配样式", selectAll: "全选" }
    : { menu: "Edit", undo: "Undo", redo: "Redo", cut: "Cut", copy: "Copy", paste: "Paste", pasteMatch: "Paste and Match Style", selectAll: "Select All" };
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: strings.fileMenu,
      submenu: [
        {
          label: strings.showWindow,
          accelerator: shortcuts.show,
          click: () => {
            toggleMainWindow(mainWindow);
          }
        },
        {
          label: strings.stopSpeech,
          accelerator: shortcuts.stop,
          click: () => {
            stopAutoPlayback(mainWindow, { preservePending: false,returnToIdle:true });
          }
        },
        {
          label: strings.openLogs,
          click: () => {
            void openDiagnosticsDirectory();
          }
        },
        // macOS has one canonical application-menu Quit item, no duplicate shortcut.
        ...(!isMac ? [
          { type: "separator" } as const,
          { label: strings.quit, role: "quit" } as const
        ] : [])
      ]
    },
    {
      // AppKit routes these roles through the focused responder (inputs, web page
      // selections, native controls). A click-only custom menu drops Cmd+A/C/V.
      label: editStrings.menu,
      submenu: [
        { label: editStrings.undo, role: "undo", accelerator: "CommandOrControl+Z" },
        { label: editStrings.redo, role: "redo", accelerator: isMac ? "CommandOrControl+Shift+Z" : "Control+Y" },
        { type: "separator" },
        { label: editStrings.cut, role: "cut", accelerator: "CommandOrControl+X" },
        { label: editStrings.copy, role: "copy", accelerator: "CommandOrControl+C" },
        { label: editStrings.paste, role: "paste", accelerator: "CommandOrControl+V" },
        ...(isMac ? [{ label: editStrings.pasteMatch, role: "pasteAndMatchStyle", accelerator: "CommandOrControl+Alt+Shift+V" } as const] : []),
        { type: "separator" },
        { label: editStrings.selectAll, role: "selectAll", accelerator: "CommandOrControl+A" }
      ]
    },
    {
      label: strings.viewMenu,
      submenu: [
        {
          label: strings.reload,
          role: "reload"
        },
        {
          label: strings.forceReload,
          role: "forceReload"
        },
        { type: "separator" },
        {
          label: strings.actualSize,
          role: "resetZoom"
        },
        {
          label: strings.zoomIn,
          role: "zoomIn"
        },
        {
          label: strings.zoomOut,
          role: "zoomOut"
        },
        { type: "separator" },
        {
          label: strings.toggleFullscreen,
          role: "togglefullscreen"
        }
      ]
    },
    {
      label: strings.windowMenu,
      submenu: [
        {
          label: strings.minimize,
          role: "minimize"
        },
        {
          label: strings.close,
          role: "close",
          // createWindow's close handler still hides to tray unless quitting.
          accelerator: "CommandOrControl+W"
        }
      ]
    }
  ];

  if (isMac) {
    template.unshift({
      label: strings.appMenu,
      submenu: [
        {
          label: strings.about,
          role: "about"
        },
        { type: "separator" },
        {
          label: strings.showWindow,
          click: () => {
            showMainWindow(mainWindow);
          }
        },
        { type: "separator" },
        {
          label: strings.services,
          role: "services"
        },
        { type: "separator" },
        {
          label: strings.hideApp,
          role: "hide"
        },
        {
          label: strings.hideOthers,
          role: "hideOthers"
        },
        {
          label: strings.unhide,
          role: "unhide"
        },
        { type: "separator" },
        {
          label: strings.quit,
          role: "quit",
          accelerator: "CommandOrControl+Q"
        }
      ]
    });
  }

  return Menu.buildFromTemplate(template);
}

/** Isolated macOS native menu regression. Keyboard injection is guarded by the
 * isolated app PID, and Copy cancels the default pasteboard write. */
async function runNativeMenuSmokeTest(mainWindow: BrowserWindow): Promise<void> {
  try {
    smokeAssert(process.env.VOICE_STUDIO_TEST_ISOLATION === "1" && process.platform === "darwin", "Native menu test requires isolated macOS.");
    const items = Menu.getApplicationMenu()!.items.flatMap(item => item.submenu?.items || []);
    for (const [role, accelerator] of [
      ["selectAll", "CommandOrControl+A"], ["copy", "CommandOrControl+C"],
      ["cut", "CommandOrControl+X"], ["paste", "CommandOrControl+V"],
      ["undo", "CommandOrControl+Z"], ["redo", "CommandOrControl+Shift+Z"],
      ["close", "CommandOrControl+W"], ["quit", "CommandOrControl+Q"]
    ]) {
      const matches = items.filter(item => item.role?.toLowerCase() === role.toLowerCase());
      const normalize = (value: string | null) => value?.toLowerCase().replace(/cmdorctrl|commandorcontrol|command|cmd/g, "cmd").replace(/control|ctrl/g, "ctrl");
      smokeAssert(matches.length === 1 && normalize(matches[0].accelerator) === normalize(accelerator),
        "Missing/duplicate native menu role " + role + " (matches=" + JSON.stringify(matches.map(item => ({role:item.role,accelerator:item.accelerator}))) + ")");
    }
    smokeAssert(normalizeShortcutValue("CommandOrControl+A", DEFAULT_SHORTCUTS.show) === DEFAULT_SHORTCUTS.show, "Global hotkey can intercept Select All.");
    smokeAssert(normalizeShortcutValue("CommandOrControl+Alt+R", DEFAULT_SHORTCUTS.show) === "CommandOrControl+Alt+R", "Custom Option hotkey was incorrectly rejected.");
    const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
    async function waitFor(check: () => Promise<boolean> | boolean, message: string): Promise<void> {
      const deadline = Date.now() + 3000;
      do { if (await check()) return; await delay(50); } while (Date.now() < deadline);
      throw new Error(message);
    }
    function postKey(code: number): void {
      // Test only. Refuse to inject even a single key if the isolated process
      // is no longer the frontmost application. This protects other apps.
      const script = [
        'with timeout of 4 seconds',
        'tell application "System Events"',
        'if (unix id of first application process whose frontmost is true) is not ' + process.pid + ' then error "Isolated test process lost focus"',
        'key code ' + code + ' using {command down}',
        'end tell',
        'end timeout'
      ].join("\n");
      const result = spawnSync("/usr/bin/osascript", ["-e", script], { timeout: 5000, encoding: "utf8" });
      smokeAssert(result.status === 0, "Targeted native key dispatch failed: " + result.stderr);
    }
    showMainWindow(mainWindow);
    mainWindow.webContents.focus();
    await mainWindow.webContents.executeJavaScript(`(() => {
      const field = document.createElement("textarea");
      field.id = "native-menu-smoke-field";
      field.value = "native menu smoke selection";
      field.style.cssText = "position:fixed;z-index:10000;left:20px;top:40px;width:340px;height:90px";
      document.body.append(field);
      field.focus();
      field.setSelectionRange(0, 0);
      // Record the native Copy event without touching the user's clipboard.
      document.addEventListener("copy", event => {
        event.preventDefault();
        document.body.dataset.nativeMenuCopy = String(field.selectionEnd - field.selectionStart);
      }, true);
    })()`);
    await waitFor(() => mainWindow.isFocused(), "Isolated main window did not receive focus.");
    postKey(0); // Cmd+A
    await waitFor(() => mainWindow.webContents.executeJavaScript(`(() => {const f=document.querySelector("#native-menu-smoke-field");return f.selectionStart===0&&f.selectionEnd===f.value.length})()`), "Cmd+A did not select the complete input.");
    postKey(8); // Cmd+C
    await waitFor(() => mainWindow.webContents.executeJavaScript(`document.body.dataset.nativeMenuCopy === String(document.querySelector("#native-menu-smoke-field").value.length)`), "Cmd+C did not dispatch Copy.");
    postKey(13); // Cmd+W
    await waitFor(() => !mainWindow.isDestroyed() && !mainWindow.isVisible(), "Cmd+W did not hide the window (tray app must stay alive).");
    showMainWindow(mainWindow);
    await waitFor(() => mainWindow.isFocused() && mainWindow.isVisible(), "Window did not restore after Cmd+W.");
    const quitTimeout = setTimeout(() => {
      process.stderr.write("Cmd+Q did not reach before-quit.\n");
      app.exit(1);
    }, 3500);
    app.once("before-quit", () => {
      clearTimeout(quitTimeout);
      process.stdout.write(JSON.stringify({ nativeRoles: true, selectAll: true, copyWithoutClipboardWrite: true, closeHidesToTray: true, restoredAfterClose: true, quit: true, customOptionHotkey: true }) + "\n");
    });
    postKey(12); // Cmd+Q, must exit normally through before-quit
  } catch (error) {
    process.stderr.write("Native menu smoke failed: " + (error instanceof Error ? error.message : String(error)) + "\n");
    isQuitting = true;
    app.exit(1);
  }
}

function refreshNativeChrome(mainWindow: BrowserWindow, settings: Record<string, unknown>): void {
  const locale = normalizeLocale(settings.locale);
  const shortcuts = normalizeShortcutSettings(settings);
  Menu.setApplicationMenu(buildApplicationMenu(mainWindow, locale, shortcuts));
  tray?.setContextMenu(buildTrayMenu(mainWindow, locale, shortcuts));
}

function clearConversationStuckTimer(): void {
  if (conversationStuckTimer) {
    clearTimeout(conversationStuckTimer);
    conversationStuckTimer = null;
  }
}

function scheduleConversationStuckAlarm(mainWindow: BrowserWindow): void {
  clearConversationStuckTimer();
  const settings = loadSettings();
  const lighting = normalizeLightingSettings(settings);
  conversationStuckTimer = setTimeout(() => {
    conversationStuckTimer = null;
    writeDiagnosticsLog("WARN", "Codex turn exceeded the configured stuck timeout.", {
      timeoutMs: lighting.errorAlarmAfterMs
    });
    void syncLightingState("error", loadSettings());
    sendToRenderer(mainWindow, "conversation:stuck", {
      timeoutMs: lighting.errorAlarmAfterMs
    });
  }, lighting.errorAlarmAfterMs);
}

function unregisterGlobalShortcuts(): void {
  globalShortcut.unregisterAll();
  registeredShortcuts = false;
  smokeShortcutActions.clear();
}

function registerGlobalShortcuts(mainWindow: BrowserWindow, settings: Record<string, unknown>): void {
  unregisterGlobalShortcuts();
  if (settings.shortcutsEnabled === false) {
    return;
  }

  const configured = normalizeShortcutSettings(settings);
  const runShortcutAction = (name: keyof ShortcutSettings, action: () => void): (() => void) => () => {
    action();
    if (
      process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_SMOKE === "1" &&
      process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_ACTION === name
    ) {
      const smokeActionPassed = {
        show: mainWindow.isVisible(),
        pause: speechPlaybackPaused,
        stop:
          currentRead === null &&
          pendingReads.some((item) => item.id === "shortcut-delivery-smoke-current"),
        hide: !mainWindow.isVisible()
      }[name];
      if (!smokeActionPassed) {
        process.stderr.write(`Shortcut action did not reach its expected state: ${name}.\n`);
        isQuitting = true;
        app.exit(1);
        return;
      }
      process.stdout.write(`SHORTCUT_SMOKE_CALLBACK ${name}\n`);
      isQuitting = true;
      app.exit(0);
    }
  };

  const shortcuts: Array<[string, () => void]> = [
    [configured.show, runShortcutAction(process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_ACTION === "hide" ? "hide" : "show", () => toggleMainWindow(mainWindow))],
    [configured.stop, runShortcutAction("stop", () => stopAutoPlayback(mainWindow, { preservePending: false,returnToIdle:true }))],
    [configured.pause, runShortcutAction("pause", () => toggleSpeechPlayback(mainWindow))]
  ];

  const failed: string[] = [];
  for (const [accelerator, action] of shortcuts) {
    if (!globalShortcut.register(accelerator, action)) {
      failed.push(accelerator);
    } else if (process.env.VOICE_STUDIO_TEST_ISOLATION === "1") {
      smokeShortcutActions.set(accelerator, action);
    }
  }

  registeredShortcuts = failed.length < shortcuts.length;
  if (failed.length > 0) {
    writeDiagnosticsLog("WARN", "Some global shortcuts could not be registered.", { failed });
  }
}

function sessionIndexPath(): string {
  if (process.env.VOICE_STUDIO_TEST_ISOLATION === "1") {
    return join(TEST_ISOLATION_DATA_ROOT, "session_index.jsonl");
  }
  return join(homedir(), ".codex", "session_index.jsonl");
}

function codexSessionsRootPath(): string {
  return process.env.VOICE_STUDIO_TEST_ISOLATION === "1"
    ? join(TEST_ISOLATION_DATA_ROOT, "sessions")
    : defaultCodexSessionsRoot();
}

function refreshSessionTitleCache(): void {
  const indexPath = sessionIndexPath();
  if (!existsSync(indexPath)) {
    return;
  }

  let indexMtimeMs: number;
  try {
    indexMtimeMs = statSync(indexPath).mtimeMs;
  } catch {
    return;
  }

  if (indexMtimeMs === sessionTitleIndexMtimeMs) {
    return;
  }

  const nextMap = new Map<string, string>();
  const lines = readFileSync(indexPath, "utf8").split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }

    try {
      const parsed = JSON.parse(trimmed) as {
        id?: string;
        thread_name?: string;
      };

      if (typeof parsed.id === "string" && typeof parsed.thread_name === "string") {
        nextMap.set(parsed.id, parsed.thread_name);
      }
    } catch {
      continue;
    }
  }

  sessionTitleCache = nextMap;
  sessionTitleIndexMtimeMs = indexMtimeMs;
}

function titleForSessionId(sessionId: string | null): string | null {
  if (!sessionId) {
    return null;
  }

  if (sessionTitleIndexMtimeMs < 0 || !sessionTitleCache.has(sessionId)) {
    refreshSessionTitleCache();
  }

  return sessionTitleCache.get(sessionId) || null;
}

function sessionKeyFor(item: {
  sessionId: string | null;
  sessionKey?: string;
  id?: string;
  dedupeKey?: string;
}): string {
  return item.sessionKey || item.sessionId || item.id || item.dedupeKey || "unknown-session";
}

function monitoredSessionsRootPath(): string {
  return sessionMonitor?.getStatus().rootPath || codexSessionsRootPath();
}

function walkJsonlFilesSync(rootDir: string): string[] {
  const results: string[] = [];
  const pendingDirs = [rootDir];

  while (pendingDirs.length > 0) {
    const currentDir = pendingDirs.pop();
    if (!currentDir) {
      continue;
    }

    const entries = readdirSync(currentDir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name);

      if (entry.isDirectory()) {
        pendingDirs.push(fullPath);
        continue;
      }

      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        results.push(fullPath);
      }
    }
  }

  return results;
}

function itemTimestampValue(item: QueuedReadItem): number {
  if (!item.timestamp) {
    return 0;
  }

  const value = Date.parse(item.timestamp);
  return Number.isFinite(value) ? value : 0;
}

function chooseNewerQueuedItem(current: QueuedReadItem | undefined, candidate: QueuedReadItem): QueuedReadItem {
  if (!current) {
    return candidate;
  }

  const currentTimestamp = itemTimestampValue(current);
  const candidateTimestamp = itemTimestampValue(candidate);

  if (candidateTimestamp !== currentTimestamp) {
    return candidateTimestamp > currentTimestamp ? candidate : current;
  }

  if(candidate.id===current.id&&candidate.displayText&&!current.displayText)return candidate;
  return candidate.id > current.id ? candidate : current;
}

function rememberLatestSessionRead(item: QueuedReadItem): void {
  const latest = chooseNewerQueuedItem(monitoredSessionReads.get(item.sessionKey), item);
  monitoredSessionReads.set(item.sessionKey, latest);
  monitoredSessionFileReads.set(
    item.sessionKey,
    chooseNewerQueuedItem(monitoredSessionFileReads.get(item.sessionKey), item)
  );
}

function writeSessionReplyHistory(): void {
  const historyPath = join(app.getPath("userData"), SESSION_REPLY_HISTORY_FILE);
  mkdirSync(dirname(historyPath), { recursive: true });
  const temporaryPath = `${historyPath}.tmp`;
  writeFileSync(temporaryPath, JSON.stringify(storedSessionReplyHistory.map(({displayText: _privateOriginal, ...item})=>item)), { encoding: "utf8", mode: 0o600 });
  chmodSync(temporaryPath, 0o600);
  renameSync(temporaryPath, historyPath);
}

function loadSessionReplyHistory(): void {
  const historyPath = join(app.getPath("userData"), SESSION_REPLY_HISTORY_FILE);
  if (!existsSync(historyPath)) {
    storedSessionReplyHistory = [];
    return;
  }

  try {
    const parsed = JSON.parse(readFileSync(historyPath, "utf8")) as unknown;
    const entries = Array.isArray(parsed) ? parsed as QueuedReadItem[] : [];
    storedSessionReplyHistory = entries.filter((item) =>
      item && typeof item.id === "string" && typeof item.sessionKey === "string" &&
      typeof item.text === "string" && isWithinSessionHistoryWindow(item.timestamp)
    );
    if (storedSessionReplyHistory.length !== entries.length) {
      writeSessionReplyHistory();
    }

    for (const item of storedSessionReplyHistory) {
      const latest = chooseNewerQueuedItem(storedSessionReads.get(item.sessionKey), item);
      storedSessionReads.set(item.sessionKey, latest);
    }
  } catch (error) {
    storedSessionReplyHistory = [];
    writeDiagnosticsLog("WARN", "Failed to load recent session reply history.", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
}

function storeSessionReply(item: QueuedReadItem): void {
  const key = `${item.sessionKey}:${item.id}`;
  const exists = storedSessionReplyHistory.some((entry) => `${entry.sessionKey}:${entry.id}` === key);
  if (!exists) {
    const {displayText: _privateOriginal,...historyItem}=item;
    storedSessionReplyHistory.push(historyItem);
  }

  storedSessionReplyHistory = storedSessionReplyHistory.filter((entry) =>
    isWithinSessionHistoryWindow(entry.timestamp)
  ).slice(-MAX_STORED_REPLIES);
  const latest = chooseNewerQueuedItem(storedSessionReads.get(item.sessionKey), item);
  storedSessionReads.set(item.sessionKey, latest);
  writeSessionReplyHistory();
}

function pruneExpiredReadItems(nowMs = Date.now()): void {
  const isRecent = (item: QueuedReadItem) => isWithinSessionHistoryWindow(item.timestamp, nowMs);
  pendingReads = pendingReads.filter(isRecent);
  activeSessionReads = activeSessionReads.filter(isRecent);

  for (const reads of [monitoredSessionReads, monitoredSessionFileReads, storedSessionReads, dotSessionReads]) {
    for (const [sessionKey, item] of reads) {
      if (!isRecent(item)) {
        reads.delete(sessionKey);
      }
    }
  }

  const recentHistory = storedSessionReplyHistory.filter(isRecent);
  if (recentHistory.length !== storedSessionReplyHistory.length) {
    storedSessionReplyHistory = recentHistory;
    writeSessionReplyHistory();
  }
}

function readLatestQueuedItemFromFile(filePath: string): QueuedReadItem | null {
  const content = readFileSync(filePath, "utf8");
  const lines = content.split(/\r?\n/);
  let latest: SessionMonitorReply | null = null;

  for (const line of lines) {
    const reply = extractSessionMonitorReply(line, filePath);
    if (reply && isWithinSessionHistoryWindow(reply.timestamp)) {
      latest = reply;
    }
  }

  return latest ? toQueuedReadItem(latest) : null;
}

function refreshMonitoredSessionReads(force = false): Map<string, QueuedReadItem> {
  pruneExpiredReadItems();
  const rootPath = monitoredSessionsRootPath();
  const shouldRefreshFiles =
    force || rootPath !== monitoredSessionFilesRoot || monitoredSessionFilesRefreshedAt === 0;

  if (shouldRefreshFiles) {
    const fileReads = new Map<string, QueuedReadItem>();

    if (existsSync(rootPath)) {
    const recentFiles = walkJsonlFilesSync(rootPath)
      .map((filePath) => ({
        filePath,
        mtimeMs: statSync(filePath).mtimeMs
      }))
      .filter((entry) => entry.mtimeMs >= Date.now() - SESSION_HISTORY_WINDOW_MS)
      .sort((left, right) => right.mtimeMs - left.mtimeMs)
      .slice(0, MAX_MONITORED_SESSION_FILES);

    for (const entry of recentFiles) {
      try {
        const item = readLatestQueuedItemFromFile(entry.filePath);
        if (item) {
            fileReads.set(item.sessionKey, chooseNewerQueuedItem(fileReads.get(item.sessionKey), item));
        }
      } catch (error) {
        writeDiagnosticsLog("WARN", "Failed to read monitored session file.", {
          filePath: entry.filePath,
          error: error instanceof Error ? error.message : String(error)
        });
      }
    }
  }

    monitoredSessionFileReads = fileReads;
    monitoredSessionFilesRoot = rootPath;
    monitoredSessionFilesRefreshedAt = Date.now();
  }

  const next = new Map(monitoredSessionFileReads);
  for (const item of dotSessionReads.values()) next.set(item.sessionKey, item);
  for (const item of storedSessionReads.values()) {
    next.set(item.sessionKey, chooseNewerQueuedItem(next.get(item.sessionKey), item));
  }
  for (const item of pendingReads) {
    next.set(item.sessionKey, chooseNewerQueuedItem(next.get(item.sessionKey), item));
  }

  for (const item of activeSessionReads) {
    next.set(item.sessionKey, chooseNewerQueuedItem(next.get(item.sessionKey), item));
  }

  if (currentRead && isWithinSessionHistoryWindow(currentRead.timestamp)) {
    next.set(
      currentRead.sessionKey,
      chooseNewerQueuedItem(next.get(currentRead.sessionKey), currentRead)
    );
  }

  monitoredSessionReads = next;
  return monitoredSessionReads;
}

function titleForSessionKey(sessionKey: string | null): string | null {
  if (!sessionKey) {
    return null;
  }

  if (sessionTitleCache.has(sessionKey)) {
    return sessionTitleCache.get(sessionKey) || null;
  }

  const snapshot = monitoredSessionReads.get(sessionKey);
  if (snapshot?.sessionTitle) {
    return snapshot.sessionTitle;
  }

  const pending = pendingReads.find((item) => item.sessionKey === sessionKey);
  if (pending?.sessionTitle) {
    return pending.sessionTitle;
  }

  if (currentRead?.sessionKey === sessionKey && currentRead.sessionTitle) {
    return currentRead.sessionTitle;
  }

  const active = activeSessionReads.find((item) => item.sessionKey === sessionKey);
  return active?.sessionTitle || null;
}

function publicMonitoredSessions(): MonitorSessionItem[] {
  const snapshots = [...refreshMonitoredSessionReads().values()];
  const pendingKeys = new Set(pendingReads.map((item) => item.sessionKey));

  return snapshots
    .sort((left, right) => {
      const timestampDelta = itemTimestampValue(right) - itemTimestampValue(left);
      if (timestampDelta !== 0) {
        return timestampDelta;
      }

      return (left.sessionTitle || left.sessionId || left.id).localeCompare(
        right.sessionTitle || right.sessionId || right.id
      );
    })
    .map((item) => ({
      sessionKey: item.sessionKey,
      sessionId: item.sessionId,
      sessionTitle: item.sessionTitle,
      latestPreview: item.preview,
      latestTimestamp: item.timestamp,
      hasPending: pendingKeys.has(item.sessionKey),
      isPreferred: preferredMonitorSessionId === item.sessionKey,
      isPinned: pinnedMonitorSessionId === item.sessionKey
    }));
}

function latestReadForSession(sessionKey: string): QueuedReadItem | null {
  return refreshMonitoredSessionReads(true).get(sessionKey) || null;
}

function toQueuedReadItem(reply: SessionMonitorReply): QueuedReadItem {
  const text = sanitizeSpeechText(reply.text);
  return {
    id: reply.dedupeKey,
    sessionId: reply.sessionId,
    sessionTitle: reply.sessionTitle || titleForSessionId(reply.sessionId),
    preview: text.slice(0, 120),
    timestamp: reply.timestamp,
    text,
    displayText: reply.text,
    sessionKey: sessionKeyFor(reply),
    ...(reply.lightingTone ? {lightingTone:reply.lightingTone} : {})
  };
}

function dedupeQueuedItems(items: QueuedReadItem[]): QueuedReadItem[] {
  const seen = new Set<string>();
  const unique: QueuedReadItem[] = [];

  for (const item of items) {
    const key = item.id.startsWith("dot:") ? item.id : speechFingerprint(item.text) || item.id;
    if (seen.has(key)) {
      continue;
    }

    seen.add(key);
    unique.push(item);
  }

  return unique;
}

function publicPendingReads(): PendingReadItem[] {
  return pendingReads.map(({ id, sessionId, sessionTitle, preview, timestamp }) => ({
    id,
    sessionId,
    sessionTitle,
    preview,
    timestamp
  }));
}

function buildBridgeStatus(): BridgeStatus {
  const monitoredSessions = publicMonitoredSessions();

  return {
    ...conversationService.getBridgeStatus(),
    experimentalAllWindowsMonitor: {
      ...(sessionMonitor?.getStatus() || createDefaultSessionMonitorStatus()),
      remoteRelayAvailable: relayServer !== null,
      remoteRelayPath: relayServer ? "/remote-log" : null
    },
    preferredMonitorSessionId,
    preferredMonitorSessionTitle: titleForSessionKey(preferredMonitorSessionId),
    pinnedMonitorSessionId,
    pinnedMonitorSessionTitle: titleForSessionKey(pinnedMonitorSessionId),
    isSpeechActive: activeReading !== null || currentRead !== null || speechProcess !== null,
    isSpeechPaused: speechPlaybackPaused,
    lightingVisual: lightingController.getVisualState(),
    dotRelay: { enabled: loadSettings().dotAutoSpeak !== false, available: dotRelayTokenValue !== null && relayServer?.listening === true, lastReceivedAt: dotLastReceivedAt },
    monitoredSessions,
    pendingReads: publicPendingReads()
  };
}

function publishBridgeStatus(mainWindow: BrowserWindow): void {
  if (bridgeStatusPublishTimer) {
    return;
  }

  bridgeStatusPublishTimer = setTimeout(() => {
    bridgeStatusPublishTimer = null;
    sendToRenderer(mainWindow, "bridge:status", buildBridgeStatus() as unknown as Record<string, unknown>);
  }, 40);
}

function moveActiveReadsToPending(excludedIds: readonly string[] = []): void {
  const excluded = new Set(excludedIds);
  const interruptedReads = [
    ...(currentRead ? [currentRead] : []),
    ...activeSessionReads
  ].filter((item) => !excluded.has(item.id));

  pendingReads = dedupeQueuedItems([...interruptedReads, ...pendingReads]);
  currentRead = null;
  activeSessionReads = [];
}

function clearPendingReads(): void {
  pendingReads = [];
}

function stopAutoPlayback(mainWindow: BrowserWindow, options?: { preservePending?: boolean; returnToIdle?:boolean }): void {
  speechPlaybackToken += 1;
  ++lightingSyncGeneration;
  stopSpeechProcess();
  clearLightingCompleteHoldTimer();
  lightingController.cancelCompletionHold();

  if (!options?.preservePending) {
    moveActiveReadsToPending();
  } else {
    currentRead = null;
    activeSessionReads = [];
  }

  publishSpeechStatus(mainWindow, { status: "stopped" });
  publishBridgeStatus(mainWindow);
  if(options?.returnToIdle){
    lightingErrorAlarmActive=false;
    void syncLightingState("idle",loadSettings());
  }
}

async function pumpSpeechQueue(mainWindow: BrowserWindow): Promise<void> {
  if (isPumpingSpeech) {
    return;
  }

  isPumpingSpeech = true;

  try {
    while (activeSessionReads.length > 0 && !speechPlaybackPaused) {
      const token = speechPlaybackToken;
      const nextItem = activeSessionReads.shift();

      if (!nextItem) {
        break;
      }

      currentRead = nextItem;
      publishBridgeStatus(mainWindow);

      const settings = loadSettings();
      const locale = currentSpeechLocale(settings);
      const rate = currentSpeechRate(settings);
      const generation=speechStartGeneration+1;
      beginSpeechLighting(nextItem.text,nextItem.lightingTone);
      const result = await startSpeechPlayback(nextItem.text, locale, rate, nextItem.displayText || nextItem.text);

      if(token!==speechPlaybackToken||generation!==speechStartGeneration)break;
      if (!result.ok) {
        currentRead = null;
        sendToRenderer(mainWindow, "monitor:event", {
          type: "error",
          sessionId: nextItem.sessionId,
          preview: nextItem.preview,
          error: result.error || "Failed to read aloud the detected Codex reply."
        });
        publishBridgeStatus(mainWindow);
        if(activeSessionReads.length===0)void syncLightingState("idle",loadSettings());
        continue;
      }

      sendToRenderer(mainWindow, "monitor:event", {
        type: "spoke",
        sessionId: nextItem.sessionId,
        preview: nextItem.preview,
        backend: result.backend
      });
      publishBridgeStatus(mainWindow);

      await result.completion;

      if (token !== speechPlaybackToken || generation!==speechStartGeneration) {
        break;
      }

      currentRead = null;
      publishBridgeStatus(mainWindow);

      if (activeSessionReads.length === 0) {
        void syncLightingState("complete", loadSettings());
      }
    }
  } finally {
    isPumpingSpeech = false;

    if (activeSessionReads.length > 0 && !speechPlaybackPaused) {
      void pumpSpeechQueue(mainWindow);
    }
  }
}

async function handleDetectedSessionReply(
  mainWindow: BrowserWindow,
  reply: SessionMonitorReply
): Promise<{ ok: boolean; error?: string }> {
  if (!isWithinSessionHistoryWindow(reply.timestamp)) {
    writeDiagnosticsLog("INFO", "Skipped a reply outside the 14-day reading window.", {
      sessionKey: reply.sessionKey || reply.sessionId || reply.hostId || "unknown"
    });
    return { ok: true };
  }

  const nextItem = toQueuedReadItem(reply);
  const nextSessionKey = nextItem.sessionKey;

  if (!nextItem.text) {
    writeDiagnosticsLog("INFO", "Skipped a reply with no speakable text after cleanup.", {
      sessionKey: nextSessionKey
    });
    return { ok: true };
  }

  if (reply.source === "dot_reply") {
    // Keep private Dot text only in the running process, not reply history/logs.
    dotSessionReads.set(nextSessionKey, nextItem);
    if (dotSessionReads.size > 32) dotSessionReads.delete(dotSessionReads.keys().next().value!);
  } else try {
    storeSessionReply(nextItem);
  } catch (error) {
    writeDiagnosticsLog("WARN", "Failed to save a recent session reply.", {
      error: error instanceof Error ? error.message : String(error)
    });
  }
  rememberLatestSessionRead(nextItem);

  if (reply.source !== "dot_reply" && isCodexErrorReply(reply.text)) {
    activateCodexErrorAlarm(mainWindow, reply.text, reply.source === "remote_log" ? "remote-log" : "local-session");
    sendToRenderer(mainWindow, "monitor:event", {
      type: "error",
      sessionId: reply.sessionId,
      preview: reply.text.slice(0, 240),
      error: reply.text
    });
    publishBridgeStatus(mainWindow);
    return { ok: true };
  }

  lightingErrorAlarmActive = false;

  if (reply.source === "dot_reply") {
    // Dot is an independently enabled source: enqueue without interrupting
    // the current session and without overriding a user's Codex pin.
    sendToRenderer(mainWindow, "monitor:completed", { id: reply.dedupeKey });
    if (!preferredMonitorSessionId) preferredMonitorSessionId = nextSessionKey;
    activeSessionReads = dedupeQueuedItems([...activeSessionReads, nextItem]);
    publishBridgeStatus(mainWindow);
    void pumpSpeechQueue(mainWindow);
    return { ok: true };
  }

  if (rememberSpeechFingerprint(reply.text)) {
    writeDiagnosticsLog("INFO", "Skipped a duplicate speech reply.", {
      sessionKey: nextSessionKey,
      preview: nextItem.preview
    });
    return { ok: true };
  }

  sendToRenderer(mainWindow, "monitor:completed", { id: reply.dedupeKey });
  const followsDetectedSession =
    pinnedMonitorSessionId === null || pinnedMonitorSessionId === nextSessionKey;
  const shouldSwitchSession =
    followsDetectedSession &&
    (preferredMonitorSessionId === null || preferredMonitorSessionId !== nextSessionKey);

  if (shouldSwitchSession) {
    preferredMonitorSessionId = nextSessionKey;
    moveActiveReadsToPending();
    stopSpeechProcess();
    speechPlaybackToken += 1;
    writeDiagnosticsLog("INFO", "Switched active auto-read session.", {
      sessionKey: nextSessionKey,
      sessionTitle: nextItem.sessionTitle
    });
  }

  if (followsDetectedSession) {
    preferredMonitorSessionId = nextSessionKey;
    activeSessionReads = dedupeQueuedItems([...activeSessionReads, nextItem]);
    publishBridgeStatus(mainWindow);
    void pumpSpeechQueue(mainWindow);
    return { ok: true };
  }

  pendingReads = dedupeQueuedItems([...pendingReads, nextItem]);
  publishBridgeStatus(mainWindow);
  return { ok: true };
}

async function playPendingRead(
  mainWindow: BrowserWindow,
  pendingId?: string
): Promise<{ ok: boolean; error?: string }> {
  if (pendingReads.length === 0) {
    return { ok: false, error: "No pending read item is available." };
  }

  const index = pendingId ? pendingReads.findIndex((item) => item.id === pendingId) : 0;
  if (index < 0) {
    return { ok: false, error: "Pending read item was not found." };
  }

  const [selected] = pendingReads.splice(index, 1);
  preferredMonitorSessionId = selected.sessionKey;
  rememberLatestSessionRead(selected);
  moveActiveReadsToPending([selected.id]);
  stopSpeechProcess();
  speechPlaybackToken += 1;
  activeSessionReads = [selected];
  publishBridgeStatus(mainWindow);
  void pumpSpeechQueue(mainWindow);
  return { ok: true };
}

async function selectMonitorSession(
  mainWindow: BrowserWindow,
  sessionKey: string | null
): Promise<{ ok: boolean; error?: string }> {
  if (!sessionKey) {
    pinnedMonitorSessionId = null;
    if (!lightingController.isSleeping()) {
      await syncLightingState("idle", loadSettings());
    }
    publishBridgeStatus(mainWindow);
    return { ok: true };
  }

  const sessionRead = latestReadForSession(sessionKey);
  if (!sessionRead) {
    return { ok: false, error: "The selected session could not be found." };
  }

  pinnedMonitorSessionId = sessionKey;
  preferredMonitorSessionId = sessionKey;
  rememberLatestSessionRead(sessionRead);
  stopAutoPlayback(mainWindow, { preservePending: false });
  if (!lightingController.isSleeping()) {
    await syncLightingState("idle", loadSettings());
  }
  publishBridgeStatus(mainWindow);
  return { ok: true };
}

async function replayLatestMonitorSession(
  mainWindow: BrowserWindow,
  sessionKey: string
): Promise<{ ok: boolean; error?: string }> {
  const sessionRead = latestReadForSession(sessionKey);
  if (!sessionRead) {
    return { ok: false, error: "There is no latest reply available for that session." };
  }

  pinnedMonitorSessionId = sessionKey;
  preferredMonitorSessionId = sessionKey;
  rememberLatestSessionRead(sessionRead);
  pendingReads = pendingReads.filter((item) => item.id !== sessionRead.id);
  moveActiveReadsToPending([sessionRead.id]);
  stopSpeechProcess();
  speechPlaybackToken += 1;
  activeSessionReads = [sessionRead];
  publishBridgeStatus(mainWindow);
  void pumpSpeechQueue(mainWindow);
  return { ok: true };
}

async function applyRuntimeSettings(
  mainWindow: BrowserWindow,
  settings: Record<string, unknown>,
  editedScene?: LightingSceneId
): Promise<LightingActionResult | undefined> {
  if (!sessionMonitor) {
    return;
  }

  const normalizedLighting = normalizeLightingSettings(settings);
  const keepSleeping =
    lightingController.isSleeping() && normalizedLighting.enabled && normalizedLighting.sleepEnabled;

  if (currentMonitorEnabled(settings)) {
    await sessionMonitor.start();
  } else if (sessionMonitor.getStatus().enabled) {
    sessionMonitor.stop();
    stopAutoPlayback(mainWindow, { preservePending: false });
    if (!keepSleeping) {
      await syncLightingState("idle", settings);
    }
  }

  let lightingResult: LightingActionResult | undefined;
  if (!keepSleeping) {
    lightingResult = await lightingController.reapplyCurrentState(settings,editedScene);
    if (!lightingResult.ok && lightingResult.error) {
      writeDiagnosticsLog("WARN", "Failed to reapply lighting state.", {
        error: lightingResult.error
      });
    }
  }

  refreshLightingSleepTimer(settings);

  publishBridgeStatus(mainWindow);
  return lightingResult;
}

function jsonResponse(
  response: ServerResponse,
  statusCode: number,
  payload: Record<string, unknown>
): void {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8"
  });
  response.end(JSON.stringify(payload));
}

function collectJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let byteLength = 0;
    const maxBytes = 2 * 1024 * 1024;

    request.on("data", (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      byteLength += buffer.length;
      if (byteLength > maxBytes) {
        reject(new Error("Request body is too large."));
        request.destroy();
        return;
      }
      chunks.push(buffer);
    });

    request.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>);
      } catch (error) {
        reject(error);
      }
    });

    request.on("error", reject);
  });
}

function parseRemoteLogReply(payload: Record<string, unknown>): SessionMonitorReply | null {
  const rawEvent = payload.event ?? payload.reply ?? payload.log ?? payload;
  let event: unknown = rawEvent;

  if (typeof rawEvent === "string") {
    try {
      event = JSON.parse(rawEvent);
    } catch {
      event = { text: rawEvent };
    }
  }

  const events = Array.isArray(event) ? event : [event];
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const reply = extractRemoteLogReply(events[index], {
      sessionId: typeof payload.sessionId === "string" ? payload.sessionId : null,
      sessionKey: typeof payload.sessionKey === "string" ? payload.sessionKey : null,
      sessionTitle: typeof payload.sessionTitle === "string" ? payload.sessionTitle : null,
      hostId: typeof payload.hostId === "string" ? payload.hostId : null,
      turnId: typeof payload.turnId === "string" ? payload.turnId : null,
      timestamp: typeof payload.timestamp === "string" ? payload.timestamp : null
    });
    if (reply) {
      const scope = reply.sessionKey || reply.sessionId || reply.hostId || "remote";
      reply.dedupeKey = `${scope}:${reply.dedupeKey}`;
      return reply;
    }
  }

  return null;
}

function rememberRemoteRelayReply(key: string): boolean {
  if (remoteRelayReplyKeys.has(key)) {
    return false;
  }

  remoteRelayReplyKeys.add(key);
  remoteRelayReplyOrder.push(key);
  if (remoteRelayReplyOrder.length > MAX_REMOTE_RELAY_KEYS) {
    const oldest = remoteRelayReplyOrder.shift();
    if (oldest) {
      remoteRelayReplyKeys.delete(oldest);
    }
  }

  return true;
}

function remoteRelayToken(): string {
  const settings = loadSettings();
  if (typeof settings.remoteRelayToken === "string" && settings.remoteRelayToken.length >= 32) {
    return settings.remoteRelayToken;
  }

  const token = randomBytes(32).toString("base64url");
  saveSettings({ ...settings, remoteRelayToken: token });
  return token;
}

function localNetworkIpv4(): string | null {
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === "IPv4" && !address.internal) {
        return address.address;
      }
    }
  }
  return null;
}

function remoteNotifyInstallerScript(endpoint: string, token: string): string {
  const notifyScript = String.raw`param([Parameter(Position = 0)][string]$NotificationJson)
$ErrorActionPreference = "Stop"
try {
  if (-not $NotificationJson) { exit 0 }
  $event = $NotificationJson | ConvertFrom-Json
  if ($event.type -ne "agent-turn-complete") { exit 0 }
  $text = [string]$event.'last-assistant-message'
  if ([string]::IsNullOrWhiteSpace($text)) { exit 0 }
  $threadId = [string]$event.'thread-id'
  $turnId = [string]$event.'turn-id'
  $hostId = $env:COMPUTERNAME
  $cwd = [string]$event.cwd
  $title = if ($cwd) { Split-Path -Leaf $cwd } else { $hostId }
  $payload = @{
    hostId = $hostId
    sessionId = $threadId
    sessionKey = $(if ($threadId) { $hostId + ':' + $threadId } else { $hostId })
    sessionTitle = $title
    turnId = $turnId
    timestamp = (Get-Date).ToUniversalTime().ToString("o")
    text = $text
  } | ConvertTo-Json -Compress -Depth 4
  Invoke-RestMethod -Method Post -Uri $env:VOICE_STUDIO_REMOTE_LOG_URL -Headers @{ Authorization = "Bearer $env:VOICE_STUDIO_REMOTE_LOG_TOKEN" } -ContentType "application/json" -Body $payload -TimeoutSec 10 | Out-Null
} catch {
  try {
    $dir = Join-Path $env:LOCALAPPDATA "Codex Voice Studio\logs"
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    Add-Content -Encoding UTF8 -Path (Join-Path $dir "remote-notify.log") -Value "$(Get-Date -Format o) Failed to forward remote Codex reply: $($_.Exception.Message)"
  } catch {}
}
exit 0
`;

  const escapedEndpoint = endpoint.replace(/'/g, "''");
  const escapedToken = token.replace(/'/g, "''");
  return String.raw`$ErrorActionPreference = "Stop"
$codexDir = Join-Path $env:USERPROFILE ".codex"
New-Item -ItemType Directory -Force -Path $codexDir | Out-Null
$hookPath = Join-Path $codexDir "voice-studio-notify.ps1"
$configPath = Join-Path $codexDir "config.toml"
$hook = @'
${notifyScript.trim()}
'@
Set-Content -Encoding UTF8 -Path $hookPath -Value $hook
[Environment]::SetEnvironmentVariable("VOICE_STUDIO_REMOTE_LOG_URL", '${escapedEndpoint}', "User")
[Environment]::SetEnvironmentVariable("VOICE_STUDIO_REMOTE_LOG_TOKEN", '${escapedToken}', "User")
$notify = 'notify = ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "' + $hookPath.Replace('\', '/') + '"]'
if (Test-Path $configPath) {
  $content = Get-Content -Raw -Path $configPath
  $backupPath = "$configPath.voice-studio-backup-$(Get-Date -Format yyyyMMdd-HHmmss)"
  Copy-Item -Path $configPath -Destination $backupPath
} else { $content = "" }
if ($content -match '(?m)^\s*\[') {
  $tableStart = [regex]::Match($content, '(?m)^\s*\[').Index
  $topLevel = $content.Substring(0, $tableStart)
  $sections = $content.Substring($tableStart)
} else {
  $topLevel = $content
  $sections = ""
}
$notifyPattern = '(?ms)^notify\s*=\s*(?:\[[^\]]*\]|[^\r\n]*)'
if ($topLevel -match '(?m)^notify\s*=') {
  $topLevel = [regex]::Replace($topLevel, $notifyPattern, [System.Text.RegularExpressions.MatchEvaluator]{ param($m) $notify })
} else {
  $topLevel = $notify + [Environment]::NewLine + $topLevel
}
$content = $topLevel + $sections
Set-Content -Encoding UTF8 -Path $configPath -Value $content
Write-Host "Codex Voice Studio remote reply forwarding is installed. Restart Codex to activate it."
`;
}

function getRemoteRelaySetup(): { endpoint: string; command: string } {
  const ip = localNetworkIpv4();
  const token = remoteRelayToken();
  if (!ip || REMOTE_LOG_RELAY_HOST === "127.0.0.1") {
    return { endpoint: `http://127.0.0.1:${REMOTE_LOG_RELAY_PORT}/remote-log`, command: "" };
  }
  const endpoint = `http://${ip}:${REMOTE_LOG_RELAY_PORT}/remote-log`;
  const setupUrl = `http://${ip}:${REMOTE_LOG_RELAY_PORT}/setup.ps1`;
  const command = `$headers = @{ Authorization = "Bearer ${token}" }; $script = Invoke-RestMethod -Uri '${setupUrl}' -Headers $headers; Invoke-Expression $script`;
  return { endpoint, command };
}

function startRemoteLogRelayServer(mainWindow: BrowserWindow): void {
  const token = remoteRelayToken();
  remoteRelayServer = createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/health") {
      jsonResponse(response, 200, { ok: true, service: "codex-voice-studio-remote-log-relay", port: REMOTE_LOG_RELAY_PORT });
      return;
    }

    const suppliedToken = request.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (!suppliedToken || suppliedToken !== token) {
      jsonResponse(response, 401, { ok: false, error: "Unauthorized." });
      return;
    }

    if (request.method === "GET" && request.url === "/setup.ps1") {
      const setup = getRemoteRelaySetup();
      response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
      response.end(remoteNotifyInstallerScript(setup.endpoint, token));
      return;
    }

    if (request.method === "POST" && request.url === "/remote-log") {
      try {
        const payload = await collectJsonBody(request);
        const reply = parseRemoteLogReply(payload);
        if (!reply) {
          jsonResponse(response, 400, { ok: false, error: "No readable assistant text was found." });
          return;
        }
        if (!rememberRemoteRelayReply(reply.dedupeKey)) {
          jsonResponse(response, 200, { ok: true, duplicate: true, id: reply.dedupeKey });
          return;
        }
        const result = await handleDetectedSessionReply(mainWindow, reply);
        jsonResponse(response, result.ok ? 200 : 500, result.ok
          ? { ok: true, id: reply.dedupeKey, sessionKey: reply.sessionKey || reply.sessionId || null }
          : { ok: false, error: result.error || "Remote log playback failed." });
      } catch (error) {
        jsonResponse(response, 500, { ok: false, error: error instanceof Error ? error.message : "Remote relay failed." });
      }
      return;
    }

    jsonResponse(response, 404, { ok: false, error: "Unsupported endpoint." });
  });
  remoteRelayServer.on("error", (error) => {
    writeDiagnosticsLog("ERROR", "Remote log relay server error.", { error: error.message, port: REMOTE_LOG_RELAY_PORT });
  });
  remoteRelayServer.listen(REMOTE_LOG_RELAY_PORT, REMOTE_LOG_RELAY_HOST, () => {
    writeDiagnosticsLog("INFO", "Authenticated remote log relay started.", { port: REMOTE_LOG_RELAY_PORT });
  });
}

function loadDotRelayToken(): string {
  const tokenPath = join(app.getPath("userData"), "dot-relay-token");
  let token: string;
  try {
    token = readFileSync(tokenPath, "utf8").trim();
    if (!/^[0-9a-f]{64}$/.test(token)) throw new Error("Invalid local token");
  } catch {
    token = randomBytes(32).toString("hex");
    writeFileSync(tokenPath, token + "\n", { encoding: "utf8", mode: 0o600 });
  }
  chmodSync(tokenPath, 0o600);
  return token;
}

function dotResponse(response: ServerResponse, statusCode: number, payload: Record<string, unknown>): void {
  response.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(payload));
}

function startRawTextRelayServer(mainWindow: BrowserWindow): void {
  try { dotRelayTokenValue = loadDotRelayToken(); }
  catch { writeDiagnosticsLog("WARN", "Dot local relay token could not be initialized."); }
  relayServer = createServer(async (request, response) => {
    if (!isTrustedDotRequest(request.socket.remoteAddress, request.headers.origin)) {
      dotResponse(response, 403, { ok: false, error: "Local non-browser clients only." }); return;
    }
    if (request.url === "/dot-reply") {
      if (!isTrustedDotRequest(request.socket.remoteAddress, request.headers.origin)) {
        dotResponse(response, 403, { ok: false, error: "Local non-browser clients only." }); return;
      }
      if (request.method !== "POST") {
        dotResponse(response, 405, { ok: false, error: "POST required." }); return;
      }
      if (!dotRelayTokenValue || !matchesDotToken(dotRelayTokenValue, request.headers.authorization)) {
        dotResponse(response, 401, { ok: false, error: "Unauthorized." }); return;
      }
      try {
        const reply = normalizeDotReply(await collectJsonBody(request));
        if (!reply) { dotResponse(response, 400, { ok: false, error: "Expected a recent final Dot assistant reply." }); return; }
        if (loadSettings().dotAutoSpeak === false) {
          dotResponse(response, 200, { ok: true, disabled: true }); return;
        }
        if (!rememberRemoteRelayReply(reply.dedupeKey)) {
          dotResponse(response, 200, { ok: true, duplicate: true }); return;
        }
        const result = await handleDetectedSessionReply(mainWindow, reply);
        if (result.ok) {
          dotLastReceivedAt = reply.timestamp;
          publishBridgeStatus(mainWindow);
        }
        dotResponse(response, result.ok ? 200 : 500, { ok: result.ok, queued: result.ok });
      } catch {
        dotResponse(response, 400, { ok: false, error: "Invalid Dot reply." });
      }
      return;
    }
    if (!request.url) {
      jsonResponse(response, 404, { ok: false, error: "Missing request URL." });
      return;
    }

    if (request.method === "OPTIONS") {
      jsonResponse(response, 204, { ok: true });
      return;
    }

    if (request.method === "GET" && request.url === "/health") {
      jsonResponse(response, 200, {
        ok: true,
        service: "codex-voice-studio-raw-text-relay",
        host: RAW_TEXT_RELAY_HOST,
        remoteLogPath: "/remote-log",
        port: RAW_TEXT_RELAY_PORT
      });
      return;
    }

    if ((request.method === "GET" || request.method === "POST") && request.url === "/show") {
      mainWindow.show();
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
      jsonResponse(response, 200, { ok: true, action: "show" });
      return;
    }

    if (request.method === "POST" && request.url === "/speak") {
      try {
        const payload = await collectJsonBody(request);
        const text = typeof payload.text === "string" ? payload.text.trim() : "";
        const settings = loadSettings();
        const locale = typeof payload.locale === "string" ? payload.locale : currentSpeechLocale(settings);
        const rate = typeof payload.rate === "number" ? payload.rate : currentSpeechRate(settings);

        if (!text) {
          writeDiagnosticsLog("WARN", "Relay /speak request missing text payload.");
          jsonResponse(response, 400, { ok: false, error: "Missing text payload." });
          return;
        }

        stopAutoPlayback(mainWindow, { preservePending: false });
        const result = await speakText(mainWindow, text, locale, rate);
        if (result.ok) {
          sendToRenderer(mainWindow, "speech:raw-relay", {
            text,
            locale,
            rate,
            backend: result.backend
          });
          jsonResponse(response, 200, {
            ok: true,
            backend: result.backend
          });
          return;
        }

        jsonResponse(response, 500, {
          ok: false,
          backend: result.backend,
          error: result.error || "Relay speech backend failed."
        });
        writeDiagnosticsLog("ERROR", "Relay speech backend failed.", {
          backend: result.backend,
          error: result.error || "Relay speech backend failed."
        });
      } catch (error) {
        writeDiagnosticsLog("ERROR", "Unexpected relay failure.", {
          error: error instanceof Error ? error.message : String(error)
        });
        jsonResponse(response, 500, {
          ok: false,
          error: error instanceof Error ? error.message : "Unexpected relay failure."
        });
      }
      return;
    }

    if (request.method === "POST" && request.url === "/remote-log") {
      try {
        const payload = await collectJsonBody(request);
        const reply = parseRemoteLogReply(payload);
        if (!reply) {
          writeDiagnosticsLog("WARN", "Remote log relay request had no readable assistant text.");
          jsonResponse(response, 400, {
            ok: false,
            error: "No readable assistant text was found in the remote log payload."
          });
          return;
        }

        if (!rememberRemoteRelayReply(reply.dedupeKey)) {
          jsonResponse(response, 200, {
            ok: true,
            duplicate: true,
            id: reply.dedupeKey,
            sessionKey: reply.sessionKey || reply.sessionId || null
          });
          return;
        }

        const result = await handleDetectedSessionReply(mainWindow, reply);
        if (!result.ok) {
          jsonResponse(response, 500, {
            ok: false,
            error: result.error || "Remote log playback failed."
          });
          return;
        }

        jsonResponse(response, 200, {
          ok: true,
          id: reply.dedupeKey,
          sessionKey: reply.sessionKey || reply.sessionId || null
        });
      } catch (error) {
        writeDiagnosticsLog("ERROR", "Unexpected remote log relay failure.", {
          error: error instanceof Error ? error.message : String(error)
        });
        jsonResponse(response, 500, {
          ok: false,
          error: error instanceof Error ? error.message : "Unexpected remote log relay failure."
        });
      }
      return;
    }

    jsonResponse(response, 404, { ok: false, error: "Unsupported endpoint." });
  });

  relayServer.on("error", (error) => {
    writeDiagnosticsLog("ERROR", "Raw text relay server error.", {
      error: error.message
    });
  });

  relayServer.listen(RAW_TEXT_RELAY_PORT, RAW_TEXT_RELAY_HOST, () => {
    writeDiagnosticsLog("INFO", "Raw text relay server started.", {
      host: RAW_TEXT_RELAY_HOST,
      port: RAW_TEXT_RELAY_PORT,
      remoteLogPath: "/remote-log"
    });
  });
}

function createWindow(startHidden = false): BrowserWindow {
  const windowSizePath = join(app.getPath("userData"), "window-size.json");
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const savedWindowSize = readWindowSize(windowSizePath);
  const mainWindow = new BrowserWindow({
    ...fitWindowSize(savedWindowSize, workArea),
    minWidth: Math.min(MIN_WINDOW_SIZE.width, workArea.width),
    minHeight: Math.min(MIN_WINDOW_SIZE.height, workArea.height),
    // macOS keeps its native traffic lights and window affordances while the
    // web content owns the draggable title region. No fake window buttons.
    ...(process.platform === "darwin" ? {
      titleBarStyle: "hiddenInset" as const,
      trafficLightPosition: { x: 18, y: 16 }
    } : {}),
    show: !startHidden,
    title:
      process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_SMOKE === "1"
        ? "Codex Voice Studio Shortcut Smoke"
        : "Codex Voice Studio",
    backgroundColor: "#10131b",
    icon: nativeImage.createFromPath(appIconPath()),
    webPreferences: {
      preload: join(__dirname, "..", "preload", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(join(__dirname, "..", "renderer", "index.html"));
  mainWindowRef = mainWindow;
  pixelPreview?.dispose();
  pixelPreview=process.env.VOICE_STUDIO_TEST_ISOLATION==="1"&&!lightingLifecycleSmokeEndpoint?null:attachWledLivePreview(mainWindow,loadSettings);
  const publishVisibility=()=>sendToRenderer(mainWindow,"ui:visibility",{visible:mainWindow.isVisible()&&!mainWindow.isMinimized()});
  mainWindow.on("show",publishVisibility);
  mainWindow.on("hide",publishVisibility);
  mainWindow.on("minimize",publishVisibility);
  mainWindow.on("restore",publishVisibility);
  mainWindow.webContents.on("did-finish-load",publishVisibility);
  mainWindow.webContents.on("did-finish-load",()=>{
    if(process.env.VOICE_STUDIO_TEST_ISOLATION!=="1")void mainWindow.webContents.executeJavaScript(
      'document.querySelectorAll("[data-retired-prompt]").forEach(node=>node.remove())'
    ).catch(()=>{});
  });

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    writeDiagnosticsLog("ERROR", "Renderer process exited unexpectedly.", {
      reason: details.reason,
      exitCode: details.exitCode
    });
  });

  // Save the normal (not maximized/minimized/fullscreen) size separately from
  // settings. Coalesce dragging events and flush immediately when hiding/exiting.
  let resizeTimer: NodeJS.Timeout | undefined;
  let lastSavedSize = savedWindowSize;
  const persistSize = () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = undefined;
    if (mainWindow.isDestroyed()) return;
    const { width, height } = mainWindow.getNormalBounds();
    if (lastSavedSize?.width === width && lastSavedSize.height === height) return;
    try {
      writeWindowSize(windowSizePath, { width, height });
      lastSavedSize = { width, height };
    } catch (error) {
      writeDiagnosticsLog("WARN", "Could not save window size.", { error: String(error) });
    }
  };
  mainWindow.on("resize", () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(persistSize, 300);
  });
  mainWindow.on("hide", persistSize);
  mainWindow.on("closed", () => {
    if (resizeTimer) clearTimeout(resizeTimer);
  });
  mainWindow.on("close", (event) => {
    persistSize();
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  return mainWindow;
}

async function runWindowSizeSmokeTest(mainWindow: BrowserWindow): Promise<void> {
  if (process.env.VOICE_STUDIO_TEST_ISOLATION !== "1") return;
  try {
    const path = join(app.getPath("userData"), "window-size.json");
    const workArea = screen.getPrimaryDisplay().workAreaSize;
    const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
    const checkSidebar = async (width: number) => {
      mainWindow.setSize(width, 720);
      await wait(150);
      const measured = await mainWindow.webContents.executeJavaScript(`
        (async () => {
          const sidebar = document.querySelector(".sidebar");
          const measure = () => sidebar.getBoundingClientRect().width;
          document.querySelector("#settings-tab-general").click();
          const general = measure();
          document.querySelector("#settings-tab-lighting").click();
          const lighting = measure();
          document.querySelector("#settings-tab-general").click();
          return { general, lighting, innerWidth: window.innerWidth };
        })()
      `) as { general: number; lighting: number; innerWidth: number };
      const expected = measured.innerWidth > 1000 ? 340 : measured.innerWidth > 740 ? 290 : measured.innerWidth;
      smokeAssert(measured.general === measured.lighting && measured.general === expected,
        `Sidebar width changed between settings pages: ${JSON.stringify(measured)}; expected ${expected}.`);
      return measured;
    };
    const wide = await checkSidebar(Math.min(1120, workArea.width));
    const narrow = await checkSidebar(Math.min(960, workArea.width));
    const requested = fitWindowSize({ width: 1060, height: 746 }, workArea);
    mainWindow.setSize(requested.width, requested.height);
    await wait(420);
    const bounds = mainWindow.getNormalBounds();
    smokeAssert(readWindowSize(path)?.width === bounds.width && readWindowSize(path)?.height === bounds.height,
      "Resize was not persisted after debouncing.");
    mainWindow.close();
    smokeAssert(!mainWindow.isDestroyed() && !mainWindow.isVisible(), "Close should hide to tray.");
    showMainWindow(mainWindow);
    smokeAssert(mainWindow.getBounds().width === bounds.width && mainWindow.getBounds().height === bounds.height, "Tray restore changed last size.");
    mainWindow.destroy();
    const replacement = createWindow(true);
    const restored = replacement.getNormalBounds();
    smokeAssert(restored.width === bounds.width && restored.height === bounds.height, "Window recreation did not restore saved size.");
    process.stdout.write(JSON.stringify({ wide, narrow, saved: { width: bounds.width, height: bounds.height }, restored, trayReopen: true }) + "\n");
    isQuitting = true;
    app.exit(0);
  } catch (error) {
    process.stderr.write(`Window size smoke failed: ${String(error)}\n`);
    isQuitting = true;
    app.exit(1);
  }
}

function createTray(mainWindow: BrowserWindow): void {
  tray = new Tray(createTrayIcon());
  tray.setToolTip("Codex Voice Studio");
  tray.setContextMenu(buildTrayMenu(mainWindow, "zh-CN"));

  tray.on("click", () => {
    if (mainWindow.isVisible()) {
      mainWindow.hide();
      return;
    }

    showMainWindow(mainWindow);
  });
}

function scheduleDemo(mainWindow: BrowserWindow): void {
  mainWindow.webContents.once("did-finish-load", () => {
    setTimeout(() => {
      void mainWindow.webContents.executeJavaScript(`
        (() => {
          const locale = document.querySelector("#locale");
          const mode = document.querySelector("#mode");
          const autoSpeak = document.querySelector("#auto-speak");
          const speakTest = document.querySelector("#speak-test");
          if (!(locale instanceof HTMLSelectElement) ||
              !(mode instanceof HTMLSelectElement) ||
              !(autoSpeak instanceof HTMLInputElement) ||
              !(speakTest instanceof HTMLButtonElement)) {
            return "Demo setup failed: missing controls";
          }

          locale.value = "zh-CN";
          locale.dispatchEvent(new Event("change", { bubbles: true }));

          mode.value = "demo";
          mode.dispatchEvent(new Event("change", { bubbles: true }));

          autoSpeak.checked = true;
          autoSpeak.dispatchEvent(new Event("change", { bubbles: true }));

          prompt.value = "请帮我整理下一阶段里程碑，并说明当前版本怎么使用。";
          prompt.dispatchEvent(new Event("input", { bubbles: true }));

          speakTest.click();

          setTimeout(() => {
            send.click();
          }, 900);

          return "Demo actions scheduled";
        })();
      `);
    }, 900);
  });
}

function runTraySmokeTest(mainWindow: BrowserWindow): void {
  mainWindow.webContents.once("did-finish-load", () => {
    setTimeout(() => {
      const launchToTrayWorks = !mainWindow.isVisible();
      mainWindow.close();

      setTimeout(() => {
        const closeHidesToTray = !mainWindow.isDestroyed() && !mainWindow.isVisible();

        tray?.emit("click");

        setTimeout(() => {
          const restoreWorks = !mainWindow.isDestroyed() && mainWindow.isVisible();
          const menu = buildTrayMenu(mainWindow, "en-US");
          const menuStrings = stringsFor("en-US");
          const openItem = menu.items.find((item) => item.label === menuStrings.openWindow);
          const hideItem = menu.items.find((item) => item.label === menuStrings.hideWindow);
          const stopItem = menu.items.find((item) => item.label === menuStrings.stopSpeech);
          const quitItem = menu.items.find((item) => item.label === menuStrings.quit);
          openItem?.click({}, mainWindow, mainWindow.webContents);
          const trayMenuOpenWorks = mainWindow.isVisible();
          hideItem?.click({}, mainWindow, mainWindow.webContents);
          const trayMenuHideWorks = !mainWindow.isVisible();
          currentRead = { id: "tray-menu-stop", sessionId: "tray-menu-session", sessionTitle: "Tray menu", preview: "Tray menu stop test", timestamp: new Date().toISOString(), sessionKey: "tray-menu-session", text: "Tray menu stop test" };
          stopItem?.click({}, mainWindow, mainWindow.webContents);
          const trayMenuStopWorks = currentRead === null && pendingReads.some((item) => item.id === "tray-menu-stop");
          clearPendingReads();
          let quitPrevented = false;
          app.once("before-quit", (event) => {
            event.preventDefault();
            quitPrevented = true;
          });
          quitItem?.click({}, mainWindow, mainWindow.webContents);
          const trayMenuQuitWorks = quitPrevented && isQuitting;
          isQuitting = false;
          const result = { launchToTrayWorks, closeHidesToTray, restoreWorks, trayMenuOpenWorks, trayMenuHideWorks, trayMenuStopWorks, trayMenuQuitWorks };
          process.stdout.write(`${JSON.stringify(result)}\n`);
          isQuitting = true;
          app.exit(launchToTrayWorks && closeHidesToTray && restoreWorks && trayMenuOpenWorks && trayMenuHideWorks && trayMenuStopWorks && trayMenuQuitWorks ? 0 : 1);
        }, 400);
      }, 400);
    }, 600);
  });
}

async function waitForServer(server: Server): Promise<void> {
  if (server.listening) {
    return;
  }

  await new Promise<void>((resolvePromise, rejectPromise) => {
    server.once("listening", resolvePromise);
    server.once("error", rejectPromise);
  });
}

function smokeAssert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function getSmokeSpeechRequestCount(): number {
  return smokeSpeechRequests.length;
}

function runRelayTextCli(text: string, endpoint: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, rejectPromise) => {
    // An ASAR archive is not a process working directory. Packaged builds place
    // these user-facing relay helpers in Resources/scripts and can execute them
    // with Electron's bundled Node runtime without a separate Node installation.
    const scriptRoot = app.isPackaged ? process.resourcesPath : app.getAppPath();
    const child = spawn(app.isPackaged ? process.execPath : "node", [resolve(scriptRoot, "scripts", "relay-text.mjs"), text], {
      cwd: scriptRoot,
      env: { ...process.env, ...(app.isPackaged ? { ELECTRON_RUN_AS_NODE: "1" } : {}), VOICE_STUDIO_RELAY_URL: endpoint },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { stderr += chunk; });
    const timeout = setTimeout(() => {
      child.kill();
      rejectPromise(new Error(`Local relay CLI timed out. stdout=${stdout} stderr=${stderr}`));
    }, 8000);
    child.once("error", (error) => {
      clearTimeout(timeout);
      rejectPromise(error);
    });
    child.once("close", (code) => {
      clearTimeout(timeout);
      resolvePromise({ code, stdout, stderr });
    });
  });
}

async function runRelaySmokeTest(): Promise<void> {
  try {
    smokeAssert(relayServer !== null, "Raw text relay did not start.");
    smokeAssert(remoteRelayServer !== null, "Remote log relay did not start.");
    await Promise.all([waitForServer(relayServer), waitForServer(remoteRelayServer)]);

    const rawAddress = relayServer.address();
    const remoteAddress = remoteRelayServer.address();
    smokeAssert(typeof rawAddress === "object" && rawAddress !== null, "Raw text relay has no TCP address.");
    smokeAssert(typeof remoteAddress === "object" && remoteAddress !== null, "Remote log relay has no TCP address.");

    const rawBase = `http://127.0.0.1:${rawAddress.port}`;
    const remoteBase = `http://127.0.0.1:${remoteAddress.port}`;
    const rawHealth = await fetch(`${rawBase}/health`);
    smokeAssert(rawHealth.status === 200, "Raw text relay health endpoint did not return 200.");
    smokeAssert(rawAddress.address === "127.0.0.1" && remoteAddress.address === REMOTE_LOG_RELAY_HOST, "Unexpected public relay bind address.");
    const browserRequest = await fetch(`${rawBase}/speak`, { method: "POST", headers: { Origin: "https://example.com", "Content-Type": "application/json" }, body: JSON.stringify({text:"browser request must not play"}) });
    smokeAssert(browserRequest.status === 403, "Raw relay accepted a web origin.");
    const rawMissingText = await fetch(`${rawBase}/speak`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    smokeAssert(rawMissingText.status === 400, "Raw text relay did not reject an empty speech request.");

    const remoteHealth = await fetch(`${remoteBase}/health`);
    smokeAssert(remoteHealth.status === 200, "Remote log relay health endpoint did not return 200.");
    const unauthorized = await fetch(`${remoteBase}/setup.ps1`);
    smokeAssert(unauthorized.status === 401, "Remote setup endpoint did not reject a missing bearer token.");

    const token = remoteRelayToken();
    const invalidReply = await fetch(`${remoteBase}/remote-log`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: "{}"
    });
    smokeAssert(invalidReply.status === 400, "Remote log relay did not reject a payload without assistant text.");

    const smokeTurnId = `relay-smoke-${Date.now()}`;
    const smokePayload = {
      hostId: "relay-smoke-host",
      sessionId: "relay-smoke-session",
      sessionKey: "relay-smoke-host:relay-smoke-session",
      turnId: smokeTurnId,
      timestamp: new Date().toISOString(),
      text: `Isolated remote relay smoke answer ${smokeTurnId}`
    };
    const validReply = await fetch(`${remoteBase}/remote-log`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(smokePayload)
    });
    const validReplyBody = await validReply.json() as { ok?: boolean };
    smokeAssert(validReply.status === 200 && validReplyBody.ok === true, "Remote log relay did not process a valid authenticated reply.");
    const duplicateReply = await fetch(`${remoteBase}/remote-log`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(smokePayload)
    });
    const duplicateReplyBody = await duplicateReply.json() as { ok?: boolean; duplicate?: boolean };
    smokeAssert(duplicateReply.status === 200 && duplicateReplyBody.ok === true && duplicateReplyBody.duplicate === true, "Remote log relay did not identify a repeated reply as a duplicate.");
    const speechDeadline = Date.now() + 4000;
    while (smokeSpeechRequests.length === 0 && Date.now() < speechDeadline) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }
    smokeAssert(smokeSpeechRequests.length === 1, "A valid remote reply did not reach the speech queue exactly once.");
    smokeAssert(smokeSpeechRequests[0]?.text === smokePayload.text, "The queued remote reply text did not reach the speech backend.");

    const localRelayText = `Isolated local relay smoke answer ${Date.now()}`;
    const validRawSpeech = await fetch(`${rawBase}/speak`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: localRelayText })
    });
    const validRawSpeechBody = await validRawSpeech.json() as { ok?: boolean };
    smokeAssert(validRawSpeech.status === 200 && validRawSpeechBody.ok === true, "Raw text relay did not accept a valid speech request.");
    const rawSpeechDeadline = Date.now() + 4000;
    while (getSmokeSpeechRequestCount() < 2 && Date.now() < rawSpeechDeadline) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }
    smokeAssert(getSmokeSpeechRequestCount() === 2, "A valid raw text relay request did not reach the speech backend exactly once.");
    smokeAssert(smokeSpeechRequests[1]?.text === localRelayText, "The raw text relay changed the text before speech playback.");

    const cliRelayText = `Isolated relay CLI smoke answer ${Date.now()}`;
    const cliRelayResult = await runRelayTextCli(cliRelayText, `${rawBase}/speak`);
    smokeAssert(cliRelayResult.code === 0, `The local relay CLI failed: ${cliRelayResult.stderr}`);
    smokeAssert(JSON.parse(cliRelayResult.stdout).ok === true, "The local relay CLI did not report a successful app response.");
    const cliSpeechDeadline = Date.now() + 4000;
    while (getSmokeSpeechRequestCount() < 3 && Date.now() < cliSpeechDeadline) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }
    smokeAssert(getSmokeSpeechRequestCount() === 3, "The local relay CLI request did not reach the speech backend exactly once.");
    smokeAssert(smokeSpeechRequests[2]?.text === cliRelayText, "The local relay CLI changed the supplied text before speech playback.");

    const setupResponse = await fetch(`${remoteBase}/setup.ps1`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    const setupScript = await setupResponse.text();
    smokeAssert(setupResponse.status === 200, "Authenticated remote setup endpoint did not return 200.");
    smokeAssert(setupScript.includes("agent-turn-complete"), "Remote setup script is missing its Codex notification handler.");
    smokeAssert(setupScript.includes("$event.'last-assistant-message'"), "Remote setup script does not extract the final assistant answer.");
    smokeAssert(setupScript.includes("VOICE_STUDIO_REMOTE_LOG_URL") && setupScript.includes("VOICE_STUDIO_REMOTE_LOG_TOKEN"), "Remote setup script does not persist relay endpoint credentials.");
    smokeAssert(setupScript.includes("Copy-Item -Path $configPath -Destination $backupPath"), "Remote setup script does not back up the existing Codex config.");
    smokeAssert(setupScript.includes("$notify = 'notify = [\"powershell\"") && setupScript.includes("Set-Content -Encoding UTF8 -Path $configPath"), "Remote setup script does not install the Codex notification hook.");
    smokeAssert(setupScript.includes(token), "Remote setup script did not embed the authenticated relay token.");
    let powershellSyntax = "not-run";
    if (process.env.VOICE_STUDIO_TEST_PWSH) {
      const hookBody = setupScript.match(/\$hook = @'\r?\n([\s\S]*?)\r?\n'@/)?.[1];
      smokeAssert(hookBody, "Could not extract the embedded remote notification hook for PowerShell parsing.");
      const tempDir = mkdtempSync(join(tmpdir(), "codex-voice-studio-powershell-"));
      const setupPath = join(tempDir, "remote-setup.ps1");
      const hookPath = join(tempDir, "remote-notify.ps1");
      const parserPath = join(tempDir, "parse.ps1");
      try {
        writeFileSync(setupPath, setupScript, "utf8");
        writeFileSync(hookPath, `${hookBody}\n`, "utf8");
        writeFileSync(parserPath, String.raw`param([string[]]$Paths)
$ErrorActionPreference = "Stop"
foreach ($path in $Paths) {
  $tokens = $null
  $errors = $null
  [System.Management.Automation.Language.Parser]::ParseFile($path, [ref]$tokens, [ref]$errors) | Out-Null
  if ($errors.Count -gt 0) {
    foreach ($parseError in $errors) { [Console]::Error.WriteLine($parseError.Message) }
    exit 1
  }
}
`, "utf8");
        const parseResult = spawnSync(process.env.VOICE_STUDIO_TEST_PWSH, ["-NoLogo", "-NoProfile", "-File", parserPath, setupPath, hookPath], {
          encoding: "utf8",
          timeout: 20_000
        });
        smokeAssert(!parseResult.error && parseResult.status === 0, "PowerShell parser rejected the generated setup script or embedded notification hook.");
        powershellSyntax = "passed";
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
    }

    const dotToken = dotRelayTokenValue;
    smokeAssert(dotToken, "Dot token was not initialized.");
    const dotBody = { source: "dot", role: "assistant", final: true, roomId: "relay-smoke", messageId: "dot-msg-1", text: "**Dot 回答朗读测试。**\n\n1. 第一项\n2. **第二项**", timestamp: new Date().toISOString() };
    const dotPost = (body: object, auth = true, origin?: string) => fetch(`${rawBase}/dot-reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${dotToken}` } : {}), ...(origin ? { Origin: origin } : {}) },
      body: JSON.stringify(body)
    });
    smokeAssert((await dotPost(dotBody, false)).status === 401, "Dot relay accepted unauthenticated access.");
    smokeAssert((await dotPost(dotBody, true, "https://example.com")).status === 403, "Dot relay accepted a web origin.");
    smokeAssert((await dotPost({ ...dotBody, final: false })).status === 400, "Dot relay accepted a partial reply.");
    const receivedDot = await dotPost(dotBody);
    smokeAssert(receivedDot.status === 200, "Dot completed reply was rejected.");
    // Complete the previous isolated raw playback so the Dot queue can drain.
    for (const complete of smokeSpeechCompletions.splice(0)) complete();
    const dotDeadline = Date.now() + 4000;
    while (getSmokeSpeechRequestCount() < 4 && Date.now() < dotDeadline) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }
    smokeAssert(getSmokeSpeechRequestCount() === 4 && smokeSpeechRequests[3]?.text === sanitizeSpeechText(dotBody.text), "Dot reply did not reach the shared speech backend once.");
    smokeAssert(activeReading?.text===dotBody.text,"Original formatted Dot text was lost before displaying.");
    if(mainWindowRef){
      const until=Date.now()+5000;
      let formatted=false;
      while(Date.now()<until){
        formatted=await mainWindowRef.webContents.executeJavaScript('Boolean(document.querySelector("#current-reading-text strong"))&&document.querySelectorAll("#current-reading-text ol li").length===2').catch(()=>false);
        if(formatted)break;
        await new Promise(r=>setTimeout(r,40));
      }
      smokeAssert(formatted,"Original Markdown not visible in actual reading pane.");
    }
    const repeatedDot = await (await dotPost(dotBody)).json() as { duplicate?: boolean };
    smokeAssert(repeatedDot.duplicate === true, "Dot message ID did not deduplicate.");
    smokeAssert(buildBridgeStatus().monitoredSessions.some(item => item.sessionTitle === "Dot"), "Dot session absent from UI.");
    saveSettings({ dotAutoSpeak: false });
    const disabledDot = await (await dotPost({ ...dotBody, messageId: "dot-disabled" })).json() as { disabled?: boolean };
    smokeAssert(disabledDot.disabled === true && getSmokeSpeechRequestCount() === 4, "Disabled Dot source still played.");
    saveSettings({ dotAutoSpeak: true });
    const dotHistoryPath = join(app.getPath("userData"), SESSION_REPLY_HISTORY_FILE);
    smokeAssert(!existsSync(dotHistoryPath) || !readFileSync(dotHistoryPath, "utf8").includes(dotBody.text), "Private Dot reply leaked to disk history.");
    const result = {
      dotReplyForwarded: true, dotMarkdownPreserved:true, dotDuplicateRejected: true, dotSourceToggle: true, dotLocalAuthentication: true, dotTextNotPersisted: true,
      rawHealth: rawHealth.status === 200,
      rawEmptySpeechRejected: rawMissingText.status === 400,
      rawValidSpeechAccepted: validRawSpeech.status === 200,
      rawTextReachedSpeechQueue: smokeSpeechRequests[1]?.text === localRelayText,
      relayCliSucceeded: cliRelayResult.code === 0,
      relayCliTextReachedSpeechQueue: smokeSpeechRequests[2]?.text === cliRelayText,
      remoteHealth: remoteHealth.status === 200,
      remoteUnauthorizedRejected: unauthorized.status === 401,
      remoteInvalidPayloadRejected: invalidReply.status === 400,
      authenticatedReplyProcessed: validReply.status === 200,
      remoteReplyReachedSpeechQueue: smokeSpeechRequests[0]?.text === smokePayload.text,
      duplicateReplyDeduplicated: duplicateReplyBody.duplicate === true,
      authenticatedSetupServed: setupResponse.status === 200,
      setupExtractsFinalAnswer: setupScript.includes("$event.'last-assistant-message'"),
      setupPersistsRelayCredentials: setupScript.includes("VOICE_STUDIO_REMOTE_LOG_URL") && setupScript.includes("VOICE_STUDIO_REMOTE_LOG_TOKEN"),
      setupBacksUpExistingCodexConfig: setupScript.includes("Copy-Item -Path $configPath -Destination $backupPath"),
      setupInstallsNotificationHook: setupScript.includes("Set-Content -Encoding UTF8 -Path $configPath"),
      powershellSyntax
    };
    process.stdout.write(`${JSON.stringify(result)}\n`);
    isQuitting = true;
    app.exit(0);
  } catch (error) {
    process.stderr.write(`Relay smoke test failed: ${error instanceof Error ? error.message : String(error)}\n`);
    isQuitting = true;
    app.exit(1);
  }
}

async function runLightingSettingsSmokeTest(mainWindow:BrowserWindow):Promise<void>{
  const posts:any[]=[];
  let state:any={on:true,bri:40,seg:[{id:0,on:true,col:[[20,40,60],[80,90,100],[110,120,130]],fx:0,pal:0}]};
  const mock=createServer(async(req,res)=>{
    if(req.method==="POST"){
      const payload=await collectJsonBody(req);posts.push(payload);
      state={...state,on:payload.on??state.on,bri:payload.bri??state.bri,seg:Array.isArray(payload.seg)?[{...state.seg[0],...payload.seg[0]}]:state.seg};
      jsonResponse(res,200,{success:true});return;
    }
    if(req.url==="/json/state"){jsonResponse(res,200,state);return;}
    const effects=["Solid","Colorwaves","Flow","Blends","Aurora","Plasma","Phased","Blink"];
    if(req.url?.startsWith("/json/palx")){jsonResponse(res,200,{m:0,p:{}});return;}
    jsonResponse(res,200,{info:{name:"Isolated smoke lamp"},effects,palettes:["Default","* Random Cycle","* Color 1","* Colors 1&2","* Color Gradient"],state});
  });
  async function waitFor(predicate:()=>boolean|Promise<boolean>,label:string){
    const until=Date.now()+10000;
    while(Date.now()<until){if(await predicate())return;await new Promise(r=>setTimeout(r,50));}
    throw new Error("Lighting smoke: "+label);
  }
  const js=(code:string)=>mainWindow.webContents.executeJavaScript(code);
  try{
    await new Promise<void>(resolve=>mock.listen(0,"127.0.0.1",resolve));
    const address=mock.address();smokeAssert(address&&typeof address!=="string","Mock lamp address.");
    await waitFor(()=>js('Boolean(document.querySelector("#remote-relay-endpoint")?.value)') as Promise<boolean>,"hydrate");
    await js(`window.voiceStudio.saveSettings({lighting:{enabled:true,smartEnabled:true,smartHolidays:false,sleepEnabled:false,endpoint:"http://127.0.0.1:${address.port}"}})`);
    await waitFor(()=>posts.length>=1,"initial device command");
    const reload=async()=>{
      const ready=new Promise<void>(resolve=>mainWindow.webContents.once("did-finish-load",()=>resolve()));
      mainWindow.webContents.reload();await ready;
      await waitFor(()=>js('Boolean(document.querySelector("#remote-relay-endpoint")?.value)&&document.querySelector("#lighting-enabled").checked') as Promise<boolean>,"rehydration");
    };
    await reload();
    await js('document.querySelector("#settings-tab-lighting").click()');
    await waitFor(()=>js('!document.querySelector("#smart-live-badge").disabled') as Promise<boolean>,"AI switch enabled");
    const before=posts.length,first=JSON.stringify(posts.at(-1).seg[0].col);
    await js('document.querySelector("#smart-live-badge").click()');
    await waitFor(()=>posts.length>before&&JSON.stringify(posts.at(-1).seg[0].col)!==first,"AI click sent fresh colors");
    await waitFor(()=>js('!document.querySelector("#smart-live-badge").disabled') as Promise<boolean>,"AI command completed");
    await js(`(()=>{const set=(id,value)=>{const el=document.getElementById(id);el.value=value;el.dispatchEvent(new Event("change",{bubbles:true}))};set("lighting-scene-thinking-effect","Solid");set("lighting-scene-thinking-color","#abcdef");set("lighting-scene-thinking-brightness","53");})()`);
    await waitFor(()=>posts.some(p=>p.bri===53&&p.seg?.[0]?.col?.[0]?.join(",")==="171,205,239"),"automatic scene edit device command");
    await waitFor(()=>{const lighting=normalizeLightingSettings(loadSettings());return lighting.scenes.thinking.color==="#abcdef"&&lighting.scenes.thinking.brightness===53;},"settings saved");
    await reload();
    await waitFor(()=>js(`document.body.dataset.settingsPage==="lighting"&&document.querySelector("#lighting-scene-thinking-color").value==="#abcdef"&&document.querySelector("#lighting-scene-thinking-brightness").value==="53"`) as Promise<boolean>,"scene and selected tab restored");
    process.stdout.write(JSON.stringify({manualAiSwitch:true,autoSceneSync:true,settingsRestored:true,isolatedLoopback:true})+"\n");
    isQuitting=true;app.exit(0);
  }catch(error){process.stderr.write(String(error)+"\n");isQuitting=true;app.exit(1);}
  finally{mock.close();}
}

async function runUiSmokeTest(mainWindow: BrowserWindow): Promise<void> {
  try {
    const openDiagnosticsInSmoke = process.env.VOICE_STUDIO_TEST_OPEN_DIAGNOSTICS === "1";
    // Dedicated regression fixture only, never exposed in production.
    await mainWindow.webContents.executeJavaScript('document.querySelectorAll("[data-retired-prompt]").forEach(node=>{node.hidden=false;node.inert=false;})');
    // Test the actual npm components in the real renderer, not just imports.
    const visuals = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const waitFor = async (predicate, label) => {
          const deadline = Date.now() + 8000;
          while (Date.now() < deadline) {
            if (predicate()) return;
            await new Promise(resolve => setTimeout(resolve, 50));
          }
          throw new Error("Visual test timed out: " + label);
        };
        await waitFor(() => document.querySelector("#remote-relay-endpoint")?.value, "hydration");
        await waitFor(() => document.querySelector("#libraries-voice-ring canvas"), "official full VoiceRing");
        document.documentElement.dataset.theme = "dark";
        document.body.dataset.uiVisible="true";
        document.body.dataset.playback="speaking";
        document.querySelector(".app-header").dispatchEvent(new MouseEvent("mouseover",{bubbles:true}));
        if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
          await waitFor(() => Boolean(document.querySelector("#libraries-voice-ring canvas")), "official Voice Ring");
          await waitFor(() => Boolean(document.querySelector(".app-header [data-beam]")), "hover Beam");
          if([...document.querySelectorAll(".hover-beam-layer style")].some(el=>getComputedStyle(el).display!=="none"))throw new Error("Hover Beam exposed CSS text");
          window.dispatchEvent(new CustomEvent("voice-studio:reading",{detail:{id:"smoke-visual",text:"**Formatted heading.**\\n\\n1. First item\\n2. Second item",active:true}}));
          await waitFor(() => Boolean(document.querySelector(".reading-wave[data-wave-run]")), "Distortion Wave on spoken text");
          await waitFor(()=>Boolean(document.querySelector("#current-reading-text strong"))&&document.querySelectorAll("#current-reading-text ol li").length===2,"formatted reading quote");
        }
        await waitFor(() => Boolean(document.querySelector("#libraries-metal-button canvas")), "Metal Fx canvas");
        document.querySelector("#gooey-actions button")?.click();
        await waitFor(()=>Boolean(document.querySelector("#gooey-expanded-actions .gooey-item")),"Gooey actions");
        const expanded=document.querySelector("#gooey-expanded-actions");
        const controls=document.querySelector(".playback-actions");
        const menu=expanded.querySelector(".gooey-menu");
        const menuRect=menu.getBoundingClientRect(),controlsRect=controls.getBoundingClientRect();
        if(menuRect.top<controlsRect.bottom-1)throw new Error("Gooey menu overlaps playback controls");
        const componentSnapshot={voiceRing:Boolean(document.querySelector("#libraries-voice-ring canvas")),hoverBeam:Boolean(document.querySelector(".app-header [data-beam]")),distortionWave:Boolean(document.querySelector(".reading-wave[data-wave-run]")),metalFx:Boolean(document.querySelector("#libraries-metal-button canvas")),gooey:Boolean(document.querySelector("#gooey-expanded-actions .gooey-item"))};
        const tools=document.querySelector(".tools-disclosure");tools.open=true;
        const prompt=document.querySelector("#prompt");prompt.dispatchEvent(new Event("input",{bubbles:true}));
        if(!window.matchMedia("(prefers-reduced-motion: reduce)").matches){
          await waitFor(()=>Boolean(document.querySelector("#libraries-prompt-glow canvas")),"official Voice Glow on prompt");
          await waitFor(()=>!document.querySelector("#libraries-prompt-glow canvas"),"idle prompt glow released");
        }
        tools.open=false;
        const chrome = document.querySelector(".window-chrome");
        if (window.voiceStudio.platform === "darwin") {
          if (getComputedStyle(chrome).display === "none" || getComputedStyle(chrome).webkitAppRegion !== "drag") {
            throw new Error("macOS integrated title bar was not rendered");
          }
        }
        return { ringRendered:true,...componentSnapshot,promptGlow:true,promptGlowReleased:true,integratedWindowChrome:window.voiceStudio.platform==="darwin" };
      })()
    `);
    if (process.env.VOICE_STUDIO_UI_SCREENSHOT) {
      // Allow a painted frame of the actual active library animation.
      await new Promise(resolvePromise => setTimeout(resolvePromise, 350));
      writeFileSync(process.env.VOICE_STUDIO_UI_SCREENSHOT, (await mainWindow.webContents.capturePage()).toPNG());
    }
    await mainWindow.webContents.executeJavaScript('document.body.dataset.playback = "idle"; document.body.dataset.lightOn="false"; window.dispatchEvent(new CustomEvent("voice-studio:reading",{detail:{id:"smoke-visual",active:false}})); document.querySelector("#gooey-actions button")?.click()');
    const result = await mainWindow.webContents.executeJavaScript(`
      (async () => {
        const waitFor = async (predicate, label) => {
          const deadline = Date.now() + 8000;
          while (Date.now() < deadline) {
            if (predicate()) return;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          throw new Error("Timed out waiting for " + label);
        };
        const waitForAsync = async (predicate, label) => {
          const deadline = Date.now() + 8000;
          while (Date.now() < deadline) {
            if (await predicate()) return;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          throw new Error("Timed out waiting for " + label);
        };

        await waitFor(() => Boolean(window.voiceStudio) && Boolean(document.querySelector("#remote-relay-endpoint")?.value), "renderer hydration");
        const api = window.voiceStudio;
        const tools = document.querySelector(".tools-disclosure"); if (tools) tools.open = true;
        const composer = document.querySelector(".composer");
        const prompt = document.querySelector("#prompt");
        const send = document.querySelector("#send");
        const clear = document.querySelector("#clear");
        const transcript = document.querySelector("#transcript");
        const mode = document.querySelector("#mode");
        const autoSpeak = document.querySelector("#auto-speak");
        const locale = document.querySelector("#locale");
        const theme = document.querySelector("#theme");
        const shortcutsEnabled = document.querySelector("#shortcuts-enabled");
        const shortcutShow = document.querySelector("#shortcut-show");
        const shortcutPause = document.querySelector("#shortcut-pause");
        const shortcutStop = document.querySelector("#shortcut-stop");
        const shortcutHide = document.querySelector("#shortcut-hide");
        if (!composer || composer.hidden || !prompt || !send || !clear || !transcript || !mode || !autoSpeak || !locale || !theme || !shortcutsEnabled || !shortcutShow || !shortcutPause || !shortcutStop || !shortcutHide) {
          throw new Error("Prompt composer controls are not visible and available");
        }

        await api.saveSettings({
          locale: "en-US",
          theme: "system",
          mode: "demo",
          autoSpeak: false,
          launchToTrayOnStartup: false,
          shortcutsEnabled: true,
          shortcuts: {
            show: "CommandOrControl+Alt+F10",
            pause: "CommandOrControl+Alt+F9",
            stop: "CommandOrControl+Alt+F8",
            hide: "CommandOrControl+Alt+F7"
          },
          monitorAllCodexWindows: false,
          speechRate: 1.25,
          lighting: { enabled: false, endpoint: "http://127.0.0.1:1", sleepEnabled: false }
        });
        const savedSettings = await api.loadSettings();
        if (
          savedSettings.mode !== "demo" ||
          savedSettings.autoSpeak !== false ||
          savedSettings.monitorAllCodexWindows !== false ||
          savedSettings.shortcutsEnabled !== true ||
          savedSettings.speechRate !== 1.25 ||
          savedSettings.shortcuts?.show !== "CommandOrControl+Alt+F10" ||
          savedSettings.shortcuts?.pause !== "CommandOrControl+Alt+F9" ||
          savedSettings.shortcuts?.stop !== "CommandOrControl+Alt+F8" ||
          savedSettings.shortcuts?.hide !== "CommandOrControl+Alt+F10" ||
          savedSettings.lighting?.enabled !== false ||
          Object.hasOwn(savedSettings, "remoteRelayToken")
        ) {
          throw new Error("Settings did not persist through the preload API");
        }
        const diagnostics = await api.getDiagnostics();
        if (!diagnostics.version || !diagnostics.logPath || !Array.isArray(diagnostics.recentEntries)) {
          throw new Error("Diagnostics snapshot did not return its version, path, and recent entries");
        }
        const launchToTray = document.querySelector("#launch-to-tray");
        const monitorAllWindows = document.querySelector("#monitor-all-windows");
        const speechRate = document.querySelector("#speech-rate");
        const lightingTab = document.querySelector("#settings-tab-lighting");
        const lightingPage = document.querySelector("#settings-page-lighting");
        const lightingEnabled = document.querySelector("#lighting-enabled");
        const lightingEndpoint = document.querySelector("#lighting-endpoint");
        const lightingCompleteHold = document.querySelector("#lighting-complete-hold");
        const lightingErrorAlarm = document.querySelector("#lighting-error-alarm-after");
        const lightingSleepEnabled = document.querySelector("#lighting-sleep-enabled");
        const lightingSleepAfter = document.querySelector("#lighting-sleep-after");
        if (!(launchToTray instanceof HTMLInputElement) || !(monitorAllWindows instanceof HTMLInputElement) ||
            !(speechRate instanceof HTMLInputElement) || !(lightingTab instanceof HTMLButtonElement) ||
            !(lightingPage instanceof HTMLElement) || !(lightingEnabled instanceof HTMLInputElement) ||
            !(lightingEndpoint instanceof HTMLInputElement) || !(lightingCompleteHold instanceof HTMLInputElement) ||
            !(lightingErrorAlarm instanceof HTMLInputElement) || !(lightingSleepEnabled instanceof HTMLInputElement) ||
            !(lightingSleepAfter instanceof HTMLInputElement)) {
          throw new Error("One or more settings controls are missing from the UI");
        }
        mode.value = "openai-codex";
        mode.dispatchEvent(new Event("change", { bubbles: true }));
        await waitForAsync(async () => (await api.loadSettings()).mode === "openai-codex", "Codex mode preference");
        mode.value = "demo";
        mode.dispatchEvent(new Event("change", { bubbles: true }));
        await waitForAsync(async () => (await api.loadSettings()).mode === "demo", "demo mode preference");
        autoSpeak.checked = true;
        autoSpeak.dispatchEvent(new Event("change", { bubbles: true }));
        await waitForAsync(async () => (await api.loadSettings()).autoSpeak === true, "automatic speech enabled preference");
        autoSpeak.checked = false;
        autoSpeak.dispatchEvent(new Event("change", { bubbles: true }));
        await waitForAsync(async () => (await api.loadSettings()).autoSpeak === false, "automatic speech disabled preference");
        shortcutsEnabled.checked = false;
        shortcutsEnabled.dispatchEvent(new Event("change", { bubbles: true }));
        await waitForAsync(async () => (await api.loadSettings()).shortcutsEnabled === false, "global shortcuts disabled preference");
        shortcutsEnabled.checked = true;
        shortcutsEnabled.dispatchEvent(new Event("change", { bubbles: true }));
        await waitForAsync(async () => (await api.loadSettings()).shortcutsEnabled === true, "global shortcuts enabled preference");
        for (const [shortcutId, accelerator] of [
          ["shortcut-show", "CommandOrControl+Alt+F10"],
          ["shortcut-pause", "CommandOrControl+Alt+F9"],
          ["shortcut-stop", "CommandOrControl+Alt+F8"]
        ]) {
          const shortcutInput = document.querySelector("#" + shortcutId);
          if (!(shortcutInput instanceof HTMLInputElement)) {
            throw new Error("The shortcut setting input is missing: " + shortcutId);
          }
          shortcutInput.value = accelerator;
          shortcutInput.dispatchEvent(new Event("change", { bubbles: true }));
          await waitForAsync(async () => (await api.loadSettings()).shortcuts?.[shortcutId.replace("shortcut-", "")] === accelerator, "shortcut binding " + shortcutId);
        }
        launchToTray.checked = true;
        launchToTray.dispatchEvent(new Event("change", { bubbles: true }));
        monitorAllWindows.checked = false;
        monitorAllWindows.dispatchEvent(new Event("change", { bubbles: true }));
        speechRate.value = "1.4";
        speechRate.dispatchEvent(new Event("input", { bubbles: true }));
        lightingTab.click();
        if (lightingPage.hidden) {
          throw new Error("The lighting settings tab did not open");
        }
        lightingEnabled.checked = false;
        lightingEnabled.dispatchEvent(new Event("change", { bubbles: true }));
        lightingEndpoint.value = "http://127.0.0.1:1";
        lightingEndpoint.dispatchEvent(new Event("change", { bubbles: true }));
        lightingCompleteHold.value = "3.7";
        lightingCompleteHold.dispatchEvent(new Event("change", { bubbles: true }));
        lightingErrorAlarm.value = "45";
        lightingErrorAlarm.dispatchEvent(new Event("change", { bubbles: true }));
        lightingSleepEnabled.checked = false;
        lightingSleepEnabled.dispatchEvent(new Event("change", { bubbles: true }));
        lightingSleepAfter.value = "13";
        lightingSleepAfter.dispatchEvent(new Event("change", { bubbles: true }));
        const expectedLightingScenes = {};
        for (const [sceneIndex, sceneId] of ["idle", "thinking", "speaking", "complete", "error"].entries()) {
          const color = document.querySelector("#lighting-scene-" + sceneId + "-color");
          const effect = document.querySelector("#lighting-scene-" + sceneId + "-effect");
          const brightness = document.querySelector("#lighting-scene-" + sceneId + "-brightness");
          const speed = document.querySelector("#lighting-scene-" + sceneId + "-speed");
          const intensity = document.querySelector("#lighting-scene-" + sceneId + "-intensity");
          if (!(color instanceof HTMLInputElement) || !(effect instanceof HTMLSelectElement) ||
              !(brightness instanceof HTMLInputElement) || !(speed instanceof HTMLInputElement) ||
              !(intensity instanceof HTMLInputElement) || effect.options.length === 0) {
            throw new Error("Lighting controls are missing for scene " + sceneId);
          }
          color.value = "#" + (sceneIndex + 1).toString().repeat(6);
          color.dispatchEvent(new Event("change", { bubbles: true }));
          effect.value = "Solid";
          effect.dispatchEvent(new Event("change", { bubbles: true }));
          brightness.value = String(100 + sceneIndex);
          brightness.dispatchEvent(new Event("input", { bubbles: true }));
          speed.value = String(30 + sceneIndex);
          speed.dispatchEvent(new Event("input", { bubbles: true }));
          intensity.value = String(60 + sceneIndex);
          intensity.dispatchEvent(new Event("input", { bubbles: true }));
          expectedLightingScenes[sceneId] = {
            color: color.value,
            effect: effect.value,
            brightness: Number(brightness.value),
            speed: Number(speed.value),
            intensity: Number(intensity.value)
          };
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
        const controlSettings = await api.loadSettings();
        if (controlSettings.launchToTrayOnStartup !== true || controlSettings.monitorAllCodexWindows !== false ||
            controlSettings.speechRate !== 1.4 || controlSettings.lighting?.enabled !== false ||
            controlSettings.lighting?.endpoint !== "http://127.0.0.1:1" ||
            controlSettings.lighting?.speechCompleteHoldMs !== 3700 ||
            controlSettings.lighting?.errorAlarmAfterMs !== 45000 ||
            controlSettings.lighting?.sleepEnabled !== false || controlSettings.lighting?.sleepAfterMs !== 780000) {
          throw new Error("The individual startup, monitor, speech, or lighting controls did not persist their values");
        }
        for (const [sceneId, expectedScene] of Object.entries(expectedLightingScenes)) {
          const actualScene = controlSettings.lighting?.scenes?.[sceneId];
          if (!actualScene || Object.entries(expectedScene).some(([key, value]) => actualScene[key] !== value)) {
            throw new Error("Lighting scene controls did not persist for " + sceneId);
          }
        }
        document.querySelector("#lighting-scene-idle-config").open=true;
        const idleMore=document.querySelector("#lighting-scene-idle-ramp").closest(".lighting-scene-card").querySelector(".scene-more");
        if(idleMore.open)throw new Error("Lighting advanced parameters not folded");
        idleMore.open=true;
        document.querySelector("#lighting-scene-idle-add-color").click();
        const second=document.querySelector("#lighting-scene-idle-extra-colors input");
        if(!second)throw new Error("Second color picker missing");
        second.value="#4fc9a0";second.dispatchEvent(new Event("input",{bubbles:true}));
        document.querySelector("#lighting-scene-idle-add-group").click();
        const primary=document.querySelector("#lighting-scene-idle-color");
        primary.value="#838cf4";primary.dispatchEvent(new Event("change",{bubbles:true}));
        await waitForAsync(async()=>((await api.loadSettings()).lighting?.scenes?.idle?.colorGroupIndex===1),"second lighting group saved");
        const groupSettings=await api.loadSettings();
        const groupScene=groupSettings.lighting.scenes.idle;
        if(groupScene.colorGroups?.length!==2||groupScene.colorGroupIndex!==1||groupScene.colorGroups[0][1]!=="#4fc9a0"||groupScene.colorGroups[1][0]!=="#838cf4"||groupScene.palette!=="* Color Gradient")throw new Error("Multiple color groups failed persistence");
        const groupPicker=document.querySelector("#lighting-scene-idle-group");
        groupPicker.value="0";groupPicker.dispatchEvent(new Event("change",{bubbles:true}));
        if(document.querySelector("#lighting-scene-idle-color").value!=="#111111")throw new Error("Saved color group not restored");
        if(${Boolean(process.env.VOICE_STUDIO_UI_WLED_FIXTURE)}){
          const paletteEffect=document.querySelector("#lighting-scene-idle-effect");
          if(![...paletteEffect.options].some(o=>o.value==="Palette"))throw new Error("Actual WLED effect fixture unavailable");
          paletteEffect.value="Palette";paletteEffect.dispatchEvent(new Event("change",{bubbles:true}));
          document.querySelector("#lighting-scene-idle-palette-trigger").click();
          const paletteSearch=document.querySelector("#lighting-scene-idle-palette-search");
          paletteSearch.value="Ocean";paletteSearch.dispatchEvent(new Event("input",{bubbles:true}));
          const ocean=document.querySelector('#lighting-scene-idle-palette-list button[data-palette="Ocean"]');
          if(!ocean||!ocean.querySelector(".palette-option-strip").style.background.includes("rgb"))throw new Error("Real device palette gradient missing");
          ocean.click();
          await waitForAsync(async()=>((await api.loadSettings()).lighting?.scenes?.idle?.palette==="Ocean"),"selected live palette saved");
          const custom=document.querySelector('#lighting-scene-idle-effect-params [data-effect-param="custom1"]');
          const toggle=document.querySelector('#lighting-scene-idle-effect-params [data-effect-param="check1"]');
          if(!custom||!toggle)throw new Error("Palette-specific controls missing");
          custom.value="83";custom.dispatchEvent(new Event("input",{bubbles:true}));
          toggle.checked=!toggle.checked;toggle.dispatchEvent(new Event("change",{bubbles:true}));
          await waitForAsync(async()=>((await api.loadSettings()).lighting?.scenes?.idle?.custom1===83),"custom effect parameter saved");
          if((await api.loadSettings()).lighting.scenes.idle.check1!==toggle.checked)throw new Error("Custom effect checkbox not saved");
          paletteEffect.value="Solid";paletteEffect.dispatchEvent(new Event("change",{bubbles:true}));
          if(!document.querySelector("#lighting-scene-idle-palette-picker").hidden||document.querySelector("#lighting-scene-idle-effect-params [data-effect-param]"))throw new Error("Unsupported effect controls were not hidden");
          paletteEffect.value="Palette";paletteEffect.dispatchEvent(new Event("change",{bubbles:true}));
          if(document.querySelector('#lighting-scene-idle-effect-params [data-effect-param="custom1"]').value!=="83")throw new Error("Per-effect parameter was not restored");
        }
        idleMore.open=false;
        document.querySelector("#lighting-scene-idle-config").open=false;
        let copiedSetupCommand = "";
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: async (value) => { copiedSetupCommand = value; } }
        });
        const relayCopy = document.querySelector("#remote-relay-copy");
        const relayCopyStatus = document.querySelector("#remote-relay-status");
        if (!(relayCopy instanceof HTMLButtonElement) || !(relayCopyStatus instanceof HTMLElement)) {
          throw new Error("The remote relay copy controls are missing");
        }
        if (relayCopy.disabled) {
          if (copiedSetupCommand !== "" || !relayCopyStatus.textContent.includes("Loopback only")) {
            throw new Error("Default loopback-only setup exposed a remote command");
          }
        } else {
          relayCopy.click();
          await waitFor(() => relayCopyStatus.textContent === "Command copied. Run it in PowerShell on the Windows Codex PC.", "remote relay setup copy feedback");
          if (!copiedSetupCommand.startsWith("$headers = @{ Authorization = ")) {
            throw new Error("The remote relay copy action did not copy the authenticated setup command");
          }
        }
        let diagnosticsFolderOpened = false;
        if (${openDiagnosticsInSmoke}) {
          const openLogs = document.querySelector("#open-logs");
          if (!(openLogs instanceof HTMLButtonElement)) {
            throw new Error("The diagnostics open-folder button is missing");
          }
          const previousSystemMessageCount = document.querySelectorAll(".message.system").length;
          openLogs.click();
          await waitFor(() => document.querySelectorAll(".message.system").length > previousSystemMessageCount, "diagnostics folder open result");
          const lastSystemMessage = [...document.querySelectorAll(".message.system .content")].at(-1)?.textContent || "";
          if (lastSystemMessage !== "Opened the logs folder.") {
            throw new Error("The diagnostics UI did not report a successful folder open");
          }
          diagnosticsFolderOpened = true;
        }
        mode.value = "demo";
        autoSpeak.checked = false;
        shortcutsEnabled.checked = true;
        shortcutShow.value = "CommandOrControl+Alt+F10";
        shortcutPause.value = "CommandOrControl+Alt+F9";
        shortcutStop.value = "CommandOrControl+Alt+F8";
        shortcutHide.value = "CommandOrControl+Alt+F7";
        theme.value = "dark";
        theme.dispatchEvent(new Event("change", { bubbles: true }));
        if (document.documentElement.dataset.theme !== "dark") {
          throw new Error("Theme selection was not applied to the renderer");
        }
        if (getComputedStyle(document.documentElement).getPropertyValue("--canvas").trim() !== "#0a0d13") {
          throw new Error("Dark theme palette was not applied");
        }
        locale.value = "zh-CN";
        locale.dispatchEvent(new Event("change", { bubbles: true }));
        await waitFor(() => document.documentElement.lang === "zh-CN" && send.textContent === "发送提示词", "Chinese localization");
        locale.value = "en-US";
        locale.dispatchEvent(new Event("change", { bubbles: true }));
        await waitFor(() => document.documentElement.lang === "en-US" && send.textContent === "Send Prompt", "English localization");
        await new Promise((resolve) => setTimeout(resolve, 450));
        const updatedSettings = await api.loadSettings();
        if (updatedSettings.locale !== "en-US" || updatedSettings.theme !== "dark") {
          throw new Error("Locale and theme changes were not persisted from the settings controls");
        }
        const seededMonitorStatus = await api.seedSmokeMonitorReplies();
        if (seededMonitorStatus.pendingReads.length !== 1 || seededMonitorStatus.pendingReads[0]?.sessionId !== "ui-smoke-session-a") {
          throw new Error("The synthetic monitor fixture did not create one expected pending reply");
        }
        const monitoredSessionKey = "ui-smoke-host:ui-smoke-session-a";
        const monitoredSessionsReady = await api.getBridgeStatus();
        if (!monitoredSessionsReady.monitoredSessions.some((item) => item.sessionKey === monitoredSessionKey) || monitoredSessionsReady.pendingReads.length !== 1) {
          throw new Error("Synthetic monitor state mismatch: " + JSON.stringify({ monitored: monitoredSessionsReady.monitoredSessions.map((item) => item.sessionKey), pending: monitoredSessionsReady.pendingReads.map((item) => item.sessionId) }));
        }
        if (monitoredSessionsReady.pendingReads[0]?.sessionId !== "ui-smoke-session-a") {
          throw new Error("The interrupted session reply was not retained as pending");
        }
        await waitFor(() => !document.querySelector("#play-next-pending").disabled, "pending queue render");
        document.querySelector("#play-next-pending").click();
        await waitForAsync(async () => {
          const status = await api.getBridgeStatus();
          return status.pendingReads.length === 1 && status.pendingReads[0]?.sessionId === "ui-smoke-session-b";
        }, "play-next-pending queue transition");
        document.querySelector("#clear-pending").click();
        await waitForAsync(async () => (await api.getBridgeStatus()).pendingReads.length === 0, "clear-pending action");
        const sessionCard = [...document.querySelectorAll(".session-monitor-card")].find((card) => card.textContent?.includes("UI Smoke Session A"));
        const sessionActions = sessionCard?.querySelectorAll(".session-monitor-actions button");
        if (!sessionActions || sessionActions.length !== 2) {
          throw new Error("The monitored session card is missing select and replay actions");
        }
        sessionActions[0].click();
        await waitForAsync(async () => (await api.getBridgeStatus()).pinnedMonitorSessionId === monitoredSessionKey, "select monitored session action");
        await waitFor(() => !document.querySelector("#session-monitor-unpin").disabled, "selected session pin control");
        document.querySelector("#session-monitor-unpin").click();
        await waitForAsync(async () => (await api.getBridgeStatus()).pinnedMonitorSessionId === null, "unpin monitored session action");
        await waitFor(() => [...document.querySelectorAll(".session-monitor-card")].some((card) => card.textContent?.includes("UI Smoke Session A")), "session list after unpin");
        prompt.value = "Show the roadmap";

        const completion = new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            unsubscribe();
            reject(new Error("Timed out waiting for the demo reply"));
          }, 12000);
          const unsubscribe = api.onConversationEvent((event) => {
            if (event.type === "complete") {
              clearTimeout(timeout);
              unsubscribe();
              resolve(event.content);
            } else if (event.type === "error") {
              clearTimeout(timeout);
              unsubscribe();
              reject(new Error(event.message));
            }
          });
        });

        send.click();
        const answer = await completion;
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const userCard = transcript.querySelector(".message.user .content");
        const assistantCard = transcript.querySelector(".message.assistant .content");
        if (!userCard || userCard.textContent !== "Show the roadmap" || !assistantCard || assistantCard.textContent !== answer || !answer.includes("Recommended next milestone")) {
          throw new Error("The prompt and completed assistant reply were not rendered in the transcript");
        }
        const answerActions = assistantCard.closest(".message")?.querySelectorAll(".message-actions button");
        if (!answerActions || answerActions.length !== 3) {
          throw new Error("The assistant reply is missing read, replay, and stop actions");
        }
        if (document.querySelector("#stream-status")?.textContent !== "Completed") {
          throw new Error("The conversation status did not reach Completed");
        }

        answerActions[2].click();
        await waitFor(() => document.querySelector("#speech-status")?.textContent === "Speech: stopped", "per-answer stop control");
        clear.click();
        await waitFor(() => transcript.childElementCount === 0, "transcript reset");
        const replayActions = [...document.querySelectorAll(".session-monitor-card")].find((card) => card.textContent?.includes("UI Smoke Session A"))?.querySelectorAll(".session-monitor-actions button");
        if (!replayActions || replayActions.length !== 2) {
          throw new Error("The monitored session replay action was not restored after unpinning");
        }
        replayActions[1].click();
        await waitForAsync(async () => {
          const status = await api.getBridgeStatus();
          return status.pinnedMonitorSessionId === monitoredSessionKey && status.pendingReads.length === 0;
        }, "replay-latest monitored session action");
        return { composerVisible: true, themeApplied: true, chineseAndEnglishLocalization: true, settingsRoundTrip: true, detailedSettingsControlsPersisted: true, remoteRelaySetupCopied: true, relayTokenRedacted: true, diagnosticsFolderOpened, monitorSessionSelection: true, pendingPlayAndClear: true, latestReplyReplay: true, streamedReplyRendered: true, perAnswerActions: true, perAnswerStopWorks: true, clearTranscriptWorks: true };
      })()
    `);
    Object.assign(result as Record<string, unknown>, { libraryVisuals: visuals });
    smokeSpeechCompletions[0]?.();
    const replayDeadline = Date.now() + 4000;
    while (smokeSpeechRequests.length < 2 && Date.now() < replayDeadline) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }
    smokeAssert(smokeSpeechRequests.length === 2, `Replay speech request count was ${smokeSpeechRequests.length}.`);
    stopAutoPlayback(mainWindow, { preservePending: false });
    clearPendingReads();
    for (const resolveCompletion of smokeSpeechCompletions.splice(0)) {
      resolveCompletion();
    }
    if(process.env.VOICE_STUDIO_LIGHTING_SCREENSHOT){
      await mainWindow.webContents.executeJavaScript(`document.querySelector("#settings-tab-lighting").click();document.querySelector("#locale").value="zh-CN";document.querySelector("#locale").dispatchEvent(new Event("change",{bubbles:true}));`);
      await new Promise(resolve=>setTimeout(resolve,450));
      writeFileSync(process.env.VOICE_STUDIO_LIGHTING_SCREENSHOT,(await mainWindow.webContents.capturePage()).toPNG());
    }
    const acceleratorPrefix = process.platform === "darwin" ? "Command+Alt+F" : "Control+Alt+F";
    const registered = {
      show: globalShortcut.isRegistered(`${acceleratorPrefix}10`),
      pause: globalShortcut.isRegistered(`${acceleratorPrefix}9`),
      stop: globalShortcut.isRegistered(`${acceleratorPrefix}8`),
      hide: globalShortcut.isRegistered(`${acceleratorPrefix}10`) && !globalShortcut.isRegistered(`${acceleratorPrefix}7`)
    };
    smokeAssert(Object.values(registered).every(Boolean), "One or more configured global shortcuts were not registered.");
    const shortcutSettings = normalizeShortcutSettings(loadSettings());
    const shortcutAction = (name: keyof ShortcutSettings): (() => void) => {
      const action = smokeShortcutActions.get(shortcutSettings[name]);
      smokeAssert(action, `The ${name} shortcut callback was not captured in test isolation.`);
      return action;
    };
    const showShortcut = shortcutAction("show");
    const pauseShortcut = shortcutAction("pause");
    const stopShortcut = shortcutAction("stop");
    const hideShortcut = shortcutAction("hide");

    mainWindow.hide();
    showShortcut();
    smokeAssert(mainWindow.isVisible(), "The show shortcut callback did not show the window.");
    const showShortcutWorks = mainWindow.isVisible();
    hideShortcut();
    smokeAssert(!mainWindow.isVisible(), "The hide shortcut callback did not hide the window.");
    const hideShortcutWorks = !mainWindow.isVisible();
    showShortcut();
    smokeAssert(mainWindow.isVisible(), "The show shortcut callback did not restore a hidden window.");

    speechPlaybackPaused = false;
    currentRead = { id: "shortcut-smoke-current", sessionId: "shortcut-smoke-session", sessionTitle: "Shortcut smoke", preview: "Shortcut smoke speech", timestamp: new Date().toISOString(), sessionKey: "shortcut-smoke-session", text: "Shortcut smoke speech" };
    await mainWindow.webContents.executeJavaScript("document.querySelector('#pause-speech').click()");
    const pauseUiDeadline = Date.now() + 1000;
    while (!speechPlaybackPaused && Date.now() < pauseUiDeadline) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }
    smokeAssert(speechPlaybackPaused, "The speech pause button did not pause the active read.");
    await mainWindow.webContents.executeJavaScript("document.querySelector('#resume-speech').click()");
    const resumeUiDeadline = Date.now() + 1000;
    while (speechPlaybackPaused && Date.now() < resumeUiDeadline) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }
    smokeAssert(!speechPlaybackPaused, "The speech resume button did not resume the active read.");
    const speechControlsWorked = true;
    pauseShortcut();
    smokeAssert(speechPlaybackPaused, "The pause shortcut callback did not pause the active read.");
    pauseShortcut();
    smokeAssert(!speechPlaybackPaused, "The pause shortcut callback did not resume the active read.");
    const pauseShortcutWorks = !speechPlaybackPaused;

    currentRead = { id: "shortcut-smoke-stop", sessionId: "shortcut-smoke-session", sessionTitle: "Shortcut smoke", preview: "Stop shortcut smoke speech", timestamp: new Date().toISOString(), sessionKey: "shortcut-smoke-session", text: "Stop shortcut smoke speech" };
    stopShortcut();
    smokeAssert(currentRead === null && pendingReads.some((item) => item.id === "shortcut-smoke-stop"), "The stop shortcut callback did not stop speech and preserve the interrupted read in pending.");
    const stopShortcutWorks = currentRead === null;
    clearPendingReads();
    if (typeof result === "object" && result !== null) {
      (result as Record<string, unknown>).globalShortcutsRegistered = registered;
      (result as Record<string, unknown>).shortcutActions = {
        show: showShortcutWorks,
        hide: hideShortcutWorks,
        pauseAndResume: pauseShortcutWorks,
        stop: stopShortcutWorks
      };
      (result as Record<string, unknown>).speechControlButtons = speechControlsWorked;
    }
    process.stdout.write(`${JSON.stringify(result)}\n`);
    isQuitting = true;
    app.exit(0);
  } catch (error) {
    process.stderr.write(`UI smoke test failed: ${error instanceof Error ? error.message : String(error)}\n`);
    isQuitting = true;
    app.exit(1);
  }
}

async function runSpeechSmokeTest(mainWindow: BrowserWindow): Promise<void> {
  try {
    smokeAssert(process.platform === "darwin", "The real speech smoke test is currently supported only on macOS.");
    subtitleOverlay.beginSmokeProbe();
    const phrase = "Codex Voice Studio speech playback check. Pause, resume, and stop.";
    const started = await speakText(mainWindow, phrase, "en-US", 0.7);
    smokeAssert(started.ok && started.backend === "macos-speech-progress", "macOS speech playback did not start.");
    smokeAssert(isSpeechProcessActive(speechProcess), "The speech process exited before pause could be checked.");

    await new Promise((resolvePromise) => setTimeout(resolvePromise, 180));
    let overlayInspection: Record<string, unknown> | null = null;
    const captionDeadline = Date.now() + 4000;
    while (Date.now() < captionDeadline) {
      overlayInspection = await subtitleOverlay.inspectSmoke();
      if (overlayInspection?.text && overlayInspection.glowRendered === true) break;
      await new Promise(resolve => setTimeout(resolve, 60));
    }
    smokeAssert(overlayInspection?.visible === true && overlayInspection.focused === false && overlayInspection.alwaysOnTop === true && overlayInspection.transparent === true, "Subtitle overlay must be visible, transparent, always-on-top, nonfocused.");
    smokeAssert(typeof overlayInspection?.text === "string" && overlayInspection.text.length > 0 && overlayInspection.text.length < phrase.length && phrase.startsWith(overlayInspection.text), "Subtitles must progressively reveal actual prefix, not the whole text.");
    smokeAssert(overlayInspection?.glowRendered === true, "Official VoiceBeam did not render.");
    const paused = pauseSpeechPlayback();
    smokeAssert(paused.ok && speechPlaybackPaused, "The active macOS speech process did not pause.");

    await new Promise((resolvePromise) => setTimeout(resolvePromise, 180));
    const resumed = resumeSpeechPlayback(mainWindow);
    smokeAssert(resumed.ok && !speechPlaybackPaused, "The paused macOS speech process did not resume.");

    await new Promise((resolvePromise) => setTimeout(resolvePromise, 180));
    stopAutoPlayback(mainWindow, { preservePending: false });
    smokeAssert(!isSpeechProcessActive(speechProcess), "The macOS speech process did not stop.");

    const waitForNaturalSpeechCompletion = async (label: string): Promise<boolean> => {
      const deadline = Date.now() + 12_000;
      while (isSpeechProcessActive(speechProcess) && Date.now() < deadline) {
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 40));
      }
      smokeAssert(!isSpeechProcessActive(speechProcess), `The macOS ${label} did not finish naturally.`);
      return true;
    };
    const fullRead = await speakText(mainWindow, "This is a complete speech playback check.", "en-US", 0.7);
    smokeAssert(fullRead.ok && fullRead.backend === "macos-speech-progress", "The full-read speech check did not start.");
    const fullReadCompleted = await waitForNaturalSpeechCompletion("full read");
    const replay = await speakText(mainWindow, "This is a complete speech playback check.", "en-US", 0.7);
    smokeAssert(replay.ok && replay.backend === "macos-speech-progress", "The replay speech check did not start.");
    const replayCompleted = await waitForNaturalSpeechCompletion("replay");

    smokeAssert(remoteRelayServer !== null, "The remote reply relay did not start for the speech smoke test.");
    await waitForServer(remoteRelayServer);
    const remoteAddress = remoteRelayServer.address();
    smokeAssert(typeof remoteAddress === "object" && remoteAddress !== null, "The remote relay has no TCP address.");
    const remoteText =
      "Authenticated remote reply reached the isolated queue and is now playing through the macOS system speech backend.";
    const remoteReply = await fetch(`http://127.0.0.1:${remoteAddress.port}/remote-log`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${remoteRelayToken()}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        hostId: "speech-smoke-host",
        sessionId: "speech-smoke-session",
        sessionKey: "speech-smoke-host:speech-smoke-session",
        turnId: `speech-smoke-${Date.now()}`,
        timestamp: new Date().toISOString(),
        text: remoteText
      })
    });
    const remoteReplyBody = await remoteReply.json() as { ok?: boolean };
    smokeAssert(remoteReply.status === 200 && remoteReplyBody.ok === true, "The authenticated remote reply did not reach the playback handler.");
    const remotePlaybackDeadline = Date.now() + 4000;
    while (!isSpeechProcessActive(speechProcess) && Date.now() < remotePlaybackDeadline) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
    }
    const remotePlaybackStarted = isSpeechProcessActive(speechProcess);
    smokeAssert(remotePlaybackStarted, "The authenticated remote reply did not start the real speech backend.");
    const remoteReplyCompleted = await waitForNaturalSpeechCompletion("authenticated remote reply");

    process.stdout.write(`${JSON.stringify({
      backendStarted: started.backend, progressiveSubtitleOverlay: { ...overlayInspection, text: undefined, progressiveActualWords: true }, subtitleProbe: subtitleOverlay.probeResult(),
      pauseSucceeded: paused.ok,
      resumeSucceeded: resumed.ok,
      stopSucceeded: !isSpeechProcessActive(speechProcess),
      fullReadCompleted,
      replayCompleted,
      authenticatedRemoteReplyAccepted: remoteReply.status === 200,
      authenticatedRemoteReplyPlaybackStarted: remotePlaybackStarted,
      authenticatedRemoteReplyCompleted: remoteReplyCompleted,
      testPhraseWords: phrase.split(/\s+/).length
    })}\n`);
    isQuitting = true;
    app.exit(0);
  } catch (error) {
    stopAutoPlayback(mainWindow, { preservePending: false });
    process.stderr.write(`Speech smoke test failed: ${error instanceof Error ? error.message : String(error)}\n`);
    isQuitting = true;
    app.exit(1);
  }
}

async function runWledSpeechLifecycleSmokeTest(mainWindow:BrowserWindow):Promise<void>{
  try{
    const fixture=lightingLifecycleSmokeEndpoint!;
    const snapshots:any[]=[];
    const read=()=>mainWindow.webContents.executeJavaScript(`(()=>{const h=document.querySelector('#libraries-voice-ring'),c=h?.querySelector('canvas');return {status:h?.dataset.pixelStatus,received:Number(h?.dataset.pixelReceivedRevision||0),painted:Number(c?.dataset.wledPaintedRevision||0),state:h?.dataset.libraryState};})()`);
    const wait=async(label:string,predicate:()=>Promise<boolean>,timeoutMs=12000)=>{
      const deadline=Date.now()+timeoutMs;
      while(Date.now()<deadline){if(await predicate())return;await new Promise(r=>setTimeout(r,60));}
      throw new Error("Timed out: "+label);
    };
    const mark=async(label:string)=>snapshots.push({label,...await read()});
    await wait("initial real renderer frame",async()=>{const s=await read();return s.status==="live"&&s.painted>0&&lightingController.getVisualState().connection==="confirmed";});
    await mark("initial idle");
    const phrase="A complete monitored answer. Play, finish, replay.";
    const reply:SessionMonitorReply={dedupeKey:"wled-speech-smoke-first",filePath:"",sessionId:"wled-smoke-session",sessionKey:"wled-smoke-host:wled-smoke-session",sessionTitle:"WLED fixture",hostId:"wled-smoke-host",turnId:"wled-smoke-first",source:"remote_log",text:phrase,timestamp:new Date().toISOString()};
    await handleDetectedSessionReply(mainWindow,reply);
    await wait("first playback lighting",async()=>{const s=await read();return s.state==="speaking"&&lightingController.getVisualState().scene==="speaking"&&smokeSpeechCompletions.length>0;});
    await mark("reading");
    smokeSpeechCompletions.shift()!();
    await wait("complete lighting",async()=>lightingController.getVisualState().scene==="complete");
    await mark("completed");
    await replayLatestMonitorSession(mainWindow,reply.sessionKey!);
    await wait("same monitored reply replay",async()=>{const s=await read();return s.state==="speaking"&&lightingController.getVisualState().scene==="speaking"&&smokeSpeechCompletions.length>0;});
    await mark("re-reading");
    await wait("Peek stream recovered after speech-era stall",async()=>{
      const s=await read();const f=await fetch(fixture+"/test/status").then(r=>r.json()) as {connections:number};
      return f.connections>=2&&s.status==="live"&&s.painted>0&&s.state==="speaking";
    },15000);
    smokeAssert(lightingController.getCurrentState()==="speaking","Old completion idle timer overrode replay.");
    await mark("recovered during reread");
    smokeSpeechCompletions.shift()!();
    await wait("idle restored after last actual playback",async()=>{const s=await read();return s.state==="idle"&&s.status==="live"&&s.painted>0&&lightingController.getVisualState().scene==="idle";});
    await mark("second completion idle");
    const f=await fetch(fixture+"/test/status").then(r=>r.json());
    process.stdout.write(JSON.stringify({ok:true,snapshots,hardwareFixture:f})+"\n");
    isQuitting=true;app.exit(0);
  }catch(error){process.stderr.write("WLED lifecycle smoke failed: "+String(error)+"\n");isQuitting=true;app.exit(1)}
}

app.whenReady().then(() => {
  app.setAppUserModelId(APP_USER_MODEL_ID);
  if(process.platform==="darwin"){
    const icon=nativeImage.createFromPath(resolveAssetPath("app-icon.png")||appIconPath());
    if(!icon.isEmpty())app.dock?.setIcon(icon);
  }
  writeDiagnosticsLog("INFO", "App ready.", {
    version: app.getVersion(),
    platform: process.platform,
    appUserModelId: APP_USER_MODEL_ID
  });
  if (process.env.VOICE_STUDIO_TEST_ISOLATION === "1") {
    saveSettings({
      locale: "en-US",
      theme: "system",
      mode: "demo",
      autoSpeak: false,
      launchToTrayOnStartup:
        process.env.VOICE_STUDIO_TRAY_SMOKE_TEST === "1" ||
        (process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_SMOKE === "1" &&
          process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_ACTION === "show"),
      shortcutsEnabled: process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_SMOKE === "1",
      shortcuts: {
        ...(process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_SMOKE === "1"
          ? shortcutDeliverySmokeSettings(process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_ACTION || "hide")
          : {
              show: "Command+Alt+Shift+J",
              pause: "Command+Alt+Shift+L",
              stop: "Command+Alt+Shift+M",
              hide: "Command+Alt+Shift+K"
            })
      },
      monitorAllCodexWindows: false,
      speechRate: 1.25,
      lighting: lightingLifecycleSmokeEndpoint ? {enabled:true,endpoint:lightingLifecycleSmokeEndpoint,sleepEnabled:false,smartEnabled:false,
        speechCompleteHoldMs:500,scenes:{idle:{effect:"Solid",brightness:20},speaking:{effect:"Flow",brightness:90},complete:{effect:"Sweep",brightness:70}}} :
        { enabled: false, endpoint: "http://127.0.0.1:1", sleepEnabled: false }
    });
  }
  if (process.env.VOICE_STUDIO_SMOKE_TEST === "1") {
    smokeAssert(
      monitoredSessionsRootPath() === codexSessionsRootPath() &&
      sessionIndexPath() === join(TEST_ISOLATION_DATA_ROOT, "session_index.jsonl"),
      "The UI smoke test is not isolated from the user's Codex session files."
    );
  }
  const persistedSettings = loadSettings();
  loadSessionReplyHistory();
  const sessionHistoryCleanupTimer = setInterval(() => {
    try {
      pruneExpiredReadItems();
    } catch (error) {
      writeDiagnosticsLog("WARN", "Failed to prune expired session reply history.", {
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }, 60 * 60 * 1000);
  sessionHistoryCleanupTimer.unref();
  const startHidden = persistedSettings.launchToTrayOnStartup === true;
  const mainWindow = createWindow(startHidden);
  createTray(mainWindow);
  refreshNativeChrome(mainWindow, persistedSettings);
  registerGlobalShortcuts(mainWindow, persistedSettings);
  if (process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_SMOKE === "1") {
    const actionName = process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_ACTION || "hide";
    const accelerator = shortcutDeliverySmokeSettings(actionName)[actionName as keyof ShortcutSettings];
    smokeAssert(accelerator, `Unknown native shortcut action: ${actionName}`);
    smokeAssert(globalShortcut.isRegistered(accelerator), `The ${accelerator} shortcut was not registered.`);
    if (actionName === "pause" || actionName === "stop") {
      currentRead = {
        id: "shortcut-delivery-smoke-current",
        sessionId: "shortcut-delivery-smoke",
        sessionTitle: "Shortcut delivery smoke",
        preview: "Shortcut delivery smoke read",
        timestamp: new Date().toISOString(),
        sessionKey: "shortcut-delivery-smoke",
        text: "Shortcut delivery smoke read"
      };
    }
    mainWindow.webContents.once("did-finish-load", () => {
      const deliveryTimeoutMs = Number.parseInt(process.env.VOICE_STUDIO_SHORTCUT_DELIVERY_TIMEOUT_MS || "", 10) || 6000;
      process.stdout.write(`SHORTCUT_SMOKE_READY ${actionName} ${accelerator} visible=${mainWindow.isVisible()}\nPress the displayed shortcut within ${Math.round(deliveryTimeoutMs / 1000)} seconds.\n`);
      const timeout = setTimeout(() => {
        process.stderr.write(`Shortcut delivery timed out for ${actionName} (${accelerator}).\n`);
        isQuitting = true;
        app.exit(1);
      }, deliveryTimeoutMs);
      const poll = setInterval(() => {
        if (actionName === "hide" && !mainWindow.isVisible()) {
          clearTimeout(timeout);
          clearInterval(poll);
          process.stdout.write(`SHORTCUT_SMOKE_RECEIVED ${actionName}\n`);
          isQuitting = true;
          app.exit(0);
        }
      }, 25);
    });
  }
  startRawTextRelayServer(mainWindow);
  startRemoteLogRelayServer(mainWindow);
  sessionMonitor = new CodexSessionMonitor({
    rootDir: codexSessionsRootPath(),
    onReply: async (reply) => handleDetectedSessionReply(mainWindow, reply),
    onStatusChange: () => {
      publishBridgeStatus(mainWindow);
    }
  });

  ipcMain.handle("status:get", async () => {
    return conversationService.getAdapterAvailability();
  });

  ipcMain.handle("bridge-status:get", async () => {
    return buildBridgeStatus();
  });

  ipcMain.handle("settings:load", async () => {
    const settings = loadSettings();
    delete settings.remoteRelayToken;
    return settings;
  });

  ipcMain.handle("remote-relay:setup:get", async () => getRemoteRelaySetup());

  ipcMain.handle("settings:save", async (_event, settings: Record<string, unknown>, editedScene?: LightingSceneId) => {
    saveSettings(settings);
    pixelPreview?.sync();
    const merged=loadSettings();
    refreshNativeChrome(mainWindow, merged);
    registerGlobalShortcuts(mainWindow, merged);
    const scene=editedScene&&["idle","thinking","speaking","complete","error"].includes(editedScene)?editedScene:undefined;
    const lightingResult=await applyRuntimeSettings(mainWindow, merged, scene);
    writeDiagnosticsLog("INFO", "Settings updated.", {
      locale: settings.locale,
      mode: settings.mode,
      autoSpeak: settings.autoSpeak,
      launchToTrayOnStartup: settings.launchToTrayOnStartup,
      monitorAllCodexWindows: settings.monitorAllCodexWindows,
      shortcuts: normalizeShortcutSettings(settings),
      speechRate: settings.speechRate,
      lightingEnabled:
        typeof settings.lighting === "object" && settings.lighting !== null
          ? (settings.lighting as Record<string, unknown>).enabled
          : undefined,
      lightingEndpoint:
        typeof settings.lighting === "object" && settings.lighting !== null
          ? (settings.lighting as Record<string, unknown>).endpoint
          : undefined
    });
    return { ok: true, lightingResult };
  });

  ipcMain.handle("conversation:send", async (_event, request: ChatRequest) => {
    if(process.env.VOICE_STUDIO_TEST_ISOLATION!=="1")return {ok:false};
    const settings = loadSettings();
    lightingErrorAlarmActive = false;
    scheduleConversationStuckAlarm(mainWindow);
    lightingController.clearReplyContext();
    void syncLightingState("thinking", settings);

    void conversationService.run(request, (conversationEvent) => {
      mainWindow.webContents.send("conversation:event", conversationEvent);

      const runtimeSettings = loadSettings();
      if (conversationEvent.type === "status") {
        void syncLightingState("thinking", runtimeSettings);
        return;
      }

      if (conversationEvent.type === "complete") {
        lightingController.setReplyContext(conversationEvent.content);
        clearConversationStuckTimer();
        void syncLightingState("complete", runtimeSettings);
        return;
      }

      if (conversationEvent.type === "error") {
        clearConversationStuckTimer();
        void syncLightingState("error", runtimeSettings);
      }
    });

    return { ok: true };
  });

  ipcMain.handle("conversation:reset", async (_event, mode?: "demo" | "openai-codex") => {
    if(process.env.VOICE_STUDIO_TEST_ISOLATION!=="1")return {ok:false};
    clearConversationStuckTimer();
    lightingErrorAlarmActive = false;
    conversationService.reset(mode);
    await syncLightingState("idle", loadSettings());
    return { ok: true };
  });

  ipcMain.handle(
    "speech:speak",
    async (_event, payload: { text: string; locale: string; rate: number }) => {
      stopAutoPlayback(mainWindow, { preservePending: false });
      const result = await speakText(mainWindow, payload.text, payload.locale, payload.rate);
      return result;
    }
  );

  ipcMain.handle("lighting:sync-pixels", async()=>{pixelPreview?.sync();return {ok:true};});
  ipcMain.handle("lighting:refresh-pixels", async()=>{pixelPreview?.refresh();return {ok:true};});
  ipcMain.handle("lighting:get-info", async (_event,options?:{full?:boolean;force?:boolean}) => {
    // UI regression tests may use a read-only WLED metadata capture. Never route
    // a fixture in the actual installed app or issue scene writes to that device.
    if(process.env.VOICE_STUDIO_TEST_ISOLATION==="1"&&process.env.VOICE_STUDIO_UI_WLED_FIXTURE){
      const fixture=JSON.parse(readFileSync(process.env.VOICE_STUDIO_UI_WLED_FIXTURE,"utf8"));
      const settings=normalizeLightingSettings(loadSettings());
      return {available:true,enabled:settings.enabled,endpoint:settings.endpoint,deviceName:"WLED metadata fixture",effects:fixture.effects,palettes:fixture.palettes,
        palettePreviews:fixture.palettePreviews,effectDetails:parseEffectDetails(fixture.effects,fixture.fxdata),currentState:lightingController.getCurrentState(),visual:lightingController.getVisualState()};
    }
    return lightingController.getDeviceInfo(loadSettings(),options);
  });

  ipcMain.handle("lighting:rotate-smart", async () => lightingController.rotateSmartNow(loadSettings()));
  ipcMain.handle("lighting:preview", async (_event, sceneId: LightingSceneId) => {
    if (
      sceneId !== "idle" &&
      sceneId !== "thinking" &&
      sceneId !== "speaking" &&
      sceneId !== "complete" &&
      sceneId !== "error"
    ) {
      return { ok: false, error: "Unknown lighting scene." };
    }

    return lightingController.previewScene(sceneId, loadSettings());
  });

  ipcMain.handle("window:show", async () => {
    showMainWindow(mainWindow);
    return { ok: true };
  });

  ipcMain.handle("diagnostics:get", async () => {
    return diagnosticsState();
  });

  ipcMain.handle("diagnostics:open-logs", async () => {
    return openDiagnosticsDirectory();
  });

  ipcMain.handle("speech:stop", async () => {
    lightingErrorAlarmActive = false;
    stopAutoPlayback(mainWindow, { preservePending: false });
    await syncLightingState("idle", loadSettings());
    return { ok: true };
  });

  ipcMain.handle("speech:pause", async () => {
    const result = pauseSpeechPlayback();
    if (result.ok) {
      publishSpeechStatus(mainWindow, { status: "paused" });
      publishBridgeStatus(mainWindow);
    }
    return result;
  });

  ipcMain.handle("speech:resume", async () => {
    const result = resumeSpeechPlayback(mainWindow);
    if (result.ok) {
      publishSpeechStatus(mainWindow, { status: "resumed" });
      publishBridgeStatus(mainWindow);
    }
    return result;
  });

  ipcMain.handle("pending:play", async (_event, pendingId?: string) => {
    return playPendingRead(mainWindow, pendingId);
  });

  ipcMain.handle("pending:clear", async () => {
    clearPendingReads();
    publishBridgeStatus(mainWindow);
    return { ok: true };
  });

  ipcMain.handle("monitor:select-session", async (_event, sessionKey: string | null) => {
    const result = await selectMonitorSession(mainWindow, sessionKey);
    if (result.ok) {
      refreshLightingSleepTimer(loadSettings());
    }
    return result;
  });

  ipcMain.handle("monitor:replay-latest", async (_event, sessionKey: string) => {
    return replayLatestMonitorSession(mainWindow, sessionKey);
  });

  if (
    process.env.VOICE_STUDIO_TEST_ISOLATION === "1" &&
    process.env.VOICE_STUDIO_TEST_SPEECH_BACKEND === "1"
  ) {
    ipcMain.handle("smoke:seed-session-replies", async () => {
      await handleDetectedSessionReply(mainWindow, {
        dedupeKey: "ui-smoke-turn-a",
        filePath: "",
        sessionId: "ui-smoke-session-a",
        sessionKey: "ui-smoke-host:ui-smoke-session-a",
        sessionTitle: "UI Smoke Session A",
        hostId: "ui-smoke-host",
        turnId: "ui-smoke-turn-a",
        source: "remote_log",
        text: "UI smoke reply for session A",
        timestamp: new Date(Date.now() - 1000).toISOString()
      });
      const speechStartDeadline = Date.now() + 4000;
      while (smokeSpeechRequests.length === 0 && Date.now() < speechStartDeadline) {
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
      }
      smokeAssert(smokeSpeechRequests.length === 1, "The UI smoke session A reply did not reach the speech queue.");
      await handleDetectedSessionReply(mainWindow, {
        dedupeKey: "ui-smoke-turn-b",
        filePath: "",
        sessionId: "ui-smoke-session-b",
        sessionKey: "ui-smoke-host:ui-smoke-session-b",
        sessionTitle: "UI Smoke Session B",
        hostId: "ui-smoke-host",
        turnId: "ui-smoke-turn-b",
        source: "remote_log",
        text: "UI smoke reply for session B",
        timestamp: new Date().toISOString()
      });
      const pendingDeadline = Date.now() + 4000;
      while (buildBridgeStatus().pendingReads.length === 0 && Date.now() < pendingDeadline) {
        await new Promise((resolvePromise) => setTimeout(resolvePromise, 20));
      }
      smokeAssert(buildBridgeStatus().pendingReads.length === 1, "The UI smoke session switch did not create one pending reply.");
      return buildBridgeStatus();
    });
  }

  void applyRuntimeSettings(mainWindow, persistedSettings);

  if(lightingLifecycleSmokeEndpoint){
    mainWindow.webContents.once("did-finish-load",()=>void runWledSpeechLifecycleSmokeTest(mainWindow));
    return;
  }
  if (process.env.VOICE_STUDIO_TEST_ISOLATION === "1" && process.env.VOICE_STUDIO_LIGHTING_SETTINGS_SMOKE === "1") {
    mainWindow.webContents.once("did-finish-load", () => void runLightingSettingsSmokeTest(mainWindow));
    return;
  }
  if (process.env.VOICE_STUDIO_TEST_ISOLATION === "1" && process.env.VOICE_STUDIO_WINDOW_SIZE_SMOKE === "1") {
    mainWindow.webContents.once("did-finish-load", () => void runWindowSizeSmokeTest(mainWindow));
    return;
  }

  if (process.env.VOICE_STUDIO_NATIVE_MENU_SMOKE === "1") {
    mainWindow.webContents.once("did-finish-load", () => void runNativeMenuSmokeTest(mainWindow));
    return;
  }

  if (process.env.VOICE_STUDIO_TRAY_SMOKE_TEST === "1") {
    runTraySmokeTest(mainWindow);
    return;
  }

  if (process.env.VOICE_STUDIO_RELAY_SMOKE_TEST === "1") {
    void runRelaySmokeTest();
    return;
  }

  if (process.env.VOICE_STUDIO_SPEECH_SMOKE_TEST === "1") {
    mainWindow.webContents.once("did-finish-load", () => void runSpeechSmokeTest(mainWindow));
    return;
  }

  if (process.env.VOICE_STUDIO_SMOKE_TEST === "1") {
    mainWindow.webContents.once("did-finish-load", () => void runUiSmokeTest(mainWindow));
  }

  if (process.env.VOICE_STUDIO_AUTO_DEMO === "1") {
    scheduleDemo(mainWindow);
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
      return;
    }

    if (mainWindowRef) {
      showMainWindow(mainWindowRef);
    }
  });
});

app.on("second-instance", () => {
  const mainWindow = mainWindowRef || BrowserWindow.getAllWindows()[0];

  if (!mainWindow) {
    return;
  }

  showMainWindow(mainWindow);
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin" && isQuitting) {
    app.quit();
  }
});

app.on("before-quit", () => {
  lightingController.dispose();
  pixelPreview?.dispose();
  clearConversationStuckTimer();
  unregisterGlobalShortcuts();
  writeDiagnosticsLog("INFO", "App shutting down.");
  isQuitting = true;
  sessionMonitor?.stop();
  sessionMonitor = null;
  stopSpeechProcess();
  currentRead = null;
  activeSessionReads = [];
  relayServer?.close();
  relayServer = null;
  remoteRelayServer?.close();
  remoteRelayServer = null;
  tray?.destroy();
  tray = null;
  mainWindowRef = null;
});

process.on("uncaughtException", (error) => {
  writeDiagnosticsLog("ERROR", "Uncaught exception in main process.", {
    error: error.message,
    stack: error.stack
  });
});

process.on("unhandledRejection", (reason) => {
  writeDiagnosticsLog("ERROR", "Unhandled promise rejection in main process.", {
    reason: reason instanceof Error ? { message: reason.message, stack: reason.stack } : String(reason)
  });
});
