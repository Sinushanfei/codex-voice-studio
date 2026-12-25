import { localizedEffect, isSelectableEffect, SMART_EFFECT_LABEL } from "../shared/lightingLabels";
import { paletteGradient, type PalettePreviews } from "./lightingPalette";
type AdapterMode = "demo" | "openai-codex";
type Locale = "zh-CN" | "en-US";
type ThemePreference = "system" | "light" | "dark";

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

interface AdapterAvailability {
  mode: AdapterMode;
  label: string;
  available: boolean;
  details: string;
}

interface BridgeStatus {
  activeOfficialThreadId: string | null;
  experimentalAllWindowsMonitor: SessionMonitorStatus;
  preferredMonitorSessionId: string | null;
  preferredMonitorSessionTitle: string | null;
  pinnedMonitorSessionId: string | null;
  pinnedMonitorSessionTitle: string | null;
  isSpeechActive: boolean;
  isSpeechPaused?: boolean;
  lightingVisual?: LightingVisual;
  dotRelay?: { enabled: boolean; available: boolean; lastReceivedAt: string | null };
  monitoredSessions: MonitorSessionItem[];
  pendingReads: PendingReadItem[];
}

interface SessionMonitorStatus {
  enabled: boolean;
  available: boolean;
  remoteRelayAvailable?: boolean;
  remoteRelayPath?: string | null;
  rootPath: string | null;
  watchedSessionCount: number;
  lastSpokenSessionId: string | null;
  lastSpokenPreview: string | null;
  lastSpokenAt: string | null;
  lastError: string | null;
}

interface PendingReadItem {
  id: string;
  sessionId: string | null;
  sessionTitle: string | null;
  preview: string;
  timestamp: string | null;
}

interface MonitorSessionItem {
  sessionKey: string;
  sessionId: string | null;
  sessionTitle: string | null;
  latestPreview: string;
  latestTimestamp: string | null;
  hasPending: boolean;
  isPreferred: boolean;
  isPinned: boolean;
}

type ConversationEvent =
  | { type: "status"; requestId: string; message: string }
  | { type: "delta"; requestId: string; content: string }
  | { type: "complete"; requestId: string; content: string }
  | { type: "error"; requestId: string; message: string };

interface VoiceStudioApi {
  platform?: string;
  getStatus(): Promise<AdapterAvailability[]>;
  getBridgeStatus(): Promise<BridgeStatus>;
  getDiagnostics(): Promise<DiagnosticsSnapshot>;
  getLightingInfo(options?:{full?:boolean;force?:boolean}): Promise<LightingInfo>;
  refreshLightingPixels():Promise<{ok:boolean}>;
  loadSettings(): Promise<Record<string, unknown>>;
  saveSettings(settings: Record<string, unknown>, editedScene?: LightingSceneId): Promise<{ ok: boolean; lightingResult?:{ok:boolean;skipped?:boolean;error?:string} }>;
  getRemoteRelaySetup(): Promise<{ endpoint: string; command: string }>;
  sendPrompt(request: {
    mode: AdapterMode;
    prompt: string;
    locale: Locale;
  }): Promise<{ ok: boolean }>;
  resetConversation(mode?: AdapterMode): Promise<{ ok: boolean }>;
  speakText(
    text: string,
    locale: Locale,
    rate: number
  ): Promise<{ ok: boolean; backend: string; error?: string }>;
  stopSpeech(): Promise<{ ok: boolean }>;
  pauseSpeech(): Promise<{ ok: boolean; error?: string }>;
  resumeSpeech(): Promise<{ ok: boolean; error?: string }>;
  playPendingRead(pendingId?: string): Promise<{ ok: boolean; error?: string }>;
  clearPendingReads(): Promise<{ ok: boolean }>;
  selectMonitorSession(sessionKey: string | null): Promise<{ ok: boolean; error?: string }>;
  replayLatestMonitorSession(sessionKey: string): Promise<{ ok: boolean; error?: string }>;
  openDiagnosticsLogs(): Promise<{ ok: boolean; path?: string; error?: string }>;
  rotateSmartLighting():Promise<{ok:boolean;skipped?:boolean;error?:string}>;
  previewLightingScene(sceneId: LightingSceneId): Promise<{ ok: boolean; error?: string }>;
  onUiVisibility(callback:(payload:{visible:boolean})=>void):()=>void;
  onReading(callback:(payload:{id:string;text:string;active:boolean;sessionKey?:string})=>void):()=>void;
  onTaskCompleted(callback: (payload: { id: string }) => void): () => void;
  onConversationEvent(callback: (event: ConversationEvent) => void): () => void;
  onConversationStuck(callback: (payload: { timeoutMs: number }) => void): () => void;
  onSpeechStatus(callback: (payload: { status: "paused" | "resumed" | "stopped" }) => void): () => void;
  onBridgeStatus(callback: (payload: BridgeStatus) => void): () => void;
  onMonitorEvent(
    callback: (payload: {
      type: "spoke" | "error";
      sessionId: string | null;
      preview: string;
      backend?: string;
      error?: string;
    }) => void
  ): () => void;
}

interface DiagnosticsSnapshot {
  version: string;
  startedAt: string;
  logDirectory: string;
  logPath: string;
  recentEntries: string[];
}

type EffectParams={speed?:number;intensity?:number;custom1?:number;custom2?:number;custom3?:number;check1?:boolean;check2?:boolean;check3?:boolean};
type EffectSlider={key:"speed"|"intensity"|"custom1"|"custom2"|"custom3";label:string;min:number;max:number;defaultValue?:number};
type EffectToggle={key:"check1"|"check2"|"check3";label:string;defaultValue?:boolean};
type EffectDetail={id:number;name:string;colors:number;palette:boolean;sliders?:EffectSlider[];toggles?:EffectToggle[];colorSlots?:{index:number;label:string}[];defaultPalette?:number};
type LightingSceneId = "idle" | "thinking" | "speaking" | "complete" | "error";

interface LightingSceneSettings extends EffectParams {
  effectControlsByEffect?:Record<string,EffectParams>;
  paletteCustomized?:boolean;
  enabled?:boolean;
  color: string;
  colorGroups?:string[][];
  colorGroupIndex?:number;
  palette?:string;
  effect: string;
  brightness: number;
  speed: number;
  intensity: number;
}

interface LightingSettings {
  enabled: boolean;
  smartEnabled: boolean;
  smartHolidays: boolean;
  smartBrightnessMin?:number;smartBrightnessMax?:number;
  endpoint: string;
  speechCompleteHoldMs: number;
  errorAlarmAfterMs: number;
  sleepEnabled: boolean;
  sleepAfterMs: number;
  scenes: Record<LightingSceneId, LightingSceneSettings>;
}

interface LightingVisual {color:string;colors?:string[];palette?:string;brightness:number;effect:string;on:boolean;connection:string;scene:string;smart:boolean;label:string|null;holiday:string|null;}

interface LightingInfo {
  available: boolean;
  enabled: boolean;
  endpoint: string;
  deviceName: string | null;
  effects: string[];
  palettes?:string[];
  palettePreviews?:PalettePreviews;
  effectDetails?:EffectDetail[];
  currentState: LightingSceneId;
  visual?: LightingVisual;
  error?: string;
}

interface LightingSceneControls {
  color: HTMLInputElement;
  effect: HTMLSelectElement;
  brightness: HTMLInputElement;
  brightnessValue: HTMLElement;
  speed: HTMLInputElement;
  speedValue: HTMLElement;
  intensity: HTMLInputElement;
  intensityValue: HTMLElement;
}

type VoiceStudioWindow = Window & typeof globalThis & {
  voiceStudio: VoiceStudioApi;
};

const legacyTranslations = {
  "zh-CN": {
    htmlLang: "zh-CN",
    brandSubtitle: "后台语音伴侣",
    runtimeTitle: "运行时",
    sessionTitle: "后台设置",
    languageLabel: "界面语言",
    themeLabel: "主题",
    themeSystem: "跟随系统",
    themeLight: "浅色",
    themeDark: "深色",
    shortcutsEnabledLabel: "启用全局快捷键（自定义显示、暂停/继续、停止、隐藏）",
    shortcutSettingsTitle: "快捷键设置",
    shortcutSettingsDescription: "填写 Electron 快捷键格式，例如 CommandOrControl+Alt+V。",
    shortcutShowLabel: "显示 / 隐藏窗口",
    shortcutPauseLabel: "暂停 / 继续",
    shortcutStopLabel: "停止朗读",
    shortcutHideLabel: "隐藏窗口",
    remoteRelayTitle: "Windows 远程会话朗读",
    remoteRelayDescription: "复制一次性命令，在 Windows Codex 电脑的 PowerShell 中运行，然后重启 Codex。",
    remoteRelayEndpoint: "Mac 接收地址",
    remoteRelayCopy: "复制 Windows 配置命令",
    remoteRelayCopied: "命令已复制。请在 Windows Codex 电脑的 PowerShell 中粘贴运行。",
    remoteRelayCopyFailed: "复制失败，请检查剪贴板权限。",
    adapterLabel: "适配器",
    autoSpeakLabel: "自动朗读最终答复",
    launchToTrayLabel: "启动后直接驻留托盘",
    monitorAllWindowsLabel: "实验性：监听所有 Codex 聊天窗口并自动朗读最终答复",
    monitorNote: "该功能通过本地 Codex 会话文件在后台工作，不是对 Codex 官方 UI 的原生注入。",
    speechRateLabel: "语速",
    playbackTitle: "朗读控制",
    playbackDescription: "随时暂停、继续或停止。",
    speakTest: "测试朗读",
    pauseSpeech: "暂停",
    resumeSpeech: "继续",
    stopSpeech: "停止",
    bridgeTitle: "后台桥状态",
    monitorTitle: "监控状态",
    bridgeEmpty: "当前没有保存中的官方 Codex 线程。",
    bridgeThreadPrefix: "当前官方线程 ID：",
    monitorDisabled: "实验性全局监听已关闭。",
    monitorUnavailable: "未发现本地 Codex 会话目录，暂时无法监听其他 Codex 窗口。",
    monitorWatchingPrefix: "正在监听本机 Codex 会话目录：",
    monitorSessionsPrefix: "最近跟踪会话数：",
    monitorLastSpokenPrefix: "最近自动朗读：",
    monitorLastSpokenNone: "尚未捕获到新的最终答复。",
    monitorLastErrorPrefix: "最近错误：",
    monitorCapturedSpokePrefix: "已自动朗读来自其他 Codex 窗口的最新答复，后端：",
    monitorCapturedErrorPrefix: "已捕获到 Codex 答复，但朗读失败：",
    monitorCurrentSessionPrefix: "当前自动朗读线程：",
    monitorCurrentSessionNone: "当前还没有自动朗读线程。",
    activeSessionLabel: "当前自动朗读线程",
    activeSessionEmpty: "暂无",
    activeSessionNote: "系统会优先朗读最新一个线程，其余线程进入待阅读。",
    pendingSummaryLabel: "待阅读队列",
    pendingSummaryEmpty: "暂无待阅读",
    pendingSummarySuffix: "条待阅读",
    pendingSummaryNote: "你可以按线程标题切换和手动播放。",
    speechSummaryLabel: "后台播报",
    speechSummaryIdleValue: "空闲",
    speechSummaryActiveValue: "播放中",
    speechSummaryNote: "会使用当前的语速设置在后台播报最终答复。",
    promptTitle: "发送提示词",
    pendingTitle: "待阅读",
    pendingCountSuffix: "条",
    pendingNote: "只会自动朗读最新线程，其余线程的新答复会进入这里等待你手动播放。",
    pendingEmpty: "当前没有待阅读内容。",
    playNextPending: "朗读下一条",
    clearPending: "清空待阅读",
    playPendingNow: "立即朗读",
    pendingSessionPrefix: "线程",
    pendingUntitled: "未命名会话",
    pendingGroupIdPrefix: "会话 ID：",
    heroTitle: "Codex Voice Studio",
    promptLabel: "提示词",
    promptPlaceholder: "例如：请整理下一阶段里程碑，或者帮我检查测试清单。",
    send: "发送提示词",
    clear: "清空记录",
    clearedThread: "已清空记录，并重置官方 Codex 线程。",
    transcriptTitle: "会话记录",
    idle: "空闲",
    streaming: "生成中",
    completed: "已完成",
    error: "出错",
    missingPrompt: "请先输入提示词。",
    speakTestText: "Codex Voice Studio 已切换为中文界面，语音播报测试正常。",
    runtimeDemoDetails: "始终可用于本地冒烟测试和界面开发。",
    runtimeCodexAvailablePrefix: "已检测到可运行的 Codex 运行时。",
    runtimeCodexUnavailablePrefix: "Codex 运行时暂时不能直接从当前 shell 使用。",
    userLabel: "你",
    assistantLabel: "助手",
    systemLabel: "系统",
    modeDemo: "本地演示",
    modeCodex: "OpenAI Codex",
    speechStatusIdle: "语音状态：空闲",
    speechStatusStarting: "语音状态：正在发起朗读...",
    speechStatusStarted: "语音状态：已开始朗读，后端：",
    speechStatusStopped: "语音状态：已停止朗读",
    speechStatusPaused: "语音状态：已暂停朗读",
    speechStatusResumed: "语音状态：继续朗读",
    speechStatusFailed: "语音状态：朗读启动失败",
    readAloud: "朗读",
    replay: "重播",
    stopReading: "停止朗读",
    noAssistantText: "当前这条回答还没有可朗读的文本。"
  },
  "en-US": {
    htmlLang: "en-US",
    brandSubtitle: "Background voice companion",
    runtimeTitle: "Runtime",
    sessionTitle: "Background Settings",
    languageLabel: "Interface Language",
    themeLabel: "Theme",
    themeSystem: "Follow System",
    themeLight: "Light",
    themeDark: "Dark",
    shortcutsEnabledLabel: "Enable customizable show, pause/resume, stop, and hide shortcuts",
    shortcutSettingsTitle: "Shortcut Settings",
    shortcutSettingsDescription: "Use Electron accelerator syntax, for example CommandOrControl+Alt+V.",
    shortcutShowLabel: "Show / hide window",
    shortcutPauseLabel: "Pause / resume",
    shortcutStopLabel: "Stop speech",
    shortcutHideLabel: "Hide window",
    remoteRelayTitle: "Windows remote session playback",
    remoteRelayDescription: "Copy the one-time command, run it in PowerShell on the Windows Codex PC, then restart Codex.",
    remoteRelayEndpoint: "Mac receive address",
    remoteRelayCopy: "Copy Windows setup command",
    remoteRelayCopied: "Command copied. Run it in PowerShell on the Windows Codex PC.",
    remoteRelayCopyFailed: "Copy failed. Check clipboard permissions.",
    adapterLabel: "Adapter",
    autoSpeakLabel: "Auto speak final answer",
    launchToTrayLabel: "Launch straight to tray",
    monitorAllWindowsLabel: "Experimental: monitor all Codex chat windows and auto-read final answers",
    monitorNote:
      "This runs in the background from local Codex session files rather than injecting into the official Codex UI.",
    speechRateLabel: "Speech Rate",
    playbackTitle: "Playback Control",
    playbackDescription: "Pause, resume or stop at any time.",
    speakTest: "Speak Test",
    pauseSpeech: "Pause",
    resumeSpeech: "Resume",
    stopSpeech: "Stop",
    bridgeTitle: "Bridge Status",
    monitorTitle: "Monitor Status",
    bridgeEmpty: "There is no saved official Codex thread yet.",
    bridgeThreadPrefix: "Current official thread ID:",
    monitorDisabled: "The experimental all-window monitor is turned off.",
    monitorUnavailable:
      "The local Codex session directory was not found, so other Codex windows cannot be monitored yet.",
    monitorWatchingPrefix: "Monitoring local Codex sessions at:",
    monitorSessionsPrefix: "Recently tracked sessions:",
    monitorLastSpokenPrefix: "Most recent auto-read:",
    monitorLastSpokenNone: "No new final answers have been captured yet.",
    monitorLastErrorPrefix: "Latest error:",
    monitorCapturedSpokePrefix: "Auto-read the latest answer from another Codex window via",
    monitorCapturedErrorPrefix: "A Codex answer was captured, but speech playback failed:",
    monitorCurrentSessionPrefix: "Current auto-read session:",
    monitorCurrentSessionNone: "There is no active auto-read session yet.",
    activeSessionLabel: "Current Auto-Read Thread",
    activeSessionEmpty: "None yet",
    activeSessionNote: "The newest thread is spoken first while other threads move into the queue.",
    pendingSummaryLabel: "Pending Queue",
    pendingSummaryEmpty: "Nothing queued",
    pendingSummarySuffix: "items waiting",
    pendingSummaryNote: "Switch by thread title and play items manually when needed.",
    speechSummaryLabel: "Background Speech",
    speechSummaryIdleValue: "Idle",
    speechSummaryActiveValue: "Playing",
    speechSummaryNote: "Final answers are spoken in the background using the current speech rate.",
    promptTitle: "Send Prompt",
    pendingTitle: "Pending Reads",
    pendingCountSuffix: "items",
    pendingNote:
      "Only the newest thread is auto-read. New answers from other threads wait here for manual playback.",
    pendingEmpty: "There is nothing waiting to be read.",
    playNextPending: "Play Next",
    clearPending: "Clear Pending",
    playPendingNow: "Play Now",
    pendingSessionPrefix: "Session",
    pendingUntitled: "Untitled Session",
    pendingGroupIdPrefix: "Session ID:",
    heroTitle: "Codex Voice Studio",
    promptLabel: "Prompt",
    promptPlaceholder: "For example: plan the next milestone or review the smoke-test checklist.",
    send: "Send Prompt",
    clear: "Clear Transcript",
    clearedThread: "Transcript cleared and the official Codex thread was reset.",
    transcriptTitle: "Transcript",
    idle: "Idle",
    streaming: "Streaming",
    completed: "Completed",
    error: "Error",
    missingPrompt: "Enter a prompt before sending.",
    speakTestText: "Codex Voice Studio is now using English, and local speech playback is working.",
    runtimeDemoDetails: "Always available for local smoke tests and UI development.",
    runtimeCodexAvailablePrefix: "A runnable Codex runtime was detected.",
    runtimeCodexUnavailablePrefix: "The Codex runtime is not directly usable from the current shell.",
    userLabel: "You",
    assistantLabel: "Assistant",
    systemLabel: "System",
    modeDemo: "Local Demo",
    modeCodex: "OpenAI Codex",
    speechStatusIdle: "Speech: idle",
    speechStatusStarting: "Speech: starting playback...",
    speechStatusStarted: "Speech: playback started via",
    speechStatusStopped: "Speech: stopped",
    speechStatusPaused: "Speech: paused",
    speechStatusResumed: "Speech: resumed",
    speechStatusFailed: "Speech: failed to start",
    readAloud: "Read Aloud",
    replay: "Replay",
    stopReading: "Stop Reading",
    noAssistantText: "There is no assistant text available to read aloud yet."
  }
} as const satisfies Record<Locale, Record<string, string>>;

const translations = {
  "zh-CN": {
    htmlLang: "zh-CN",
    brandSubtitle: "后台语音伴侣",
    runtimeTitle: "运行环境",
    sessionTitle: "后台设置",
    languageLabel: "界面语言",
    themeLabel: "主题",
    themeSystem: "跟随系统",
    themeLight: "浅色",
    themeDark: "深色",
    shortcutsEnabledLabel: "启用全局快捷键（自定义显示、暂停/继续、停止、隐藏）",
    shortcutSettingsTitle: "快捷键设置",
    shortcutSettingsDescription: "填写 Electron 快捷键格式，例如 CommandOrControl+Alt+V。",
    shortcutShowLabel: "显示 / 隐藏窗口",
    shortcutPauseLabel: "暂停 / 继续",
    shortcutStopLabel: "停止朗读",
    shortcutHideLabel: "隐藏窗口",
    remoteRelayTitle: "Windows 远程会话朗读",
    remoteRelayDescription: "复制一次性命令，在 Windows Codex 电脑的 PowerShell 中运行，然后重启 Codex。",
    remoteRelayEndpoint: "Mac 接收地址",
    remoteRelayCopy: "复制 Windows 配置命令",
    remoteRelayCopied: "命令已复制。请在 Windows Codex 电脑的 PowerShell 中粘贴运行。",
    remoteRelayCopyFailed: "复制失败，请检查剪贴板权限。",
    adapterLabel: "适配器",
    autoSpeakLabel: "自动朗读最终答复",
    launchToTrayLabel: "启动后直接驻留托盘",
    monitorAllWindowsLabel: "监听 Codex 会话",
    monitorNote: "通过本地 Codex 会话文件工作，不会原生嵌入官方 Codex UI。",
    speechRateLabel: "语速",
    playbackTitle: "朗读控制",
    playbackDescription: "随时暂停、继续或停止。",
    speakTest: "测试朗读",
    pauseSpeech: "暂停",
    resumeSpeech: "继续",
    stopSpeech: "停止",
    bridgeTitle: "桥接状态",
    monitorTitle: "监听状态",
    bridgeEmpty: "当前还没有保存中的 Codex 线程。",
    bridgeThreadPrefix: "当前线程 ID：",
    monitorDisabled: "后台监听已关闭。",
    monitorUnavailable: "尚未发现本地 Codex 会话目录，暂时无法监听其他窗口。",
    remoteRelayPrefix: "远程日志入口：",
    monitorWatchingPrefix: "监听目录：",
    monitorSessionsPrefix: "最近跟踪会话：",
    monitorLastSpokenPrefix: "最近朗读：",
    monitorLastSpokenNone: "还没有捕获到新的最终答复。",
    monitorLastErrorPrefix: "最近错误：",
    monitorCapturedSpokePrefix: "已自动朗读最新答复，后端：",
    monitorCapturedErrorPrefix: "已捕获到答复，但朗读失败：",
    monitorCurrentSessionPrefix: "当前自动朗读线程：",
    monitorCurrentSessionNone: "当前没有自动朗读线程。",
    activeSessionLabel: "当前自动朗读线程",
    activeSessionEmpty: "暂无",
    activeSessionNote: "系统会优先朗读最新线程，其他线程进入待阅读。",
    pendingSummaryLabel: "待阅读队列",
    pendingSummaryEmpty: "暂无待阅读",
    pendingSummarySuffix: "条待阅读",
    pendingSummaryNote: "按需播放队列。",
    speechSummaryLabel: "后台播报",
    speechSummaryIdleValue: "空闲",
    speechSummaryActiveValue: "播放中",
    speechSummaryNote: "会按当前语速在后台播报最新答复。",
    promptTitle: "发送提示词",
    pendingTitle: "待阅读",
    pendingCountSuffix: "条",
    pendingNote: "只会自动朗读最新线程，其余线程的新答复会进入这里等待。",
    pendingEmpty: "当前没有待阅读内容。",
    playNextPending: "播放下一条",
    clearPending: "清空待阅读",
    playPendingNow: "立即播放",
    pendingSessionPrefix: "线程",
    pendingUntitled: "未命名会话",
    pendingGroupIdPrefix: "会话 ID：",
    heroTitle: "Codex Voice Studio",
    promptLabel: "提示词",
    promptPlaceholder: "例如：请整理下一阶段里程碑，或帮我检查测试清单。",
    send: "发送提示词",
    clear: "清空记录",
    clearedThread: "已清空记录，并重置 Codex 线程。",
    transcriptTitle: "会话记录",
    idle: "空闲",
    streaming: "生成中",
    completed: "已完成",
    error: "错误",
    missingPrompt: "请先输入提示词。",
    speakTestText: "Codex Voice Studio 已切换为中文界面，语音朗读测试正常。",
    runtimeDemoDetails: "用于本地冒烟测试和界面联调。",
    runtimeCodexAvailablePrefix: "已检测到可用的 Codex 运行时。",
    runtimeCodexUnavailablePrefix: "当前 shell 下暂时不能直接使用 Codex 运行时。",
    userLabel: "你",
    assistantLabel: "助手",
    systemLabel: "系统",
    modeDemo: "本地演示",
    modeCodex: "OpenAI Codex",
    speechStatusIdle: "语音状态：空闲",
    speechStatusStarting: "语音状态：正在启动朗读...",
    speechStatusStarted: "语音状态：已开始朗读，后端：",
    speechStatusStopped: "语音状态：已停止",
    speechStatusPaused: "语音状态：已暂停朗读",
    speechStatusResumed: "语音状态：继续朗读",
    speechStatusFailed: "语音状态：启动失败",
    readAloud: "朗读",
    replay: "重播",
    stopReading: "停止朗读",
    noAssistantText: "当前这条答复还没有可朗读的文本。",
    diagnosticsOpen: "打开日志",
    diagnosticsSummaryEmpty: "暂无诊断日志",
    diagnosticsSummaryPrefix: "最近日志",
    logsOpened: "已打开日志目录。",
    logsOpenFailedPrefix: "打开日志目录失败："
  },
  "en-US": {
    htmlLang: "en-US",
    brandSubtitle: "Background voice companion",
    runtimeTitle: "Runtime",
    sessionTitle: "Background Settings",
    languageLabel: "Interface Language",
    themeLabel: "Theme",
    themeSystem: "Follow System",
    themeLight: "Light",
    themeDark: "Dark",
    shortcutsEnabledLabel: "Enable customizable show, pause/resume, stop, and hide shortcuts",
    shortcutSettingsTitle: "Shortcut Settings",
    shortcutSettingsDescription: "Use Electron accelerator syntax, for example CommandOrControl+Alt+V.",
    shortcutShowLabel: "Show / hide window",
    shortcutPauseLabel: "Pause / resume",
    shortcutStopLabel: "Stop speech",
    shortcutHideLabel: "Hide window",
    remoteRelayTitle: "Windows remote session playback",
    remoteRelayDescription: "Copy the one-time command, run it in PowerShell on the Windows Codex PC, then restart Codex.",
    remoteRelayEndpoint: "Mac receive address",
    remoteRelayCopy: "Copy Windows setup command",
    remoteRelayCopied: "Command copied. Run it in PowerShell on the Windows Codex PC.",
    remoteRelayCopyFailed: "Copy failed. Check clipboard permissions.",
    adapterLabel: "Adapter",
    autoSpeakLabel: "Auto speak final answer",
    launchToTrayLabel: "Launch straight to tray",
    monitorAllWindowsLabel: "Monitor Codex sessions",
    monitorNote: "This uses local Codex session files and does not natively embed into the official Codex UI.",
    speechRateLabel: "Speech Rate",
    playbackTitle: "Playback Control",
    playbackDescription: "Pause, resume or stop at any time.",
    speakTest: "Speak Test",
    pauseSpeech: "Pause",
    resumeSpeech: "Resume",
    stopSpeech: "Stop",
    bridgeTitle: "Bridge Status",
    monitorTitle: "Monitor Status",
    bridgeEmpty: "There is no saved Codex thread yet.",
    bridgeThreadPrefix: "Current thread ID:",
    monitorDisabled: "Background monitoring is off.",
    monitorUnavailable: "The local Codex session directory was not found yet.",
    remoteRelayPrefix: "Remote log relay:",
    monitorWatchingPrefix: "Watching:",
    monitorSessionsPrefix: "Tracked sessions:",
    monitorLastSpokenPrefix: "Most recent read:",
    monitorLastSpokenNone: "No final answers have been captured yet.",
    monitorLastErrorPrefix: "Latest error:",
    monitorCapturedSpokePrefix: "Auto-read completed via",
    monitorCapturedErrorPrefix: "Answer captured, but playback failed:",
    monitorCurrentSessionPrefix: "Current auto-read thread:",
    monitorCurrentSessionNone: "There is no active auto-read thread.",
    activeSessionLabel: "Current Auto-Read Thread",
    activeSessionEmpty: "None",
    activeSessionNote: "The newest thread is read first and other threads wait in the queue.",
    pendingSummaryLabel: "Pending Queue",
    pendingSummaryEmpty: "Nothing queued",
    pendingSummarySuffix: "items waiting",
    pendingSummaryNote: "Play queued replies on demand.",
    speechSummaryLabel: "Background Speech",
    speechSummaryIdleValue: "Idle",
    speechSummaryActiveValue: "Playing",
    speechSummaryNote: "Final answers are spoken in the background using the current speech rate.",
    promptTitle: "Send Prompt",
    pendingTitle: "Pending Reads",
    pendingCountSuffix: "items",
    pendingNote: "Only the newest thread is auto-read. Other new answers wait here.",
    pendingEmpty: "There is nothing waiting to be read.",
    playNextPending: "Play Next",
    clearPending: "Clear Pending",
    playPendingNow: "Play Now",
    pendingSessionPrefix: "Session",
    pendingUntitled: "Untitled Session",
    pendingGroupIdPrefix: "Session ID:",
    heroTitle: "Codex Voice Studio",
    promptLabel: "Prompt",
    promptPlaceholder: "For example: plan the next milestone or review the smoke-test checklist.",
    send: "Send Prompt",
    clear: "Clear Transcript",
    clearedThread: "Transcript cleared and the Codex thread was reset.",
    transcriptTitle: "Transcript",
    idle: "Idle",
    streaming: "Streaming",
    completed: "Completed",
    error: "Error",
    missingPrompt: "Enter a prompt before sending.",
    speakTestText: "Codex Voice Studio is using English, and speech playback is working.",
    runtimeDemoDetails: "Available for local smoke tests and UI work.",
    runtimeCodexAvailablePrefix: "A Codex runtime is available.",
    runtimeCodexUnavailablePrefix: "The Codex runtime is not directly usable from the current shell.",
    userLabel: "You",
    assistantLabel: "Assistant",
    systemLabel: "System",
    modeDemo: "Local Demo",
    modeCodex: "OpenAI Codex",
    speechStatusIdle: "Speech: idle",
    speechStatusStarting: "Speech: starting playback...",
    speechStatusStarted: "Speech: playback started via",
    speechStatusStopped: "Speech: stopped",
    speechStatusPaused: "Speech: paused",
    speechStatusResumed: "Speech: resumed",
    speechStatusFailed: "Speech: failed to start",
    readAloud: "Read Aloud",
    replay: "Replay",
    stopReading: "Stop Reading",
    noAssistantText: "There is no assistant text available to read aloud yet.",
    diagnosticsOpen: "Open Logs",
    diagnosticsSummaryEmpty: "No diagnostics yet",
    diagnosticsSummaryPrefix: "Recent logs",
    logsOpened: "Opened the logs folder.",
    logsOpenFailedPrefix: "Failed to open logs:"
  }
} as const satisfies Record<Locale, Record<string, string>>;

type MessageRole = "user" | "assistant" | "system";
type StreamState = "idle" | "streaming" | "completed" | "error";

interface MessageRecord {
  role: MessageRole;
  wrapper: HTMLElement;
  contentNode: HTMLDivElement;
  actionsNode?: HTMLDivElement;
}

interface PendingReadGroup {
  key: string;
  title: string;
  caption: string | null;
  items: PendingReadItem[];
}

const LIGHTING_SCENE_IDS = ["idle", "thinking", "speaking", "complete", "error"] as const satisfies readonly LightingSceneId[];

const sessionMonitorUiStrings = {
  "zh-CN": {
    title: "\u4f1a\u8bdd\u6717\u8bfb",
    note:
      "\u9009\u62e9\u6307\u5b9a\u4f1a\u8bdd\u540e\uff0c\u53ef\u4ee5\u9501\u5b9a\u540e\u7eed\u81ea\u52a8\u6717\u8bfb\uff0c\u4e5f\u53ef\u4ee5\u968f\u65f6\u91cd\u8bfb\u8be5\u4f1a\u8bdd\u7684\u6700\u65b0\u56de\u590d\u3002\u4ec5\u4f7f\u7528\u6700\u8fd1 14 \u5929\u7684\u4f1a\u8bdd\u8bb0\u5f55\uff0c\u4e0d\u4f1a\u5220\u9664 Codex \u539f\u59cb\u65e5\u5fd7\u3002",
    autoFollow: "\u6062\u590d\u81ea\u52a8\u8ddf\u968f",
    empty: "\u6682\u65f6\u8fd8\u6ca1\u6709\u68c0\u6d4b\u5230\u53ef\u4f9b\u6717\u8bfb\u7684\u4f1a\u8bdd\u56de\u590d\u3002",
    select: "\u8bbe\u4e3a\u5f53\u524d\u4f1a\u8bdd",
    replayLatest: "\u91cd\u8bfb\u6700\u65b0",
    pinnedBadge: "\u5df2\u9501\u5b9a",
    pendingBadge: "\u5f85\u6717\u8bfb",
    latestPrefix: "\u6700\u65b0",
    sessionIdPrefix: "\u4f1a\u8bdd ID\uff1a",
    activePinnedNote:
      "\u5f53\u524d\u5df2\u9501\u5b9a\u6307\u5b9a\u4f1a\u8bdd\uff0c\u5176\u4ed6\u4f1a\u8bdd\u7684\u65b0\u56de\u590d\u4f1a\u8fdb\u5165\u5f85\u6717\u8bfb\u961f\u5217\u3002",
    activeAutoNote:
      "\u7cfb\u7edf\u4f1a\u81ea\u52a8\u8ddf\u968f\u6700\u65b0\u4f1a\u8bdd\uff0c\u5176\u4ed6\u4f1a\u8bdd\u7684\u65b0\u56de\u590d\u4f1a\u8fdb\u5165\u5f85\u6717\u8bfb\u961f\u5217\u3002"
  },
  "en-US": {
    title: "Session Playback",
    note:
      "Lock a specific session for future auto-read playback, or replay the latest answer from that session at any time. Only the last 14 days are included; original Codex logs are not deleted.",
    autoFollow: "Resume Auto Follow",
    empty: "No readable session replies have been detected yet.",
    select: "Set Current",
    replayLatest: "Replay Latest",
    pinnedBadge: "Pinned",
    pendingBadge: "Queued",
    latestPrefix: "Latest",
    sessionIdPrefix: "Session ID:",
    activePinnedNote:
      "A specific session is pinned right now, and new answers from other sessions move into the queue.",
    activeAutoNote:
      "The app auto-follows the newest session while other sessions wait in the queue."
  }
} as const satisfies Record<Locale, Record<string, string>>;

const lightingUiStrings = {
  "zh-CN": {
    pageGeneral: "\u5e38\u89c4",
    pageLighting: "\u706f\u5149",
    title: "\u706f\u5149\u63a7\u5236",
    description: "\u4e3a 96 \u9897\u706f\u73e0\u9884\u8bbe\u5f85\u673a\u3001\u601d\u8003\u3001\u6717\u8bfb\u3001\u5b8c\u6210\u548c\u62a5\u9519 5 \u79cd AI \u573a\u666f\u3002",
    enabledLabel: "\u542f\u7528\u706f\u5149\u8054\u52a8",
    endpointLabel: "WLED \u5730\u5740",
    completeHoldLabel: "\u5b8c\u6210\u6001\u505c\u7559\uff08\u79d2\uff09",
    errorAlarmAfterLabel: "\u5361\u4f4f\u8d85\u65f6\u62a5\u8b66\uff08\u79d2\uff09",
    sleepEnabledLabel: "\u542f\u7528\u95f2\u7f6e\u81ea\u52a8\u4f11\u7720",
    sleepAfterLabel: "\u95f2\u7f6e\u591a\u4e45\u540e\u4f11\u7720\uff08\u5206\u949f\uff09",
    refresh: "\u5237\u65b0\u8bbe\u5907",
    demoButton: "\u6f14\u793a\u5f53\u524d\u8bbe\u7f6e",
    idleTitle: "\u5f85\u673a\u72b6\u6001",
    thinkingTitle: "\u601d\u8003\u6267\u884c\u4e2d",
    speakingTitle: "\u6717\u8bfb\u4e2d",
    completeTitle: "\u5b8c\u6210\u540e",
    errorTitle: "\u62a5\u9519 / \u8bf7\u91cd\u8bd5",
    colorLabel: "\u989c\u8272",
    effectLabel: "\u6548\u679c",
    brightnessLabel: "\u4eae\u5ea6",
    speedLabel: "\u901f\u5ea6",
    intensityLabel: "\u5f3a\u5ea6",
    statusUnavailable: "\u8bbe\u5907\u672a\u8fde\u63a5",
    statusChecking: "\u6b63\u5728\u68c0\u6d4b\u8bbe\u5907...",
    statusDisabled: "\u706f\u5149\u8054\u52a8\u5df2\u5173\u95ed",
    statusConnectedPrefix: "\u5df2\u8fde\u63a5",
    statusEffectsSuffix: "\u79cd\u6548\u679c",
    previewFailedPrefix: "\u706f\u5149\u9884\u89c8\u5931\u8d25\uff1a"
  },
  "en-US": {
    pageGeneral: "General",
    pageLighting: "Lighting",
    title: "Lighting Control",
    description: "Drive five WLED scenes for idle, thinking, speaking, complete, and error states.",
    enabledLabel: "Enable lighting automation",
    endpointLabel: "WLED endpoint",
    completeHoldLabel: "Complete scene hold (seconds)",
    errorAlarmAfterLabel: "Stuck timeout alarm (seconds)",
    sleepEnabledLabel: "Enable idle sleep",
    sleepAfterLabel: "Sleep after idle (minutes)",
    refresh: "Refresh device",
    demoButton: "Preview scene",
    idleTitle: "Standby",
    thinkingTitle: "Thinking",
    speakingTitle: "Speaking",
    completeTitle: "Completed",
    errorTitle: "Error / Retry",
    colorLabel: "Color",
    effectLabel: "Effect",
    brightnessLabel: "Brightness",
    speedLabel: "Speed",
    intensityLabel: "Intensity",
    statusUnavailable: "Device unavailable",
    statusChecking: "Checking device...",
    statusDisabled: "Lighting automation is off",
    statusConnectedPrefix: "Connected",
    statusEffectsSuffix: "effects",
    previewFailedPrefix: "Lighting preview failed:"
  }
} as const satisfies Record<Locale, Record<string, string>>;

const elements = {
  settingsTabGeneral: document.querySelector<HTMLButtonElement>("#settings-tab-general"),
  settingsTabLighting: document.querySelector<HTMLButtonElement>("#settings-tab-lighting"),
  settingsPageGeneral: document.querySelector<HTMLElement>("#settings-page-general"),
  settingsPageLighting: document.querySelector<HTMLElement>("#settings-page-lighting"),
  locale: document.querySelector<HTMLSelectElement>("#locale"),
  theme: document.querySelector<HTMLSelectElement>("#theme"),
  mode: document.querySelector<HTMLSelectElement>("#mode"),
  autoSpeak: document.querySelector<HTMLInputElement>("#auto-speak"),
  dotAutoSpeak: document.querySelector<HTMLInputElement>("#dot-auto-speak"),
  launchToTray: document.querySelector<HTMLInputElement>("#launch-to-tray"),
  monitorAllWindows: document.querySelector<HTMLInputElement>("#monitor-all-windows"),
  shortcutsEnabled: document.querySelector<HTMLInputElement>("#shortcuts-enabled"),
  speechRate: document.querySelector<HTMLInputElement>("#speech-rate"),
  prompt: document.querySelector<HTMLTextAreaElement>("#prompt"),
  send: document.querySelector<HTMLButtonElement>("#send"),
  clear: document.querySelector<HTMLButtonElement>("#clear"),
  sessionMonitorTitle: document.querySelector<HTMLHeadingElement>("#session-monitor-title"),
  sessionMonitorNote: document.querySelector<HTMLParagraphElement>("#session-monitor-note"),
  sessionMonitorUnpin: document.querySelector<HTMLButtonElement>("#session-monitor-unpin"),
  sessionMonitorList: document.querySelector<HTMLDivElement>("#session-monitor-list"),
  pendingTitle: document.querySelector<HTMLHeadingElement>("#pending-title"),
  pendingCount: document.querySelector<HTMLSpanElement>("#pending-count"),
  playNextPending: document.querySelector<HTMLButtonElement>("#play-next-pending"),
  clearPending: document.querySelector<HTMLButtonElement>("#clear-pending"),
  pendingList: document.querySelector<HTMLDivElement>("#pending-list"),
  transcript: document.querySelector<HTMLDivElement>("#transcript"),
  runtimeStatus: document.querySelector<HTMLDivElement>("#runtime-status"),
  streamStatus: document.querySelector<HTMLSpanElement>("#stream-status"),
  versionBadge: document.querySelector<HTMLSpanElement>("#version-badge"),
  diagnosticsSummary: document.querySelector<HTMLSpanElement>("#diagnostics-summary"),
  openLogs: document.querySelector<HTMLButtonElement>("#open-logs"),
  speakTest: document.querySelector<HTMLButtonElement>("#speak-test"),
  pauseSpeech: document.querySelector<HTMLButtonElement>("#pause-speech"),
  resumeSpeech: document.querySelector<HTMLButtonElement>("#resume-speech"),
  stopSpeech: document.querySelector<HTMLButtonElement>("#stop-speech"),
  brandSubtitle: document.querySelector<HTMLParagraphElement>("#brand-subtitle"),
  runtimeTitle: document.querySelector<HTMLHeadingElement>("#runtime-title"),
  sessionTitle: document.querySelector<HTMLHeadingElement>("#session-title"),
  playbackTitle: document.querySelector<HTMLHeadingElement>("#playback-title"),
  playbackDescription: document.querySelector<HTMLParagraphElement>("#playback-description"),
  languageLabel: document.querySelector<HTMLSpanElement>("#language-label"),
  themeLabel: document.querySelector<HTMLSpanElement>("#theme-label"),
  shortcutsEnabledLabel: document.querySelector<HTMLSpanElement>("#shortcuts-enabled-label"),
  shortcutSettingsTitle: document.querySelector<HTMLHeadingElement>("#shortcut-settings-title"),
  shortcutSettingsDescription: document.querySelector<HTMLParagraphElement>("#shortcut-settings-description"),
  shortcutShowLabel: document.querySelector<HTMLSpanElement>("#shortcut-show-label"),
  shortcutPauseLabel: document.querySelector<HTMLSpanElement>("#shortcut-pause-label"),
  shortcutStopLabel: document.querySelector<HTMLSpanElement>("#shortcut-stop-label"),
  shortcutHideLabel: document.querySelector<HTMLSpanElement>("#shortcut-hide-label"),
  shortcutShow: document.querySelector<HTMLInputElement>("#shortcut-show"),
  shortcutPause: document.querySelector<HTMLInputElement>("#shortcut-pause"),
  shortcutStop: document.querySelector<HTMLInputElement>("#shortcut-stop"),
  shortcutHide: document.querySelector<HTMLInputElement>("#shortcut-hide"),
  remoteRelayTitle: document.querySelector<HTMLHeadingElement>("#remote-relay-title"),
  remoteRelayDescription: document.querySelector<HTMLParagraphElement>("#remote-relay-description"),
  remoteRelayEndpointLabel: document.querySelector<HTMLSpanElement>("#remote-relay-endpoint-label"),
  remoteRelayEndpoint: document.querySelector<HTMLInputElement>("#remote-relay-endpoint"),
  remoteRelayCopy: document.querySelector<HTMLButtonElement>("#remote-relay-copy"),
  remoteRelayStatus: document.querySelector<HTMLParagraphElement>("#remote-relay-status"),
  adapterLabel: document.querySelector<HTMLSpanElement>("#adapter-label"),
  autoSpeakLabel: document.querySelector<HTMLSpanElement>("#auto-speak-label"),
  launchToTrayLabel: document.querySelector<HTMLSpanElement>("#launch-to-tray-label"),
  monitorAllWindowsLabel: document.querySelector<HTMLSpanElement>("#monitor-all-windows-label"),
  heroTitle: document.querySelector<HTMLHeadingElement>("#hero-title"),
  transcriptTitle: document.querySelector<HTMLHeadingElement>("#transcript-title"),
  speechStatus: document.querySelector<HTMLParagraphElement>("#speech-status"),
  bridgeTitle: document.querySelector<HTMLHeadingElement>("#bridge-title"),
  monitorTitle: document.querySelector<HTMLHeadingElement>("#monitor-title"),
  bridgeBody: document.querySelector<HTMLParagraphElement>("#bridge-body"),
  monitorBridgeBody: document.querySelector<HTMLParagraphElement>("#monitor-bridge-body"),
  speechRateLabel: document.querySelector<HTMLSpanElement>("#speech-rate-label"),
  speechRateValue: document.querySelector<HTMLSpanElement>("#speech-rate-value"),
  monitorHelp: document.querySelector<HTMLButtonElement>("#monitor-help"),
  pendingHelp: document.querySelector<HTMLButtonElement>("#pending-help"),
  activeSessionLabel: document.querySelector<HTMLSpanElement>("#active-session-label"),
  activeSessionValue: document.querySelector<HTMLElement>("#active-session-value"),
  activeSessionNote: document.querySelector<HTMLParagraphElement>("#active-session-note"),
  pendingSummaryLabel: document.querySelector<HTMLSpanElement>("#pending-summary-label"),
  pendingSummaryValue: document.querySelector<HTMLElement>("#pending-summary-value"),
  pendingSummaryNote: document.querySelector<HTMLParagraphElement>("#pending-summary-note"),
  speechSummaryLabel: document.querySelector<HTMLSpanElement>("#speech-summary-label"),
  speechSummaryValue: document.querySelector<HTMLElement>("#speech-summary-value"),
  speechSummaryNote: document.querySelector<HTMLParagraphElement>("#speech-summary-note"),
  lightingTitle: document.querySelector<HTMLHeadingElement>("#lighting-title"),
  lightingDescription: document.querySelector<HTMLParagraphElement>("#lighting-description"),
  lightingEnabled: document.querySelector<HTMLInputElement>("#lighting-enabled"),
  lightingSmart: document.querySelector<HTMLInputElement>("#lighting-smart"),
  lightingHolidays: document.querySelector<HTMLInputElement>("#lighting-holidays"),
  lightingEnabledLabel: document.querySelector<HTMLSpanElement>("#lighting-enabled-label"),
  lightingEndpoint: document.querySelector<HTMLInputElement>("#lighting-endpoint"),
  lightingEndpointLabel: document.querySelector<HTMLSpanElement>("#lighting-endpoint-label"),
  lightingCompleteHold: document.querySelector<HTMLInputElement>("#lighting-complete-hold"),
  lightingCompleteHoldLabel: document.querySelector<HTMLSpanElement>("#lighting-complete-hold-label"),
  lightingErrorAlarmAfter: document.querySelector<HTMLInputElement>("#lighting-error-alarm-after"),
  lightingErrorAlarmAfterLabel: document.querySelector<HTMLSpanElement>("#lighting-error-alarm-after-label"),
  lightingSleepEnabled: document.querySelector<HTMLInputElement>("#lighting-sleep-enabled"),
  lightingSleepEnabledLabel: document.querySelector<HTMLSpanElement>("#lighting-sleep-enabled-label"),
  lightingSleepAfter: document.querySelector<HTMLInputElement>("#lighting-sleep-after"),
  lightingSleepAfterLabel: document.querySelector<HTMLSpanElement>("#lighting-sleep-after-label"),
  lightingRefresh: document.querySelector<HTMLButtonElement>("#lighting-refresh"),
  lightingDeviceStatus: document.querySelector<HTMLSpanElement>("#lighting-device-status"),
  lightingSceneIdleDemo: document.querySelector<HTMLButtonElement>("#lighting-scene-idle-demo"),
  lightingSceneThinkingDemo: document.querySelector<HTMLButtonElement>("#lighting-scene-thinking-demo"),
  lightingSceneSpeakingDemo: document.querySelector<HTMLButtonElement>("#lighting-scene-speaking-demo"),
  lightingSceneCompleteDemo: document.querySelector<HTMLButtonElement>("#lighting-scene-complete-demo"),
  lightingSceneErrorDemo: document.querySelector<HTMLButtonElement>("#lighting-scene-error-demo")
};

const requestMap = new Map<string, MessageRecord>();

function assertElement<T>(element: T | null, name: string): T {
  if (!element) {
    throw new Error(`Missing required element: ${name}`);
  }

  return element;
}

const ui = {
  settingsTabGeneral: assertElement(elements.settingsTabGeneral, "settings-tab-general"),
  settingsTabLighting: assertElement(elements.settingsTabLighting, "settings-tab-lighting"),
  settingsPageGeneral: assertElement(elements.settingsPageGeneral, "settings-page-general"),
  settingsPageLighting: assertElement(elements.settingsPageLighting, "settings-page-lighting"),
  locale: assertElement(elements.locale, "locale"),
  theme: assertElement(elements.theme, "theme"),
  mode: assertElement(elements.mode, "mode"),
  autoSpeak: assertElement(elements.autoSpeak, "auto-speak"),
  dotAutoSpeak: assertElement(elements.dotAutoSpeak, "dot-auto-speak"),
  launchToTray: assertElement(elements.launchToTray, "launch-to-tray"),
  monitorAllWindows: assertElement(elements.monitorAllWindows, "monitor-all-windows"),
  shortcutsEnabled: assertElement(elements.shortcutsEnabled, "shortcuts-enabled"),
  speechRate: assertElement(elements.speechRate, "speech-rate"),
  prompt: assertElement(elements.prompt, "prompt"),
  send: assertElement(elements.send, "send"),
  clear: assertElement(elements.clear, "clear"),
  sessionMonitorTitle: assertElement(elements.sessionMonitorTitle, "session-monitor-title"),
  sessionMonitorNote: assertElement(elements.sessionMonitorNote, "session-monitor-note"),
  sessionMonitorUnpin: assertElement(elements.sessionMonitorUnpin, "session-monitor-unpin"),
  sessionMonitorList: assertElement(elements.sessionMonitorList, "session-monitor-list"),
  pendingTitle: assertElement(elements.pendingTitle, "pending-title"),
  pendingCount: assertElement(elements.pendingCount, "pending-count"),
  playNextPending: assertElement(elements.playNextPending, "play-next-pending"),
  clearPending: assertElement(elements.clearPending, "clear-pending"),
  pendingList: assertElement(elements.pendingList, "pending-list"),
  transcript: assertElement(elements.transcript, "transcript"),
  runtimeStatus: assertElement(elements.runtimeStatus, "runtime-status"),
  streamStatus: assertElement(elements.streamStatus, "stream-status"),
  versionBadge: assertElement(elements.versionBadge, "version-badge"),
  diagnosticsSummary: assertElement(elements.diagnosticsSummary, "diagnostics-summary"),
  openLogs: assertElement(elements.openLogs, "open-logs"),
  speakTest: assertElement(elements.speakTest, "speak-test"),
  pauseSpeech: assertElement(elements.pauseSpeech, "pause-speech"),
  resumeSpeech: assertElement(elements.resumeSpeech, "resume-speech"),
  stopSpeech: assertElement(elements.stopSpeech, "stop-speech"),
  brandSubtitle: assertElement(elements.brandSubtitle, "brand-subtitle"),
  runtimeTitle: assertElement(elements.runtimeTitle, "runtime-title"),
  sessionTitle: assertElement(elements.sessionTitle, "session-title"),
  playbackTitle: assertElement(elements.playbackTitle, "playback-title"),
  playbackDescription: assertElement(elements.playbackDescription, "playback-description"),
  languageLabel: assertElement(elements.languageLabel, "language-label"),
  themeLabel: assertElement(elements.themeLabel, "theme-label"),
  shortcutsEnabledLabel: assertElement(elements.shortcutsEnabledLabel, "shortcuts-enabled-label"),
  shortcutSettingsTitle: assertElement(elements.shortcutSettingsTitle, "shortcut-settings-title"),
  shortcutSettingsDescription: assertElement(elements.shortcutSettingsDescription, "shortcut-settings-description"),
  shortcutShowLabel: assertElement(elements.shortcutShowLabel, "shortcut-show-label"),
  shortcutPauseLabel: assertElement(elements.shortcutPauseLabel, "shortcut-pause-label"),
  shortcutStopLabel: assertElement(elements.shortcutStopLabel, "shortcut-stop-label"),
  shortcutHideLabel: assertElement(elements.shortcutHideLabel, "shortcut-hide-label"),
  shortcutShow: assertElement(elements.shortcutShow, "shortcut-show"),
  shortcutPause: assertElement(elements.shortcutPause, "shortcut-pause"),
  shortcutStop: assertElement(elements.shortcutStop, "shortcut-stop"),
  shortcutHide: assertElement(elements.shortcutHide, "shortcut-hide"),
  remoteRelayTitle: assertElement(elements.remoteRelayTitle, "remote-relay-title"),
  remoteRelayDescription: assertElement(elements.remoteRelayDescription, "remote-relay-description"),
  remoteRelayEndpointLabel: assertElement(elements.remoteRelayEndpointLabel, "remote-relay-endpoint-label"),
  remoteRelayEndpoint: assertElement(elements.remoteRelayEndpoint, "remote-relay-endpoint"),
  remoteRelayCopy: assertElement(elements.remoteRelayCopy, "remote-relay-copy"),
  remoteRelayStatus: assertElement(elements.remoteRelayStatus, "remote-relay-status"),
  adapterLabel: assertElement(elements.adapterLabel, "adapter-label"),
  autoSpeakLabel: assertElement(elements.autoSpeakLabel, "auto-speak-label"),
  launchToTrayLabel: assertElement(elements.launchToTrayLabel, "launch-to-tray-label"),
  monitorAllWindowsLabel: assertElement(elements.monitorAllWindowsLabel, "monitor-all-windows-label"),
  heroTitle: assertElement(elements.heroTitle, "hero-title"),
  transcriptTitle: assertElement(elements.transcriptTitle, "transcript-title"),
  speechStatus: assertElement(elements.speechStatus, "speech-status"),
  bridgeTitle: assertElement(elements.bridgeTitle, "bridge-title"),
  monitorTitle: assertElement(elements.monitorTitle, "monitor-title"),
  bridgeBody: assertElement(elements.bridgeBody, "bridge-body"),
  monitorBridgeBody: assertElement(elements.monitorBridgeBody, "monitor-bridge-body"),
  speechRateLabel: assertElement(elements.speechRateLabel, "speech-rate-label"),
  speechRateValue: assertElement(elements.speechRateValue, "speech-rate-value"),
  monitorHelp: assertElement(elements.monitorHelp, "monitor-help"),
  pendingHelp: assertElement(elements.pendingHelp, "pending-help"),
  activeSessionLabel: assertElement(elements.activeSessionLabel, "active-session-label"),
  activeSessionValue: assertElement(elements.activeSessionValue, "active-session-value"),
  activeSessionNote: assertElement(elements.activeSessionNote, "active-session-note"),
  pendingSummaryLabel: assertElement(elements.pendingSummaryLabel, "pending-summary-label"),
  pendingSummaryValue: assertElement(elements.pendingSummaryValue, "pending-summary-value"),
  pendingSummaryNote: assertElement(elements.pendingSummaryNote, "pending-summary-note"),
  speechSummaryLabel: assertElement(elements.speechSummaryLabel, "speech-summary-label"),
  speechSummaryValue: assertElement(elements.speechSummaryValue, "speech-summary-value"),
  speechSummaryNote: assertElement(elements.speechSummaryNote, "speech-summary-note"),
  lightingTitle: assertElement(elements.lightingTitle, "lighting-title"),
  lightingDescription: assertElement(elements.lightingDescription, "lighting-description"),
  lightingEnabled: assertElement(elements.lightingEnabled, "lighting-enabled"),
  lightingSmart: assertElement(elements.lightingSmart, "lighting-smart"),
  lightingHolidays: assertElement(elements.lightingHolidays, "lighting-holidays"),
  lightingEnabledLabel: assertElement(elements.lightingEnabledLabel, "lighting-enabled-label"),
  lightingEndpoint: assertElement(elements.lightingEndpoint, "lighting-endpoint"),
  lightingEndpointLabel: assertElement(elements.lightingEndpointLabel, "lighting-endpoint-label"),
  lightingCompleteHold: assertElement(elements.lightingCompleteHold, "lighting-complete-hold"),
  lightingCompleteHoldLabel: assertElement(elements.lightingCompleteHoldLabel, "lighting-complete-hold-label"),
  lightingErrorAlarmAfter: assertElement(elements.lightingErrorAlarmAfter, "lighting-error-alarm-after"),
  lightingErrorAlarmAfterLabel: assertElement(
    elements.lightingErrorAlarmAfterLabel,
    "lighting-error-alarm-after-label"
  ),
  lightingSleepEnabled: assertElement(elements.lightingSleepEnabled, "lighting-sleep-enabled"),
  lightingSleepEnabledLabel: assertElement(elements.lightingSleepEnabledLabel, "lighting-sleep-enabled-label"),
  lightingSleepAfter: assertElement(elements.lightingSleepAfter, "lighting-sleep-after"),
  lightingSleepAfterLabel: assertElement(elements.lightingSleepAfterLabel, "lighting-sleep-after-label"),
  lightingRefresh: assertElement(elements.lightingRefresh, "lighting-refresh"),
  lightingDeviceStatus: assertElement(elements.lightingDeviceStatus, "lighting-device-status"),
  lightingSceneIdleDemo: assertElement(elements.lightingSceneIdleDemo, "lighting-scene-idle-demo"),
  lightingSceneThinkingDemo: assertElement(elements.lightingSceneThinkingDemo, "lighting-scene-thinking-demo"),
  lightingSceneSpeakingDemo: assertElement(elements.lightingSceneSpeakingDemo, "lighting-scene-speaking-demo"),
  lightingSceneCompleteDemo: assertElement(
    elements.lightingSceneCompleteDemo,
    "lighting-scene-complete-demo"
  ),
  lightingSceneErrorDemo: assertElement(elements.lightingSceneErrorDemo, "lighting-scene-error-demo")
};

const voiceStudioApi = (window as VoiceStudioWindow).voiceStudio;
document.body.dataset.platform = voiceStudioApi.platform || "other";

let cachedBridgeStatus: BridgeStatus | null = null;
let cachedDiagnostics: DiagnosticsSnapshot | null = null;
let cachedLightingInfo: LightingInfo | null = null;
let currentStreamState: StreamState = "idle";
let currentSettingsPage: "general" | "lighting" = "general";
let queuedBridgeStatus: BridgeStatus | null = null;
let bridgeStatusRenderScheduled = false;
let bridgeStatusRefreshPromise: Promise<void> | null = null;
let bridgeStatusRefreshScheduled = false;
let transcriptScrollScheduled = false;
let messageUpdateScheduled = false;
const queuedMessageUpdates = new Map<MessageRecord, string>();
let settingsPersistTimer: number | null = null;
let pendingEditedScene: LightingSceneId | undefined;
let settingsHydrated=false;
let smartRotateBusy=false;
let settingsSaveSequence=0;
let lastMonitoredSessionsSignature = "";
let lastPendingReadsSignature = "";
const TRANSCRIPT_AUTO_SCROLL_THRESHOLD = 72;

function setSettingsPage(page: "general" | "lighting"): void {
  currentSettingsPage = page;
  document.body.dataset.settingsPage = page;

  const showingGeneral = page === "general";
  ui.settingsTabGeneral.classList.toggle("active", showingGeneral);
  ui.settingsTabLighting.classList.toggle("active", !showingGeneral);
  ui.settingsTabGeneral.setAttribute("aria-selected", String(showingGeneral));
  ui.settingsTabLighting.setAttribute("aria-selected", String(!showingGeneral));

  ui.settingsPageGeneral.hidden = !showingGeneral;
  ui.settingsPageLighting.hidden = showingGeneral;
  ui.settingsPageGeneral.classList.toggle("active", showingGeneral);
  ui.settingsPageLighting.classList.toggle("active", !showingGeneral);
}

function sceneControls(sceneId: LightingSceneId): LightingSceneControls {
  return {
    color: assertElement(
      document.querySelector<HTMLInputElement>(`#lighting-scene-${sceneId}-color`),
      `lighting-scene-${sceneId}-color`
    ),
    effect: assertElement(
      document.querySelector<HTMLSelectElement>(`#lighting-scene-${sceneId}-effect`),
      `lighting-scene-${sceneId}-effect`
    ),
    brightness: assertElement(
      document.querySelector<HTMLInputElement>(`#lighting-scene-${sceneId}-brightness`),
      `lighting-scene-${sceneId}-brightness`
    ),
    brightnessValue: assertElement(
      document.querySelector<HTMLElement>(`#lighting-scene-${sceneId}-brightness-value`),
      `lighting-scene-${sceneId}-brightness-value`
    ),
    speed: assertElement(
      document.querySelector<HTMLInputElement>(`#lighting-scene-${sceneId}-speed`),
      `lighting-scene-${sceneId}-speed`
    ),
    speedValue: assertElement(
      document.querySelector<HTMLElement>(`#lighting-scene-${sceneId}-speed-value`),
      `lighting-scene-${sceneId}-speed-value`
    ),
    intensity: assertElement(
      document.querySelector<HTMLInputElement>(`#lighting-scene-${sceneId}-intensity`),
      `lighting-scene-${sceneId}-intensity`
    ),
    intensityValue: assertElement(
      document.querySelector<HTMLElement>(`#lighting-scene-${sceneId}-intensity-value`),
      `lighting-scene-${sceneId}-intensity-value`
    )
  };
}

const lightingControls = {
  idle: sceneControls("idle"),
  thinking: sceneControls("thinking"),
  speaking: sceneControls("speaking"),
  complete: sceneControls("complete"),
  error: sceneControls("error")
} as const satisfies Record<LightingSceneId, LightingSceneControls>;

function currentLocale(): Locale {
  return ui.locale.value === "en-US" ? "en-US" : "zh-CN";
}

function currentTheme(): ThemePreference {
  const value = ui.theme.value;
  return value === "light" || value === "dark" ? value : "system";
}

function currentShortcutSettings(): ShortcutSettings {
  return {
    show: ui.shortcutShow.value.trim() || DEFAULT_SHORTCUTS.show,
    pause: ui.shortcutPause.value.trim() || DEFAULT_SHORTCUTS.pause,
    stop: ui.shortcutStop.value.trim() || DEFAULT_SHORTCUTS.stop,
    hide: ui.shortcutShow.value.trim() || DEFAULT_SHORTCUTS.show
  };
}

function applySavedShortcutSettings(saved: Record<string, unknown>): void {
  const raw = typeof saved.shortcuts === "object" && saved.shortcuts !== null
    ? saved.shortcuts as Record<string, unknown>
    : {};

  ui.shortcutShow.value = typeof raw.show === "string" && raw.show.trim() ? raw.show : DEFAULT_SHORTCUTS.show;
  ui.shortcutPause.value = typeof raw.pause === "string" && raw.pause.trim() ? raw.pause : DEFAULT_SHORTCUTS.pause;
  ui.shortcutStop.value = typeof raw.stop === "string" && raw.stop.trim() ? raw.stop : DEFAULT_SHORTCUTS.stop;
  ui.shortcutHide.value = ui.shortcutShow.value;
}

function applyTheme(theme: ThemePreference): void {
  document.documentElement.dataset.theme = theme;
}

function currentSpeechRate(): number {
  return Number.parseFloat(ui.speechRate.value) || 1.25;
}

function defaultLightingSettings(): LightingSettings {
  return {
    enabled: false,
    smartEnabled: true,
    smartHolidays: true,
    smartBrightnessMin:20,smartBrightnessMax:96,
    endpoint: "http://wled.local",
    speechCompleteHoldMs: 4200,
    errorAlarmAfterMs: 120000,
    sleepEnabled: true,
    sleepAfterMs: 60 * 60 * 1000,
    scenes: {
      idle: {
        color: "#163b45",
        effect: "Solid",
        brightness: 36,
        speed: 64,
        intensity: 92
      },
      thinking: {
        color: "#68a8ff",
        effect: "Phased",
        brightness: 168,
        speed: 58,
        intensity: 134
      },
      speaking: {
        color: "#d9b894",
        effect: "Flow",
        brightness: 188,
        speed: 96,
        intensity: 146
      },
      complete: {
        color: "#d5b277",
        effect: "Sweep",
        brightness: 214,
        speed: 82,
        intensity: 164
      },
      error: {
        color: "#ff2d2d",
        effect: "Blink",
        brightness: 255,
        speed: 180,
        intensity: 255
      }
    }
  };
}

function lightingStrings() {
  return lightingUiStrings[currentLocale()];
}

function sessionMonitorStrings() {
  return sessionMonitorUiStrings[currentLocale()];
}

const LIGHTING_FALLBACK_EFFECTS = ["Solid", "Phased", "Flow", "Sweep", "Breathe", "Fade", "Scan", "Colorloop"];


function isLightingRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readLightingNumber(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readHoldDurationMs(value: string, fallbackMs: number): number {
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) {
    return fallbackMs;
  }

  return Math.max(1000, Math.round(parsed * 1000));
}

function readSleepDurationMs(value: string, fallbackMs: number): number {
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) {
    return fallbackMs;
  }

  return Math.max(60 * 1000, Math.round(parsed * 60 * 1000));
}

function formatHoldDurationMs(value: number): string {
  const seconds = Math.max(1, value / 1000);
  return Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1);
}

function formatSleepDurationMs(value: number): string {
  const minutes = Math.max(1, value / (60 * 1000));
  return Number.isInteger(minutes) ? String(minutes) : minutes.toFixed(1);
}

type GroupConfig={groups:string[][];index:number;palette:string;paletteCustomized:boolean;enabled?:boolean;effect:string;params:Map<string,EffectParams>};
const effectKeys=["speed","intensity","custom1","custom2","custom3","check1","check2","check3"] as const;
function safeEffectParams(raw:unknown):EffectParams{
  const out:EffectParams={};if(!isLightingRecord(raw))return out;
  for(const key of effectKeys){const val=raw[key];if(key.startsWith("check")){if(typeof val==="boolean")(out as Record<string,unknown>)[key]=val;}else if(typeof val==="number"&&Number.isFinite(val))(out as Record<string,unknown>)[key]=Math.round(Math.max(0,Math.min(key==="custom3"?31:255,val)));}
  return out;
}
const groupConfigs=new Map<LightingSceneId,GroupConfig>();
const cleanHex=(v:unknown):v is string=>typeof v==="string"&&/^#[0-9a-f]{6}$/i.test(v);
function normalizeGroupConfig(raw:LightingSceneSettings):GroupConfig {
  const groups=(Array.isArray(raw.colorGroups)?raw.colorGroups:[]).slice(0,12).filter(Array.isArray).map(g=>g.filter(cleanHex).slice(0,3)).filter(g=>g.length>0);
  if(!groups.length)groups.push([cleanHex(raw.color)?raw.color:"#8e9fe3"]);
  const requested=Number(raw.colorGroupIndex);
  const params=new Map<string,EffectParams>();
  if(isLightingRecord(raw.effectControlsByEffect))for(const [effect,value] of Object.entries(raw.effectControlsByEffect).slice(0,220))params.set(effect,safeEffectParams(value));
  params.set(raw.effect,{...params.get(raw.effect),...safeEffectParams(raw)});
  return {groups,index:Number.isFinite(requested)?Math.max(0,Math.min(groups.length-1,Math.floor(requested))):0,palette:typeof raw.palette==="string"&&raw.palette?raw.palette:"Default",paletteCustomized:raw.paletteCustomized??Boolean(raw.palette&&raw.palette!=="Default"),enabled:raw.enabled,effect:raw.effect,params};
}
function configFor(scene:LightingSceneId):GroupConfig {
  let config=groupConfigs.get(scene);
  if(!config){config=normalizeGroupConfig({...defaultLightingSettings().scenes[scene],color:lightingControls[scene].color.value});groupConfigs.set(scene,config);}
  return config;
}
function groupElement<T extends HTMLElement>(scene:LightingSceneId,id:string):T {
  return document.getElementById("lighting-scene-"+scene+"-"+id) as T;
}
const paletteLabels:Record<string,string>={
  "Default":"默认","* Random Cycle":"随机循环","* Color 1":"单色","* Colors 1&2":"双色","* Color Gradient":"自定义渐变","* Colors Only":"仅配置颜色",
  "Party":"派对","Cloud":"云朵","Lava":"熔岩","Ocean":"海洋","Forest":"森林","Rainbow":"彩虹","Rainbow Bands":"彩虹色带","Sunset":"日落",
  "Rivendell":"幽谷","Breeze":"微风","Red & Blue":"红蓝","Yellowout":"金黄","Analogous":"邻近色","Splash":"水彩","Pastel":"粉彩","Sunset 2":"晚霞","Beach":"海滩","Vintage":"复古","Departure":"启程","Landscape":"风景","Beech":"山毛榉","Sherbet":"果冰","Hult":"柔色森林","Hult 64":"柔色森林 64",
  "Drywet":"干湿","Jul":"节日","Grintage":"复古绿","Rewhi":"红白","Tertiary":"三次色","Fire":"火焰","Icefire":"冰火","Cyane":"青蓝","Light Pink":"浅粉","Autumn":"秋色",
  "Magenta":"品红","Magred":"品红红","Yelmag":"黄品红","Yelblu":"黄蓝","Orange & Teal":"橙青","Tiamat":"混彩","April Night":"四月夜","Orangery":"橙园","C9":"彩色灯串","Sakura":"樱花","Aurora":"极光","Atlantica":"深海","C9 2":"彩色灯串 2","C9 New":"新彩色灯串","Temperature":"色温","Aurora 2":"极光 2","Retro Clown":"复古彩色","Candy":"糖果","Toxy Reaf":"艳彩珊瑚","Fairy Reaf":"梦幻珊瑚","Semi Blue":"半蓝","Pink Candy":"粉色糖果","Red Reaf":"红色珊瑚","Aqua Flash":"水色闪光","Yelblu Hot":"暖黄蓝","Lite Light":"轻柔光","Red Flash":"红色闪烁","Blink Red":"红色闪光","Red Shift":"红移","Red Tide":"红潮","Candy2":"糖果 2","Traffic Light":"交通灯"
};
const fallbackPalettes=["Default","* Random Cycle","* Color 1","* Colors 1&2","* Color Gradient","* Colors Only","Ocean","Forest","Rainbow","Sunset","Pastel","Aurora"];
function paletteLabel(v:string):string{return currentLocale()==="zh-CN"?(paletteLabels[v]||("设备调色板 · "+v)):v;}
const parameterLabels:Record<string,string>={"speed":"速度","intensity":"强度","shift":"位移","size":"尺寸","rotation":"旋转","animate shift":"动态位移","animate rotation":"动态旋转","anamorphic":"形变","custom 1":"自定义 1","custom 2":"自定义 2","custom 3":"自定义 3","scale":"缩放","fade":"淡化","density":"密度","blur":"模糊","width":"宽度","frequency":"频率","rate":"速率","brightness":"亮度","smoothness":"平滑度","spacing":"间距","color speed":"颜色速度","reverse":"反向","mirror":"镜像","wave speed":"波速","trail":"拖尾","length":"长度","saturation":"饱和度","random":"随机","overlay":"叠加","background":"背景","direction":"方向","amount":"数量","spread":"扩散","ripple":"涟漪","decay":"衰减","cycle":"循环","phase":"相位","speed 2":"速度 2","intensity 2":"强度 2"};
Object.assign(parameterLabels,{"# blobs":"色团数量","# of ghosts":"幽影数量","# of powerdots":"能量点数量","# of balls":"球体数量","# of bands":"色带数量","# of dots":"光点数量","# of drips":"滴落数量","# of flashers":"闪光数量","# of lines":"线条数量","# of pixels":"像素数量","# of shadows":"阴影数量","% of fill":"填充比例","2d blur":"二维模糊","ar":"音频响应","adjust color":"颜色微调","agecolor":"随时间变色","alt":"交替","amplification":"放大","amplitude 1":"振幅 1","amplitude 2":"振幅 2","amplitude 3":"振幅 3","angle":"角度","area size":"区域大小","arms":"分支数","axis(2d)":"二维轴向","bg size":"背景大小","bi-delay":"双向延迟","bin":"频段","blend speed":"融合速度","blink distance":"闪烁间距","blink duration":"闪烁时长","blobs":"色团","boost":"增益","bounce":"弹跳","brighten":"增亮","brightness variation":"亮度变化","chance":"概率","clouds":"云层","collide":"碰撞","color":"颜色","color change":"颜色变换","color cycle":"色彩循环","color bars":"色条","color shift":"色彩偏移","color variation":"颜色变化","colorflip":"颜色翻转","colorful":"多彩","colors":"颜色数量","compact":"紧凑","complete":"完成","cool":"冷色","cooling":"冷却","cozy":"温馨","custom font":"自定义字体","custom color":"自定义颜色","cylinder":"圆柱","cylinder/square":"圆柱／方形","damping":"阻尼","dance":"舞动","delay":"延迟","dissolve speed":"消散速度","distance":"距离","diverge":"发散","dot distance":"光点间距","dot size":"光点大小","dots":"光点","dual":"双重","duty cycle":"占空比","effect speed":"效果速度","explosion":"爆发","explosion size":"爆发大小","eye off time":"熄灭时间","eye on time":"点亮时间","fade rate":"渐隐速率","fade speed":"渐隐速度","fade time":"渐隐时长","fast":"快速","fast reset":"快速重置","fg size":"前景大小","fill":"填充","filter":"滤波","firing side":"发射方向","flame height":"火焰高度","flip":"翻转","flip palette":"翻转调色板","floor":"地面","flow":"流动","font size":"字体大小","force":"力度","fragments":"碎片","friction":"摩擦力","fullstack(last frame)":"填满时停留","fuse":"融合","gap size":"间隔","gradient":"渐变","granular":"颗粒感","gravity":"重力","gravity(+/-)":"重力方向","ground":"地面","hardness":"硬度","high bin":"高频段","hue":"色相","hue speed":"色相速度","id":"编号","inner x freq.":"内层 X 频率","inner y freq.":"内层 Y 频率","interval":"间隔","large":"大尺寸","launches":"发射次数","left/right":"左右","legs":"支腿","life":"持续时间","lighten":"增亮","low bin":"低频段","mass":"质量","max # of ripples":"最大涟漪数量","max iterations per pixel":"像素迭代上限","max. length":"最大长度","mod":"调制","mode":"模式","move":"移动","move speed":"移动速度","mutation":"变异","nozzle":"喷嘴","offset x":"X 偏移","offset y":"Y 偏移","one color":"单色","outer x freq.":"外层 X 频率","outer y freq.":"外层 Y 频率","palette":"调色板","particle speed":"粒子速度","particles":"粒子","playful":"活泼","position":"位置","position color":"位置颜色","pre-amp":"前置增益","puddle size":"水洼大小","pulsate":"脉动","push":"推动","pushsplash":"推动飞溅","rain":"雨滴","random flip":"随机翻转","range of colors":"颜色范围","rate of fall":"下落速率","repeat speed":"重复速度","ripple decay":"涟漪衰减","rolling":"滚动","rotate":"旋转","rotation speed":"旋转速度","scroll speed":"滚动速度","select bin":"选择频段","sensitivity":"灵敏度","sharpness":"锐度","shift speed":"位移速度","slide":"滑动","sloshing":"晃动","smear":"拖影","smooth":"平滑","solid":"实色","sound effect":"音效","spark rate":"火花速率","sparklers":"火花","spawn speed":"生成速度","spawning rate":"生成速率","speed(+/-)":"速度方向","spiral":"螺旋","splash":"飞溅","sporadic":"间歇","starfield":"星空","start":"开始","starting color":"起始颜色","starting color and # of pixels":"起始颜色及像素数","stiffness":"刚度","swallow":"吞没","sweep":"扫掠","tilt":"倾斜","time (min)":"时间（分钟）","time [min]":"时间（分钟）","trace":"轨迹","trails":"拖尾","turbulence":"湍流","twin":"双重","twinkle rate":"闪烁速率","us style":"美式效果","up/down":"上下","variance":"方差","variation":"变化","volume (min)":"音量下限","walls":"墙面","washing machine":"旋转混合","wave #":"波形数量","wave width":"波宽","wind":"风速","wobble":"摇摆","wrap":"环绕","x center":"X 中心","x frequency":"X 频率","x scale":"X 缩放","xl":"超大","y offset":"Y 偏移","y center":"Y 中心","y frequency":"Y 频率","y scale":"Y 缩放","zebra":"斑纹","zone size":"分区大小","zones":"分区数","zoom":"缩放","fasttan":"快速正切"});
function effectParamLabel(s:string):string{return currentLocale()==="zh-CN"?(parameterLabels[s.toLowerCase()]||s):s;}
function colorsGradient(scene:LightingSceneId,palette:string):string {
  return paletteGradient(cachedLightingInfo?.palettePreviews?.[palette],configFor(scene).groups[configFor(scene).index],palette);
}
function openPalette(scene:LightingSceneId,open:boolean){
  const pop=groupElement<HTMLElement>(scene,"palette-popover"),button=groupElement<HTMLButtonElement>(scene,"palette-trigger");
  if(open)for(const other of LIGHTING_SCENE_IDS)if(other!==scene)openPalette(other,false);
  pop.hidden=!open;button.setAttribute("aria-expanded",String(open));
  if(open){const search=groupElement<HTMLInputElement>(scene,"palette-search");search.value="";renderPaletteOptions(scene);search.focus();}
}
function renderPaletteOptions(scene:LightingSceneId){
  const list=groupElement<HTMLElement>(scene,"palette-list"),config=configFor(scene),select=groupElement<HTMLSelectElement>(scene,"palette"),zh=currentLocale()==="zh-CN";
  const query=groupElement<HTMLInputElement>(scene,"palette-search").value.trim().toLowerCase();
  const options=[...select.options].map(o=>o.value).filter(v=>!query||v.toLowerCase().includes(query)||paletteLabel(v).toLowerCase().includes(query));
  list.replaceChildren();
  for(const value of options){
    const row=document.createElement("button");row.type="button";row.className="palette-option";row.setAttribute("role","option");row.setAttribute("aria-selected",String(config.palette===value));
    row.dataset.palette=value;row.title=value==="* Random Cycle"?(zh?"随机色组示意；实际由设备生成":"Preview only; generated by device"):value;
    const name=document.createElement("span");name.textContent=paletteLabel(value);
    const gradient=document.createElement("span");gradient.className="palette-option-strip";gradient.style.background=colorsGradient(scene,value);
    row.append(name,gradient);
    row.addEventListener("click",()=>{select.value=value;select.dispatchEvent(new Event("change",{bubbles:true}));openPalette(scene,false);groupElement<HTMLButtonElement>(scene,"palette-trigger").focus()});
    list.appendChild(row);
  }
  if(!options.length){const p=document.createElement("small");p.className="palette-empty";p.textContent=zh?"没有匹配的调色板":"No matching palettes";list.append(p);}
}
function renderPaletteTrigger(scene:LightingSceneId){
  const config=configFor(scene),trigger=groupElement<HTMLButtonElement>(scene,"palette-trigger"),zh=currentLocale()==="zh-CN";
  trigger.querySelector(".palette-trigger-name")!.textContent=paletteLabel(config.palette);
  (trigger.querySelector(".palette-strip") as HTMLElement).style.background=colorsGradient(scene,config.palette);
  groupElement<HTMLInputElement>(scene,"palette-search").placeholder=zh?"搜索调色板":"Search palettes";
  if(!groupElement<HTMLElement>(scene,"palette-popover").hidden)renderPaletteOptions(scene);
}
function currentEffectParams(scene:LightingSceneId):EffectParams {
  const c=configFor(scene),controls=lightingControls[scene];
  const params=c.params.get(c.effect)||{};
  params.speed=Number(controls.speed.value);params.intensity=Number(controls.intensity.value);
  c.params.set(c.effect,params);return params;
}
function selectEffect(scene:LightingSceneId,newEffect:string){
  const c=configFor(scene),controls=lightingControls[scene];
  if(c.effect===newEffect)return;
  currentEffectParams(scene);c.effect=newEffect;
  const effectMeta=cachedLightingInfo?.effectDetails?.find(d=>d.name===newEffect);
  if(!c.paletteCustomized&&effectMeta?.defaultPalette!==undefined){
    c.palette=cachedLightingInfo?.palettes?.[effectMeta.defaultPalette]||"Default";
    groupElement<HTMLSelectElement>(scene,"palette").value=c.palette;
  }
  const slots=effectMeta?.colorSlots||[];
  if(slots.length){const required=Math.min(3,Math.max(...slots.map(slot=>slot.index))+1),g=c.groups[c.index];
    while(g.length<required)g.push(g[0]);}
  let values=c.params.get(newEffect);
  if(!values){
    values={};const detail=cachedLightingInfo?.effectDetails?.find(d=>d.name===newEffect);
    for(const slider of detail?.sliders||[])if(typeof slider.defaultValue==="number")values[slider.key]=slider.defaultValue;
    for(const toggle of detail?.toggles||[])if(typeof toggle.defaultValue==="boolean")values[toggle.key]=toggle.defaultValue;
    c.params.set(newEffect,values);
  }
  if(values.speed!==undefined)controls.speed.value=String(values.speed);
  if(values.intensity!==undefined)controls.intensity.value=String(values.intensity);
  renderLightingRangeValues();
}
function renderEffectParams(scene:LightingSceneId){
  const c=configFor(scene),controls=lightingControls[scene],effect=controls.effect.value||c.effect;
  const detail=cachedLightingInfo?.effectDetails?.find(d=>d.name===effect),zh=currentLocale()==="zh-CN";
  const values=c.params.get(effect)||{};c.params.set(effect,values);
  const extra=groupElement<HTMLElement>(scene,"effect-params");extra.replaceChildren();
  const baseSliders=detail?.sliders;
  const brightnessRow=controls.brightness.closest<HTMLElement>(".field");
  if(brightnessRow)brightnessRow.hidden=effect===SMART_EFFECT_LABEL; // AI uses the global brightness range
  for(const key of ["speed","intensity"] as const){
    const row=controls[key].closest<HTMLElement>(".field"),label=groupElement<HTMLElement>(scene,key+"-label");
    const meta=baseSliders?.find(s=>s.key===key);
    if(row)row.hidden=Boolean(baseSliders&&!meta)||effect===SMART_EFFECT_LABEL;
    if(label)label.textContent=effectParamLabel(meta?.label||key);
  }
  if(effect===SMART_EFFECT_LABEL)return;
  for(const slider of (baseSliders||[]).filter(s=>s.key.startsWith("custom"))){
    const key=slider.key;
    const row=document.createElement("label");row.className="field effect-dynamic-slider";
    const label=document.createElement("span");label.textContent=effectParamLabel(slider.label);
    const wrap=document.createElement("div");wrap.className="lighting-range-row";
    const input=document.createElement("input");input.type="range";input.min=String(slider.min);input.max=String(slider.max);
    input.dataset.effectParam=key;
    const value=values[key]??slider.defaultValue;
    input.value=String(value??Math.round((slider.min+slider.max)/2));
    const output=document.createElement("span");output.className="range-value";output.textContent=value===undefined?(zh?"默认":"Auto"):input.value;
    input.addEventListener("input",()=>{values[key]=Number(input.value);output.textContent=input.value;schedulePersistSettings(scene)});
    input.addEventListener("change",()=>void persistSettings(scene));
    wrap.append(input,output);row.append(label,wrap);extra.append(row);
  }
  for(const toggle of detail?.toggles||[]){
    const key=toggle.key,row=document.createElement("label");row.className="checkbox effect-dynamic-toggle";
    const input=document.createElement("input");input.type="checkbox";input.dataset.effectParam=key;input.checked=values[key]??toggle.defaultValue??false;
    const label=document.createElement("span");label.textContent=effectParamLabel(toggle.label);
    input.addEventListener("change",()=>{values[key]=input.checked;void persistSettings(scene)});row.append(input,label);extra.append(row);
  }
}
function updateColorConfigVisual(scene:LightingSceneId) {
  const config=configFor(scene), colors=config.groups[config.index], controls=lightingControls[scene];
  const zh=currentLocale()==="zh-CN";
  const effect=controls.effect.value||defaultLightingSettings().scenes[scene].effect;
  const detail=cachedLightingInfo?.effectDetails?.find(e=>e.name===effect);
  const selectedPalette=config.palette;
  const ramp=groupElement<HTMLElement>(scene,"ramp");
  ramp.style.background=colors.length===1?colors[0]:"linear-gradient(100deg,"+colors.join(",")+")";
  ramp.title=zh?"当前配置色组（不是实时灯珠颜色）":"Configured colors (not live LEDs)";
  const paletteHidden=Boolean(detail&&!detail.palette)||effect===SMART_EFFECT_LABEL;
  groupElement<HTMLElement>(scene,"palette-field").hidden=paletteHidden;
  groupElement<HTMLElement>(scene,"palette-picker").hidden=paletteHidden;
  if(paletteHidden)openPalette(scene,false);
  groupElement<HTMLElement>(scene,"summary-effect").textContent=localizedLightingEffect(effect);
  groupElement<HTMLElement>(scene,"summary-ramp").style.background=detail?.palette?colorsGradient(scene,selectedPalette):ramp.style.background;
  renderPaletteTrigger(scene);
  const count=detail?.colors;
  const slots=detail?.colorSlots||[];
  const names=slots.map(slot=>(zh?"第"+(slot.index+1)+"色 ":"Color "+(slot.index+1)+" ")+effectParamLabel(slot.label)).join(zh?"、":", ");
  controls.color.title=slots.find(slot=>slot.index===0)?effectParamLabel(slots.find(slot=>slot.index===0)!.label):(zh?"配置颜色 1":"Configured Color 1");
  const text=effect===SMART_EFFECT_LABEL?(zh?"由 AI 自动生成色组":"AI generates the palette"):
    detail&&count===0&&!detail.palette?(zh?"效果自带颜色 · 本色组不参与":"Effect uses intrinsic colors"):
    detail&&count===1&&!detail.palette&&colors.length>1?(zh?"此效果只使用第一色":"Effect uses its first color"):
    detail&&detail.palette&&selectedPalette!=="Default"&&!selectedPalette.startsWith("*")?(zh?"设备内置调色板 · 实际颜色随效果":"Device palette · actual colors vary"):
    (zh?"配置 "+colors.length+" 色":"Configured "+colors.length+" colors");
  groupElement<HTMLElement>(scene,"color-note").textContent=text+(names&&effect!==SMART_EFFECT_LABEL?" · "+names:"");
  groupElement<HTMLButtonElement>(scene,"add-color").disabled=colors.length>=3;
  groupElement<HTMLButtonElement>(scene,"add-group").disabled=config.groups.length>=12;
  groupElement<HTMLButtonElement>(scene,"remove-group").disabled=config.groups.length<=1;
}
function renderGroupConfig(scene:LightingSceneId,rebuild=true):void {
  const config=configFor(scene),controls=lightingControls[scene],colors=config.groups[config.index],zh=currentLocale()==="zh-CN";
  controls.color.value=colors[0];
  const chooser=groupElement<HTMLSelectElement>(scene,"group");
  chooser.replaceChildren(...config.groups.map((group,index)=>{
    const option=document.createElement("option");option.value=String(index);
    option.textContent=(zh?"色组 ":"Group ")+(index+1)+" · "+group.length+(zh?" 色":" colors");return option;}));
  chooser.value=String(config.index);
  const palette=groupElement<HTMLSelectElement>(scene,"palette");
  const options=[...new Set([...(cachedLightingInfo?.palettes?.length?cachedLightingInfo.palettes:fallbackPalettes),config.palette])];
  palette.replaceChildren(...options.map(v=>{const option=document.createElement("option");option.value=v;option.textContent=paletteLabel(v);option.title=v;return option;}));
  palette.value=config.palette;
  if(rebuild){
    const extra=groupElement<HTMLElement>(scene,"extra-colors");extra.replaceChildren();
    for(let i=1;i<colors.length;i++){
      const item=document.createElement("div");item.className="color-swatch-item";
      const input=document.createElement("input");input.type="color";input.value=colors[i];input.setAttribute("aria-label",(zh?"颜色 ":"Color ")+(i+1));
      const slot=cachedLightingInfo?.effectDetails?.find(e=>e.name===controls.effect.value)?.colorSlots?.find(v=>v.index===i);if(slot)input.title=effectParamLabel(slot.label);
      input.addEventListener("input",()=>{config.groups[config.index][i]=input.value;updateColorConfigVisual(scene);schedulePersistSettings(scene)});
      input.addEventListener("change",()=>void persistSettings(scene));
      const remove=document.createElement("button");remove.type="button";remove.className="color-remove";remove.textContent="×";remove.setAttribute("aria-label",zh?"删除颜色":"Remove color");
      remove.addEventListener("click",()=>{config.groups[config.index].splice(i,1);if(config.groups[config.index].length===1&&config.palette==="* Color Gradient")config.palette="Default";renderGroupConfig(scene);void persistSettings(scene)});
      item.append(input,remove);extra.appendChild(item);
    }
  }
  groupElement<HTMLButtonElement>(scene,"add-color").textContent=zh?"＋颜色":"+ Color";
  groupElement<HTMLButtonElement>(scene,"add-group").textContent=zh?"＋色组":"+ Group";
  groupElement<HTMLButtonElement>(scene,"remove-group").textContent=zh?"删除组":"Remove group";
  const paletteLabelNode=groupElement<HTMLElement>(scene,"palette-field").querySelector(".palette-label");
  if(paletteLabelNode)paletteLabelNode.textContent=zh?"调色板":"Palette";
  const more=groupElement<HTMLElement>(scene,"ramp").closest(".lighting-scene-card")?.querySelector(".scene-more-label");
  if(more)more.textContent=zh?"更多参数与颜色组":"More parameters & groups";
  updateColorConfigVisual(scene);
  renderEffectParams(scene);
}
function bindGroupConfig(scene:LightingSceneId):void {
  const config=()=>configFor(scene);
  groupElement<HTMLSelectElement>(scene,"group").addEventListener("change",e=>{config().index=Number((e.target as HTMLSelectElement).value);renderGroupConfig(scene);void persistSettings(scene)});
  groupElement<HTMLSelectElement>(scene,"palette").addEventListener("change",e=>{config().palette=(e.target as HTMLSelectElement).value;config().paletteCustomized=true;updateColorConfigVisual(scene);void persistSettings(scene)});
  groupElement<HTMLButtonElement>(scene,"palette-trigger").addEventListener("click",()=>openPalette(scene,groupElement<HTMLElement>(scene,"palette-popover").hidden));
  groupElement<HTMLInputElement>(scene,"palette-search").addEventListener("input",()=>renderPaletteOptions(scene));
  groupElement<HTMLElement>(scene,"palette-popover").addEventListener("keydown",event=>{
    const e=event as KeyboardEvent;if(e.key==="Escape"){e.preventDefault();openPalette(scene,false);groupElement<HTMLButtonElement>(scene,"palette-trigger").focus()}
    else if(e.key==="ArrowDown"){const first=groupElement<HTMLElement>(scene,"palette-list").querySelector<HTMLButtonElement>("button");if(e.target===groupElement<HTMLInputElement>(scene,"palette-search")){e.preventDefault();first?.focus()}}
  });
  groupElement<HTMLDetailsElement>(scene,"config").addEventListener("toggle",()=>{if(!groupElement<HTMLDetailsElement>(scene,"config").open)openPalette(scene,false)});

  groupElement<HTMLButtonElement>(scene,"add-color").addEventListener("click",()=>{const c=config(),colors=c.groups[c.index];if(colors.length>=3)return;colors.push(colors.length===1?"#a58de2":"#4fc9a0");if(["Default","* Color 1","* Colors 1&2"].includes(c.palette)){c.palette="* Color Gradient";c.paletteCustomized=true;}renderGroupConfig(scene);void persistSettings(scene)});
  groupElement<HTMLButtonElement>(scene,"add-group").addEventListener("click",()=>{const c=config();if(c.groups.length>=12)return;c.groups.push([...c.groups[c.index]]);c.index=c.groups.length-1;renderGroupConfig(scene);void persistSettings(scene)});
  groupElement<HTMLButtonElement>(scene,"remove-group").addEventListener("click",()=>{const c=config();if(c.groups.length<=1)return;c.groups.splice(c.index,1);c.index=Math.max(0,c.index-1);renderGroupConfig(scene);void persistSettings(scene)});
}
function sceneSettingsFromControls(sceneId: LightingSceneId, fallback: LightingSceneSettings): LightingSceneSettings {
  const controls = lightingControls[sceneId];
  const group=configFor(sceneId);group.groups[group.index][0]=controls.color.value;
  const values=currentEffectParams(sceneId);
  return {
    ...safeEffectParams(values),effectControlsByEffect:Object.fromEntries(group.params),
    enabled:group.enabled,
    color: controls.color.value,
    colorGroups:group.groups.map(g=>[...g]),colorGroupIndex:group.index,palette:group.palette,paletteCustomized:group.paletteCustomized,
    effect: controls.effect.value || fallback.effect,
    brightness: readLightingNumber(controls.brightness.value, fallback.brightness),
    speed: readLightingNumber(controls.speed.value, fallback.speed),
    intensity: readLightingNumber(controls.intensity.value, fallback.intensity)
  };
}

function sceneSettingsFromSaved(rawScene: unknown, fallback: LightingSceneSettings): LightingSceneSettings {
  const scene = isLightingRecord(rawScene) ? rawScene : {};
  return {
    ...safeEffectParams(scene),effectControlsByEffect:isLightingRecord(scene.effectControlsByEffect)?scene.effectControlsByEffect as Record<string,EffectParams>:undefined,
    enabled:typeof scene.enabled==="boolean"?scene.enabled:undefined,
    colorGroups:Array.isArray(scene.colorGroups)?scene.colorGroups as string[][]:undefined,
    colorGroupIndex:typeof scene.colorGroupIndex==="number"?scene.colorGroupIndex:undefined,
    palette:typeof scene.palette==="string"?scene.palette:undefined,paletteCustomized:typeof scene.paletteCustomized==="boolean"?scene.paletteCustomized:undefined,
    color: typeof scene.color === "string" && scene.color.trim() ? scene.color : fallback.color,
    effect: typeof scene.effect === "string" && scene.effect.trim() ? scene.effect : fallback.effect,
    brightness: typeof scene.brightness === "number" ? scene.brightness : fallback.brightness,
    speed: typeof scene.speed === "number" ? scene.speed : fallback.speed,
    intensity: typeof scene.intensity === "number" ? scene.intensity : fallback.intensity
  };
}

function localizedLightingEffect(effectName: string, index?: number): string {
  return localizedEffect(effectName,currentLocale(),index);
}

function currentLightingSettings(): LightingSettings {
  const defaults = defaultLightingSettings();

  return {
    enabled: ui.lightingEnabled.checked,
    smartEnabled: ui.lightingSmart.checked,
    smartHolidays: ui.lightingHolidays.checked,
    smartBrightnessMin:Number((document.getElementById("lighting-smart-min") as HTMLInputElement).value),smartBrightnessMax:Number((document.getElementById("lighting-smart-max") as HTMLInputElement).value),
    endpoint: ui.lightingEndpoint.value.trim() || defaults.endpoint,
    speechCompleteHoldMs: readHoldDurationMs(ui.lightingCompleteHold.value, defaults.speechCompleteHoldMs),
    errorAlarmAfterMs: readHoldDurationMs(ui.lightingErrorAlarmAfter.value, defaults.errorAlarmAfterMs),
    sleepEnabled: ui.lightingSleepEnabled.checked,
    sleepAfterMs: readSleepDurationMs(ui.lightingSleepAfter.value, defaults.sleepAfterMs),
    scenes: {
      idle: sceneSettingsFromControls("idle", defaults.scenes.idle),
      thinking: sceneSettingsFromControls("thinking", defaults.scenes.thinking),
      speaking: sceneSettingsFromControls("speaking", defaults.scenes.speaking),
      complete: sceneSettingsFromControls("complete", defaults.scenes.complete),
      error: sceneSettingsFromControls("error", defaults.scenes.error)
    }
  };
}

function applyLightingSettings(settings: LightingSettings): void {
  ui.lightingEnabled.checked = settings.enabled;
  ui.lightingSmart.checked = settings.smartEnabled;
  ui.lightingHolidays.checked = settings.smartHolidays;
  (document.getElementById("lighting-smart-min") as HTMLInputElement).value=String(settings.smartBrightnessMin??20);
  (document.getElementById("lighting-smart-max") as HTMLInputElement).value=String(settings.smartBrightnessMax??96);
  renderAIRange();
  ui.lightingEndpoint.value = settings.endpoint;
  ui.lightingCompleteHold.value = formatHoldDurationMs(settings.speechCompleteHoldMs);
  ui.lightingErrorAlarmAfter.value = formatHoldDurationMs(settings.errorAlarmAfterMs);
  ui.lightingSleepEnabled.checked = settings.sleepEnabled;
  ui.lightingSleepAfter.value = formatSleepDurationMs(settings.sleepAfterMs);

  for (const sceneId of LIGHTING_SCENE_IDS) {
    const controls = lightingControls[sceneId];
    const scene = settings.scenes[sceneId];
    groupConfigs.set(sceneId,normalizeGroupConfig(scene));
    controls.color.value = scene.color;
    if(![...controls.effect.options].some(option=>option.value===scene.effect)){const option=document.createElement("option");option.value=scene.effect;option.textContent=localizedLightingEffect(scene.effect);controls.effect.append(option);}
    controls.effect.value=scene.effect;
    controls.brightness.value = String(scene.brightness);
    controls.speed.value = String(scene.speed);
    controls.intensity.value = String(scene.intensity);
    renderGroupConfig(sceneId);
  }

  renderLightingRangeValues();
}

function applySavedLightingSettings(saved: Record<string, unknown>): void {
  const defaults = defaultLightingSettings();
  const lighting = isLightingRecord(saved.lighting) ? saved.lighting : {};
  const scenes = isLightingRecord(lighting.scenes) ? lighting.scenes : {};

  applyLightingSettings({
    enabled: typeof lighting.enabled === "boolean" ? lighting.enabled : typeof lighting.endpoint === "string" && lighting.endpoint.trim().length > 0,
    smartEnabled: lighting.smartEnabled !== false,
    smartHolidays: lighting.smartHolidays !== false,
    smartBrightnessMin:typeof lighting.smartBrightnessMin==="number"?lighting.smartBrightnessMin:20,
    smartBrightnessMax:typeof lighting.smartBrightnessMax==="number"?lighting.smartBrightnessMax:96,
    endpoint: typeof lighting.endpoint === "string" && lighting.endpoint.trim() ? lighting.endpoint.trim() : defaults.endpoint,
    speechCompleteHoldMs:
      typeof lighting.speechCompleteHoldMs === "number"
        ? lighting.speechCompleteHoldMs
        : defaults.speechCompleteHoldMs,
    errorAlarmAfterMs:
      typeof lighting.errorAlarmAfterMs === "number"
        ? lighting.errorAlarmAfterMs
        : defaults.errorAlarmAfterMs,
    sleepEnabled:
      typeof lighting.sleepEnabled === "boolean" ? lighting.sleepEnabled : defaults.sleepEnabled,
    sleepAfterMs:
      typeof lighting.sleepAfterMs === "number" ? lighting.sleepAfterMs : defaults.sleepAfterMs,
    scenes: {
      idle: sceneSettingsFromSaved(scenes.idle, defaults.scenes.idle),
      thinking: sceneSettingsFromSaved(scenes.thinking, defaults.scenes.thinking),
      speaking: sceneSettingsFromSaved(scenes.speaking, defaults.scenes.speaking),
      complete: sceneSettingsFromSaved(scenes.complete, defaults.scenes.complete),
      error: sceneSettingsFromSaved(scenes.error, defaults.scenes.error)
    }
  });
}

function renderAIRange(changed?:"min"|"max"){
  const min=document.getElementById("lighting-smart-min") as HTMLInputElement,max=document.getElementById("lighting-smart-max") as HTMLInputElement;
  if(Number(min.value)>Number(max.value)){if(changed==="min")max.value=min.value;else min.value=max.value;}
  const range=document.getElementById("ai-range-value");if(range)range.textContent=Math.round(Number(min.value)/255*100)+"%–"+Math.round(Number(max.value)/255*100)+"%";
}
function renderLightingRangeValues(): void {
  for (const sceneId of LIGHTING_SCENE_IDS) {
    const controls = lightingControls[sceneId];
    controls.brightnessValue.textContent = controls.brightness.value;
    controls.speedValue.textContent = controls.speed.value;
    controls.intensityValue.textContent = controls.intensity.value;
  }
}

function populateLightingEffects(effectNames: string[], preferred?: LightingSettings): void {
  const names = [...new Set((effectNames.length > 0 ? effectNames : LIGHTING_FALLBACK_EFFECTS).filter(isSelectableEffect))];

  for (const sceneId of LIGHTING_SCENE_IDS) {
    const controls = lightingControls[sceneId];
    let selected = preferred?.scenes[sceneId].effect || controls.effect.value || defaultLightingSettings().scenes[sceneId].effect;
    if(!isSelectableEffect(selected) || (sceneId==="error" && selected===SMART_EFFECT_LABEL)) selected="Solid";
    controls.effect.innerHTML = "";

    const valid = sceneId==="error"?names:[SMART_EFFECT_LABEL,...names];
    const options = valid.includes(selected) ? valid : [...valid, selected];
    const zh=currentLocale()==="zh-CN";
    const groups=new Map<string,HTMLOptGroupElement>();
    for (const effectName of options) {
      const option = document.createElement("option");
      option.value = effectName;
      option.textContent = localizedLightingEffect(effectName,effectNames.indexOf(effectName));
      option.title = effectName===SMART_EFFECT_LABEL?"AI":effectName;
      const category = effectName===SMART_EFFECT_LABEL?"direct":
        /^(Solid|Breathe|Fade|Tri Fade|Flow|Phased|Gradient|Slow Transition|Colorloop)$/.test(effectName)?(zh?"常用 · 柔和灯效":"Common · soft"):
        /strobe|blink|lightning|sparkle|flash/i.test(effectName)?(zh?"闪烁灯效 · 谨慎使用":"Flashing · caution"):
        /^PS /.test(effectName)?(zh?"粒子动画":"Particles"):
        /freq|GEQ|noise.?meter|bpm|DJ Light|waterfall|grav|plasma|midnoise|noisefire|noisemove|puddlepeak|perlin/i.test(effectName)?(zh?"音频与动态纹理":"Audio & textures"):
        /scan|chase|wipe|running|sweep|stream|ripple|flow|rainbow|wave|sinelon/i.test(effectName)?(zh?"流动与扫描":"Flow & scan"):(zh?"其他灯光效果":"Other effects");
      if(category==="direct"){controls.effect.append(option);continue;}
      let group=groups.get(category);
      if(!group){group=document.createElement("optgroup");group.label=category;groups.set(category,group);controls.effect.append(group);}
      group.append(option);
    }

    controls.effect.value = selected;
    if(configFor(sceneId).effect!==selected)selectEffect(sceneId,selected);
    renderGroupConfig(sceneId,false);
  }
}

function renderLightingDeviceStatus(): void {
  const strings = lightingStrings();

  if (!ui.lightingEnabled.checked) {
    ui.lightingDeviceStatus.textContent = strings.statusDisabled;
    return;
  }

  if (!cachedLightingInfo) {
    ui.lightingDeviceStatus.textContent = strings.statusUnavailable;
    return;
  }

  if (!cachedLightingInfo.available) {
    ui.lightingDeviceStatus.textContent = cachedLightingInfo.error
      ? `${strings.statusUnavailable}: ${cachedLightingInfo.error}`
      : strings.statusUnavailable;
    return;
  }

  const name = cachedLightingInfo.deviceName || "WLED";
  const count=new Set(cachedLightingInfo.effects.filter(isSelectableEffect)).size;
  ui.lightingDeviceStatus.textContent = `${strings.statusConnectedPrefix}: ${name} - ${count} ${strings.statusEffectsSuffix}`;
}

let lastLightingVisual: LightingVisual | null = null;
let lightingRefreshRunning = false;
let pendingFullLightingRefresh=false;
let lightingEffectsSignature="";
function renderLightVisual(visual?: LightingVisual):void {
  if(visual) lastLightingVisual=visual;
  const v=lastLightingVisual;
  const zh=currentLocale()==="zh-CN";
  const root=document.documentElement;
  const confirmed=v?.connection==="confirmed";
  const connected=confirmed || v?.connection==="acknowledged";
  const on=Boolean(v?.on&&connected);
  const validColor=v && /^#[0-9a-f]{6}$/i.test(v.color)?v.color:"#8e9fe3";
  root.style.setProperty("--ring-color",on?validColor:"#606b7e");
  root.style.setProperty("--ring-level",String(on?Math.max(0.25,Math.min(1,(v?.brightness||0)/255)):0.12));
  document.body.dataset.lightColor=on?validColor:"#606b7e";
  document.body.dataset.lightOn=String(on);
  document.body.dataset.lightEffect=v?.effect||"Solid";
  const title=document.getElementById("light-sync-title");
  const detail=document.getElementById("light-sync-detail");
  if(title) title.textContent=confirmed?(zh?"灯光已同步":"Light synced"):v?.connection==="acknowledged"?(zh?"已发送 · 待核验":"Sent · awaiting confirmation"):v?.connection==="disabled"?(zh?"联动已关闭":"Sync off"):(zh?"设备未连接":"Device offline");
  const swatch=document.querySelector<HTMLElement>(".lighting-swatch");
  const actualColors=v?.colors?.filter(cleanHex)||[];
  if(swatch)swatch.style.background=on&&actualColors.length>1?"linear-gradient(120deg,"+actualColors.join(",")+")":on?validColor:"#606b7e";
  if(detail) detail.textContent=connected && v?(v.label?(v.smart?(zh?"AI · ":"AI · "):"")+v.label+" · ":"")+(v.on?localizedEffect(v.effect,currentLocale())+(v.palette&&v.palette!=="Default"?" · "+paletteLabel(v.palette):"")+" · "+Math.round(v.brightness/255*100)+"%":(zh?"灯光关闭":"Light off")):(zh?"圆环仅本地预览":"Local ring preview only");
  const mode=document.getElementById("lighting-mode-status");
  const smart=ui.lightingSmart.checked, badge=document.getElementById("smart-live-badge"),ramp=document.getElementById("smart-live-ramp"),liveDetail=document.getElementById("smart-live-detail");
  if(mode)mode.textContent=!ui.lightingEnabled.checked?(zh?"灯光联动已关闭":"Lighting disabled"):on&&v?.smart?(zh?"AI 正在运行 · "+(v.label||"智能配色"):"AI active · "+(v.label||"Adaptive color")):smart?(on&&v&&!v.smart?(zh?"手动配置预览 · 稍后恢复 AI":"Manual preview · AI resumes shortly"):(zh?"AI 已启用 · 等待当前场景":"AI enabled · awaiting scene")):(zh?"手动场景模式":"Manual scenes");
  if(badge instanceof HTMLButtonElement){
    badge.textContent=smartRotateBusy?"…":smart?"AI ↻":zh?"手动":"Manual";
    badge.title=zh?"立即切换下一组智能氛围（重新计时一分钟）":"Generate next AI ambience now (restart minute timer)";
    badge.setAttribute("aria-label",badge.title);
    badge.disabled=smartRotateBusy||!smart||!ui.lightingEnabled.checked;
  }
  if(ramp)ramp.style.background=on&&actualColors.length>1?"linear-gradient(100deg,"+actualColors.join(",")+")":on?validColor:"#354152";
  if(liveDetail){const min=Number((document.getElementById("lighting-smart-min") as HTMLInputElement).value),max=Number((document.getElementById("lighting-smart-max") as HTMLInputElement).value);
    liveDetail.textContent=smart?(zh?"约每分钟变换 · 亮度 ":"Minute rotation · brightness ")+Math.round(min/255*100)+"%–"+Math.round(max/255*100)+"%":zh?"按场景设定颜色与效果":"Scene colors and effects";
  }

}
async function refreshLightingInfo(quiet=false,force=false): Promise<void> {
  const full=force||currentSettingsPage==="lighting"&&(!quiet||!Object.keys(cachedLightingInfo?.palettePreviews||{}).length);
  if(lightingRefreshRunning){if(full)pendingFullLightingRefresh=true;return;}
  lightingRefreshRunning=true;
  if(!quiet)ui.lightingDeviceStatus.textContent=lightingStrings().statusChecking;
  try{
    cachedLightingInfo=await voiceStudioApi.getLightingInfo({full,force});
    const sig=JSON.stringify([cachedLightingInfo.effects,cachedLightingInfo.palettes,cachedLightingInfo.effectDetails,cachedLightingInfo.palettePreviews]);
    if(sig!==lightingEffectsSignature || !quiet){lightingEffectsSignature=sig;populateLightingEffects(cachedLightingInfo.effects,currentLightingSettings());}
    renderLightingDeviceStatus();
    renderLightVisual(cachedLightingInfo.visual);
  }catch{if(!quiet)ui.lightingDeviceStatus.textContent=lightingStrings().statusUnavailable;}
  finally{lightingRefreshRunning=false;if(pendingFullLightingRefresh){pendingFullLightingRefresh=false;void refreshLightingInfo(false);}}
}

async function previewLightingScene(sceneId: LightingSceneId): Promise<void> {
  await persistSettings();
  const result = await voiceStudioApi.previewLightingScene(sceneId);
  if (!result.ok && result.error) {
    appendMessage("system", `${lightingStrings().previewFailedPrefix} ${result.error}`);
  }
}

function t() {
  return translations[currentLocale()];
}

function renderSpeechRateValue(): void {
  ui.speechRateValue.textContent = `${currentSpeechRate().toFixed(2)}x`;
}

function renderDiagnostics(): void {
  ui.versionBadge.textContent = `v${cachedDiagnostics?.version || "0.1.0"}`;

  if (!cachedDiagnostics || cachedDiagnostics.recentEntries.length === 0) {
    ui.diagnosticsSummary.textContent = t().diagnosticsSummaryEmpty;
    return;
  }

  ui.diagnosticsSummary.textContent = `${t().diagnosticsSummaryPrefix} ${cachedDiagnostics.recentEntries.length}`;
}

function renderStreamStatus(): void {
  document.body.dataset.stream = currentStreamState;
  const strings = t();
  const nextValue =
    currentStreamState === "streaming"
      ? strings.streaming
      : currentStreamState === "completed"
        ? strings.completed
        : currentStreamState === "error"
          ? strings.error
          : strings.idle;
  ui.streamStatus.textContent = nextValue;
}

function renderSpeechSummary(): void {
  ui.speechSummaryValue.textContent = cachedBridgeStatus?.isSpeechActive
    ? t().speechSummaryActiveValue
    : t().speechSummaryIdleValue;
}

function setSpeechStatus(text: string): void {
  ui.speechStatus.textContent = text;
  ui.speechSummaryNote.textContent = text;
  renderSpeechSummary();
}

function formatPendingTimestamp(timestamp: string | null): string {
  if (!timestamp) {
    return "";
  }

  return new Date(timestamp).toLocaleTimeString(currentLocale(), {
    hour: "2-digit",
    minute: "2-digit"
  });
}

function groupPendingReads(items: PendingReadItem[]): PendingReadGroup[] {
  const groups = new Map<string, PendingReadGroup>();

  for (const item of items) {
    const title = item.sessionTitle || item.sessionId || t().pendingUntitled;
    const key = item.sessionTitle
      ? `title:${item.sessionTitle}:${item.sessionId || "none"}`
      : item.sessionId
        ? `session:${item.sessionId}`
        : "untitled";
    const caption =
      item.sessionTitle && item.sessionId
        ? `${t().pendingGroupIdPrefix} ${item.sessionId}`
        : item.sessionId
          ? `${t().pendingSessionPrefix} ${item.sessionId}`
          : null;

    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        title,
        caption,
        items: []
      };
      groups.set(key, group);
    }

    group.items.push(item);
  }

  return [...groups.values()];
}

function renderSummaryCards(bridgeStatus: BridgeStatus): void {
  const activeSessionLabel =
    bridgeStatus.pinnedMonitorSessionTitle ||
    bridgeStatus.pinnedMonitorSessionId ||
    bridgeStatus.preferredMonitorSessionTitle ||
    bridgeStatus.preferredMonitorSessionId ||
    t().activeSessionEmpty;
  ui.activeSessionValue.textContent = activeSessionLabel;
  ui.activeSessionNote.textContent = bridgeStatus.pinnedMonitorSessionId
    ? sessionMonitorStrings().activePinnedNote
    : sessionMonitorStrings().activeAutoNote;

  if (bridgeStatus.pendingReads.length === 0) {
    ui.pendingSummaryValue.textContent = t().pendingSummaryEmpty;
  } else {
    ui.pendingSummaryValue.textContent = `${bridgeStatus.pendingReads.length} ${t().pendingSummarySuffix}`;
  }
  ui.pendingSummaryNote.textContent = t().pendingSummaryNote;

  renderSpeechSummary();
}

async function refreshBridgeStatus(): Promise<void> {
  if (bridgeStatusRefreshPromise) {
    return bridgeStatusRefreshPromise;
  }

  bridgeStatusRefreshPromise = voiceStudioApi
    .getBridgeStatus()
    .then((bridgeStatus) => {
      scheduleBridgeStatusRender(bridgeStatus);
    })
    .finally(() => {
      bridgeStatusRefreshPromise = null;
    });

  return bridgeStatusRefreshPromise;
}

function queueBridgeStatusRefresh(): void {
  if (bridgeStatusRefreshScheduled) {
    return;
  }

  bridgeStatusRefreshScheduled = true;
  window.setTimeout(() => {
    bridgeStatusRefreshScheduled = false;
    void refreshBridgeStatus();
  }, 80);
}

function scheduleBridgeStatusRender(bridgeStatus: BridgeStatus): void {
  queuedBridgeStatus = bridgeStatus;

  if (bridgeStatusRenderScheduled) {
    return;
  }

  bridgeStatusRenderScheduled = true;
  window.requestAnimationFrame(() => {
    bridgeStatusRenderScheduled = false;
    const nextBridgeStatus = queuedBridgeStatus;
    queuedBridgeStatus = null;
    if (nextBridgeStatus) {
      renderBridgeStatus(nextBridgeStatus);
    }
  });
}

function renderBridgeStatus(bridgeStatus: BridgeStatus): void {
  cachedBridgeStatus = bridgeStatus;
  document.body.dataset.pending=String(bridgeStatus.pendingReads.length>0);
  const previousPlayback=document.body.dataset.playback;
  document.body.dataset.playback = bridgeStatus.isSpeechPaused ? "paused" : bridgeStatus.isSpeechActive ? "speaking" : "idle";
  if((previousPlayback==="speaking"||previousPlayback==="paused")&&document.body.dataset.playback==="idle"){
    setSpeechStatus(t().speechStatusIdle);
  }
  renderLightVisual(bridgeStatus.lightingVisual);
  const dotStatus = document.getElementById("dot-relay-status");
  if (dotStatus) {
    const zh = currentLocale() === "zh-CN";
    const dot = bridgeStatus.dotRelay;
    dotStatus.textContent = !dot?.enabled ? (zh ? "已关闭" : "Disabled") : !dot.available ? (zh ? "本机接收器未就绪" : "Receiver unavailable") : dot.lastReceivedAt ? (zh ? "最近接收 " : "Last received ") + formatPendingTimestamp(dot.lastReceivedAt) : (zh ? "本机接收就绪 · 等待 Dot 转发" : "Receiver ready · awaiting Dot");
    dotStatus.dataset.ready = String(Boolean(dot?.enabled && dot.available));
  }
  ui.bridgeBody.textContent = bridgeStatus.activeOfficialThreadId
    ? `${t().bridgeThreadPrefix} ${bridgeStatus.activeOfficialThreadId}`
    : t().bridgeEmpty;
  ui.monitorBridgeBody.textContent = renderMonitorStatus(bridgeStatus.experimentalAllWindowsMonitor);
  renderMonitoredSessions(bridgeStatus);
  renderPendingReads(bridgeStatus);
  renderSummaryCards(bridgeStatus);
}

function renderMonitorStatus(status: SessionMonitorStatus): string {
  const currentSessionLabel =
    cachedBridgeStatus?.pinnedMonitorSessionTitle ||
    cachedBridgeStatus?.pinnedMonitorSessionId ||
    cachedBridgeStatus?.preferredMonitorSessionTitle ||
    cachedBridgeStatus?.preferredMonitorSessionId ||
    null;

  if (!status.enabled) {
    return t().monitorDisabled;
  }

  if (!status.available || !status.rootPath) {
    return status.remoteRelayAvailable
      ? `${t().monitorUnavailable}\n${t().remoteRelayPrefix} ${status.remoteRelayPath || "/remote-log"}`
      : t().monitorUnavailable;
  }

  const lines = [
    `${t().monitorWatchingPrefix} ${status.rootPath}`,
    ...(status.remoteRelayAvailable
      ? [`${t().remoteRelayPrefix} ${status.remoteRelayPath || "/remote-log"}`]
      : []),
    `${t().monitorSessionsPrefix} ${status.watchedSessionCount}`,
    currentSessionLabel
      ? `${t().monitorCurrentSessionPrefix} ${currentSessionLabel}`
      : t().monitorCurrentSessionNone,
    status.lastSpokenPreview
      ? `${t().monitorLastSpokenPrefix} ${status.lastSpokenPreview}`
      : t().monitorLastSpokenNone
  ];

  if (status.lastError) {
    lines.push(`${t().monitorLastErrorPrefix} ${status.lastError}`);
  }

  return lines.join("\n");
}

function renderMonitoredSessions(bridgeStatus: BridgeStatus): void {
  const strings = sessionMonitorStrings();
  const monitoredSessionsSignature = JSON.stringify({
    locale: currentLocale(),
    pinnedMonitorSessionId: bridgeStatus.pinnedMonitorSessionId,
    monitoredSessions: bridgeStatus.monitoredSessions
  });

  ui.sessionMonitorUnpin.disabled = bridgeStatus.pinnedMonitorSessionId === null;

  if (monitoredSessionsSignature === lastMonitoredSessionsSignature) {
    return;
  }

  lastMonitoredSessionsSignature = monitoredSessionsSignature;
  ui.sessionMonitorList.innerHTML = "";

  if (bridgeStatus.monitoredSessions.length === 0) {
    const empty = document.createElement("div");
    empty.className = "session-monitor-empty";
    empty.textContent = strings.empty;
    ui.sessionMonitorList.appendChild(empty);
    return;
  }

  const fragment = document.createDocumentFragment();

  for (const item of bridgeStatus.monitoredSessions) {
    const card = document.createElement("article");
    card.className = `session-monitor-card${item.isPinned ? " pinned" : ""}${item.isPreferred ? " preferred" : ""}`;

    const header = document.createElement("div");
    header.className = "session-monitor-header";

    const titleWrap = document.createElement("div");
    titleWrap.className = "session-monitor-title-wrap";

    const title = document.createElement("h3");
    title.className = "session-monitor-card-title";
    title.textContent = item.sessionTitle || item.sessionId || t().pendingUntitled;
    titleWrap.appendChild(title);

    const meta = document.createElement("p");
    meta.className = "session-monitor-meta";
    const metaParts = [
      item.sessionId ? `${strings.sessionIdPrefix} ${item.sessionId}` : null,
      item.latestTimestamp ? `${strings.latestPrefix} ${formatPendingTimestamp(item.latestTimestamp)}` : null
    ].filter(Boolean);
    meta.textContent = metaParts.join(" · ");
    titleWrap.appendChild(meta);

    const badges = document.createElement("div");
    badges.className = "session-monitor-badges";

    if (item.isPinned) {
      const pinned = document.createElement("span");
      pinned.className = "session-monitor-badge";
      pinned.textContent = strings.pinnedBadge;
      badges.appendChild(pinned);
    }

    if (item.hasPending) {
      const pending = document.createElement("span");
      pending.className = "session-monitor-badge subtle";
      pending.textContent = strings.pendingBadge;
      badges.appendChild(pending);
    }

    header.append(titleWrap, badges);

    const preview = document.createElement("div");
    preview.className = "session-monitor-preview";
    preview.textContent = item.latestPreview;

    const actions = document.createElement("div");
    actions.className = "session-monitor-actions";

    const selectButton = document.createElement("button");
    selectButton.className = item.isPinned ? "primary" : "ghost";
    selectButton.textContent = item.isPinned ? strings.pinnedBadge : strings.select;
    selectButton.disabled = item.isPinned;
    selectButton.addEventListener("click", async () => {
      const result = await voiceStudioApi.selectMonitorSession(item.sessionKey);
      if (!result.ok && result.error) {
        appendMessage("system", result.error);
      }
    });

    const replayButton = document.createElement("button");
    replayButton.className = "ghost";
    replayButton.textContent = strings.replayLatest;
    replayButton.addEventListener("click", async () => {
      window.dispatchEvent(new CustomEvent("voice-studio:read-source",{detail:preview}));
      const result = await voiceStudioApi.replayLatestMonitorSession(item.sessionKey);
      if (!result.ok && result.error) {
        appendMessage("system", result.error);
      }
    });

    actions.append(selectButton, replayButton);
    card.append(header, preview, actions);
    fragment.appendChild(card);
  }

  ui.sessionMonitorList.appendChild(fragment);
}

function renderPendingReads(bridgeStatus: BridgeStatus): void {
  const pendingReadsSignature = JSON.stringify({
    locale: currentLocale(),
    pendingReads: bridgeStatus.pendingReads
  });
  const countLabel = `${bridgeStatus.pendingReads.length} ${t().pendingCountSuffix}`;
  ui.pendingCount.textContent = countLabel;
  ui.playNextPending.disabled = bridgeStatus.pendingReads.length === 0;
  ui.clearPending.disabled = bridgeStatus.pendingReads.length === 0;

  if (pendingReadsSignature === lastPendingReadsSignature) {
    return;
  }

  lastPendingReadsSignature = pendingReadsSignature;
  ui.pendingList.innerHTML = "";

  if (bridgeStatus.pendingReads.length === 0) {
    const empty = document.createElement("div");
    empty.className = "pending-item-empty";
    empty.textContent = t().pendingEmpty;
    ui.pendingList.appendChild(empty);
    return;
  }

  const fragment = document.createDocumentFragment();

  for (const group of groupPendingReads(bridgeStatus.pendingReads)) {
    const groupCard = document.createElement("section");
    groupCard.className = "pending-group";

    const header = document.createElement("div");
    header.className = "pending-group-header";

    const titleWrap = document.createElement("div");

    const title = document.createElement("h3");
    title.className = "pending-group-title";
    title.textContent = group.title;

    titleWrap.appendChild(title);

    if (group.caption) {
      const caption = document.createElement("p");
      caption.className = "pending-group-caption";
      caption.textContent = group.caption;
      titleWrap.appendChild(caption);
    }

    const count = document.createElement("span");
    count.className = "pending-group-count";
    count.textContent = String(group.items.length);

    header.append(titleWrap, count);

    const items = document.createElement("div");
    items.className = "pending-group-items";

    for (const item of group.items) {
      const card = document.createElement("article");
      card.className = "pending-item";

      const itemHeader = document.createElement("div");
      itemHeader.className = "pending-item-header";

      const meta = document.createElement("span");
      meta.className = "pending-item-meta";
      meta.textContent = formatPendingTimestamp(item.timestamp);

      const actions = document.createElement("div");
      actions.className = "message-actions";

      const playNow = document.createElement("button");
      playNow.className = "ghost";
      playNow.textContent = t().playPendingNow;
      playNow.addEventListener("click", async () => {
        const result = await voiceStudioApi.playPendingRead(item.id);
        if (!result.ok && result.error) {
          appendMessage("system", result.error);
        }
      });

      actions.appendChild(playNow);
      itemHeader.append(meta, actions);

      const preview = document.createElement("div");
      preview.className = "pending-item-preview";
      preview.textContent = item.preview;

      card.append(itemHeader, preview);
      items.appendChild(card);
    }

    groupCard.append(header, items);
    fragment.appendChild(groupCard);
  }

  ui.pendingList.appendChild(fragment);
}

async function speak(
  text: string,
  options: {
    onMissingText?: string;
  } = {}
): Promise<void> {
  const trimmed = text.trim();

  if (!trimmed) {
    appendMessage("system", options.onMissingText || t().noAssistantText);
    return;
  }

  setSpeechStatus(t().speechStatusStarting);
  const result = await voiceStudioApi.speakText(trimmed, currentLocale(), currentSpeechRate());

  if (result.ok) {
    document.body.dataset.playback = "speaking";
    setSpeechStatus(currentLocale()==="zh-CN"?"正在朗读":"Reading aloud");
    return;
  }

  const failure = result.error
    ? `${t().speechStatusFailed}: ${result.error}`
    : t().speechStatusFailed;
  setSpeechStatus(failure);
  appendMessage("system", failure);
}

function localizeAdapterLabel(item: AdapterAvailability): string {
  return item.mode === "demo" ? t().modeDemo : t().modeCodex;
}

function localizeRuntimeDetails(item: AdapterAvailability): string {
  if (item.mode === "demo") {
    return t().runtimeDemoDetails;
  }

  if (item.available) {
    return `${t().runtimeCodexAvailablePrefix} ${item.details}`;
  }

  return `${t().runtimeCodexUnavailablePrefix} ${item.details}`;
}

function renderRuntimeCards(items: AdapterAvailability[]): void {
  ui.runtimeStatus.innerHTML = "";

  for (const item of items) {
    const card = document.createElement("div");
    card.className = `status-card ${item.available ? "available" : "unavailable"}`;

    const title = document.createElement("strong");
    title.textContent = localizeAdapterLabel(item);

    const detail = document.createElement("div");
    detail.className = "status-card-detail";
    detail.textContent = localizeRuntimeDetails(item);
    detail.title = localizeRuntimeDetails(item);

    card.append(title, detail);
    ui.runtimeStatus.appendChild(card);
  }
}

function roleLabel(role: MessageRole): string {
  if (role === "user") {
    return t().userLabel;
  }

  if (role === "assistant") {
    return t().assistantLabel;
  }

  return t().systemLabel;
}

function createMessage(role: MessageRole, content: string): MessageRecord {
  const wrapper = document.createElement("article");
  wrapper.className = `message ${role}`;

  const label = document.createElement("span");
  label.className = "label";
  label.textContent = roleLabel(role);

  const contentNode = document.createElement("div");
  contentNode.className = "content";
  contentNode.textContent = content;

  wrapper.append(label, contentNode);

  let actionsNode: HTMLDivElement | undefined;

  if (role === "assistant") {
    actionsNode = document.createElement("div");
    actionsNode.className = "message-actions";

    const readButton = document.createElement("button");
    readButton.className = "ghost";
    readButton.textContent = t().readAloud;
    readButton.addEventListener("click", () => {
      window.dispatchEvent(new CustomEvent("voice-studio:read-source",{detail:contentNode}));
      void speak(contentNode.textContent || "", { onMissingText: t().noAssistantText });
    });

    const replayButton = document.createElement("button");
    replayButton.className = "ghost";
    replayButton.textContent = t().replay;
    replayButton.addEventListener("click", () => {
      window.dispatchEvent(new CustomEvent("voice-studio:read-source",{detail:contentNode}));
      void speak(contentNode.textContent || "", { onMissingText: t().noAssistantText });
    });

    const stopButton = document.createElement("button");
    stopButton.className = "ghost";
    stopButton.textContent = t().stopReading;
    stopButton.addEventListener("click", () => {
      void voiceStudioApi.stopSpeech();
      setSpeechStatus(t().speechStatusStopped);
    });

    actionsNode.append(readButton, replayButton, stopButton);
    wrapper.append(actionsNode);
  }

  return { role, wrapper, contentNode, actionsNode };
}

function refreshMessageLabels(): void {
  for (const card of ui.transcript.querySelectorAll<HTMLElement>(".message")) {
    const role = card.classList.contains("user")
      ? "user"
      : card.classList.contains("assistant")
        ? "assistant"
        : "system";
    const label = card.querySelector<HTMLSpanElement>(".label");
    if (label) {
      label.textContent = roleLabel(role);
    }

    if (role === "assistant") {
      const buttons = card.querySelectorAll<HTMLButtonElement>(".message-actions button");
      if (buttons[0]) {
        buttons[0].textContent = t().readAloud;
      }
      if (buttons[1]) {
        buttons[1].textContent = t().replay;
      }
      if (buttons[2]) {
        buttons[2].textContent = t().stopReading;
      }
    }
  }
}

function isTranscriptNearBottom(): boolean {
  const distanceToBottom = ui.transcript.scrollHeight - ui.transcript.scrollTop - ui.transcript.clientHeight;
  return distanceToBottom <= TRANSCRIPT_AUTO_SCROLL_THRESHOLD;
}

function scheduleTranscriptAutoScroll(): void {
  if (transcriptScrollScheduled) {
    return;
  }

  transcriptScrollScheduled = true;
  window.requestAnimationFrame(() => {
    transcriptScrollScheduled = false;
    ui.transcript.scrollTop = ui.transcript.scrollHeight;
  });
}

function appendMessage(role: MessageRole, content: string): MessageRecord {
  // The independent prompt workbench is retired. Keep real operational
  // notices visible in diagnostics, rather than accumulating hidden chat text.
  if(ui.transcript.closest("[hidden]")||!ui.transcript.isConnected){
    const notice=document.getElementById("diagnostics-notice");
    if(role==="system"&&notice){notice.textContent=content;notice.hidden=false;}
    return createMessage(role,content);
  }
  const shouldAutoScroll = isTranscriptNearBottom();
  const message = createMessage(role, content);
  ui.transcript.appendChild(message.wrapper);
  if (shouldAutoScroll) {
    scheduleTranscriptAutoScroll();
  }
  return message;
}

function updateMessageContent(message: MessageRecord, nextContent: string): void {
  queuedMessageUpdates.set(message, nextContent);

  if (messageUpdateScheduled) {
    return;
  }

  messageUpdateScheduled = true;
  window.requestAnimationFrame(() => {
    messageUpdateScheduled = false;
    const shouldAutoScroll = isTranscriptNearBottom();

    for (const [queuedMessage, content] of queuedMessageUpdates) {
      queuedMessage.contentNode.textContent = content;
    }
    queuedMessageUpdates.clear();

    if (shouldAutoScroll) {
      scheduleTranscriptAutoScroll();
    }
  });
}

function applyTranslations(): void {
  const zh = currentLocale() === "zh-CN";
  for (const [id, text] of Object.entries({
    "subtitle-overlay-label": zh?"悬浮朗读字幕":"Floating captions",
    "reading-title":zh?"正在朗读":"Now reading",
    "dot-auto-speak-label": zh ? "Dot 回复朗读" : "Read Dot replies",
    "window-caption": zh ? "语音控制台" : "Voice dashboard",
    "window-local-label": zh ? "本机音频" : "LOCAL AUDIO",
    "lighting-smart-label": zh ? "AI 自主灯光" : "AI adaptive lighting",
    "lighting-holidays-label": zh ? "中国节日与纪念日氛围" : "China holidays and observances",
    "lighting-global-more-label":zh?"更多设置":"More settings",
    "smart-live-title":zh?"智能氛围":"Ambient lighting",
    "manual-scenes-label":zh?"场景配置":"Scenes",
    "manual-scenes-hint":zh?"展开编辑":"Expand to edit",
    "ai-range-label":zh?"AI 亮度范围":"AI brightness range",
    "ai-min-label":zh?"最低":"Minimum",
    "ai-max-label":zh?"最高":"Maximum",
    "lighting-smart-hint": zh ? "每分钟柔和渐变；手动配置保留，异常报警优先。" : "Local reply analysis and holiday palettes; existing brightness limits and alarm are retained.",
    "settings-hint": zh ? "选择自动朗读来源" : "Choose your reading sources",
    "advanced-settings-label": zh ? "更多设置" : "More settings",
    "tools-title": zh ? "运行诊断" : "Diagnostics",
    "tools-caption": zh ? "按需展开" : "Open on demand"
  })) { const el = document.getElementById(id); if (el) el.textContent = text; }

  const strings = t();
  const lighting = lightingStrings();
  const sessionMonitor = sessionMonitorStrings();

  document.documentElement.lang = strings.htmlLang;
  ui.settingsTabGeneral.textContent = lighting.pageGeneral;
  ui.settingsTabLighting.textContent = lighting.pageLighting;
  ui.brandSubtitle.textContent = strings.brandSubtitle;
  ui.runtimeTitle.textContent = strings.runtimeTitle;
  ui.sessionTitle.textContent = strings.sessionTitle;
  ui.playbackTitle.textContent = strings.playbackTitle;
  ui.playbackDescription.textContent = strings.playbackDescription;
  ui.languageLabel.textContent = strings.languageLabel;
  ui.themeLabel.textContent = strings.themeLabel;
  ui.shortcutsEnabledLabel.textContent = strings.shortcutsEnabledLabel;
  ui.theme.options[0].text = strings.themeSystem;
  ui.theme.options[1].text = strings.themeLight;
  ui.theme.options[2].text = strings.themeDark;
  ui.adapterLabel.textContent = strings.adapterLabel;
  ui.autoSpeakLabel.textContent = strings.autoSpeakLabel;
  ui.launchToTrayLabel.textContent = strings.launchToTrayLabel;
  ui.monitorAllWindowsLabel.textContent = strings.monitorAllWindowsLabel;
  ui.shortcutSettingsTitle.textContent = strings.shortcutSettingsTitle;
  ui.shortcutSettingsDescription.textContent = strings.shortcutSettingsDescription;
  ui.shortcutShowLabel.textContent = strings.shortcutShowLabel;
  ui.shortcutPauseLabel.textContent = strings.shortcutPauseLabel;
  ui.shortcutStopLabel.textContent = strings.shortcutStopLabel;
  ui.shortcutHideLabel.textContent = strings.shortcutHideLabel;
  ui.remoteRelayTitle.textContent = strings.remoteRelayTitle;
  ui.remoteRelayDescription.textContent = strings.remoteRelayDescription;
  ui.remoteRelayEndpointLabel.textContent = strings.remoteRelayEndpoint;
  ui.remoteRelayCopy.textContent = strings.remoteRelayCopy;
  ui.speechRateLabel.textContent = strings.speechRateLabel;
  ui.openLogs.textContent = strings.diagnosticsOpen;
  ui.speakTest.textContent = strings.speakTest;
  ui.pauseSpeech.textContent = strings.pauseSpeech;
  ui.resumeSpeech.textContent = strings.resumeSpeech;
  ui.stopSpeech.textContent = strings.stopSpeech;
  ui.bridgeTitle.textContent = strings.bridgeTitle;
  ui.monitorTitle.textContent = strings.monitorTitle;
  ui.heroTitle.textContent = strings.heroTitle;
  ui.prompt.placeholder = strings.promptPlaceholder;
  ui.send.textContent = strings.send;
  ui.clear.textContent = strings.clear;
  ui.monitorHelp.title = strings.monitorNote;
  ui.pendingHelp.title = strings.pendingNote;
  ui.sessionMonitorTitle.textContent = sessionMonitor.title;
  ui.sessionMonitorNote.textContent = sessionMonitor.note;
  ui.sessionMonitorUnpin.textContent = sessionMonitor.autoFollow;
  ui.pendingTitle.textContent = strings.pendingTitle;
  ui.playNextPending.textContent = strings.playNextPending;
  ui.clearPending.textContent = strings.clearPending;
  ui.transcriptTitle.textContent = strings.transcriptTitle;
  ui.mode.options[0].text = strings.modeDemo;
  ui.mode.options[1].text = strings.modeCodex;
  ui.activeSessionLabel.textContent = strings.activeSessionLabel;
  ui.pendingSummaryLabel.textContent = strings.pendingSummaryLabel;
  ui.speechSummaryLabel.textContent = strings.speechSummaryLabel;
  ui.activeSessionNote.textContent = sessionMonitor.activeAutoNote;
  ui.pendingSummaryNote.textContent = strings.pendingSummaryNote;
  ui.lightingTitle.textContent = lighting.title;
  ui.lightingDescription.textContent = lighting.description;
  ui.lightingEnabledLabel.textContent = lighting.enabledLabel;
  ui.lightingEndpointLabel.textContent = lighting.endpointLabel;
  ui.lightingCompleteHoldLabel.textContent = lighting.completeHoldLabel;
  ui.lightingErrorAlarmAfterLabel.textContent = lighting.errorAlarmAfterLabel;
  ui.lightingSleepEnabledLabel.textContent = lighting.sleepEnabledLabel;
  ui.lightingSleepAfterLabel.textContent = lighting.sleepAfterLabel;
  ui.lightingRefresh.textContent = lighting.refresh;
    ui.lightingSceneIdleDemo.textContent = zh?"预览":"Preview";
  ui.lightingSceneThinkingDemo.textContent = zh?"预览":"Preview";
  ui.lightingSceneSpeakingDemo.textContent = zh?"预览":"Preview";
  ui.lightingSceneCompleteDemo.textContent = zh?"预览":"Preview";
  ui.lightingSceneErrorDemo.textContent = zh?"预览":"Preview";
  assertElement(document.querySelector<HTMLElement>("#lighting-scene-idle-title"), "lighting-scene-idle-title").textContent =
    lighting.idleTitle;
  assertElement(
    document.querySelector<HTMLElement>("#lighting-scene-thinking-title"),
    "lighting-scene-thinking-title"
  ).textContent = lighting.thinkingTitle;
  assertElement(
    document.querySelector<HTMLElement>("#lighting-scene-speaking-title"),
    "lighting-scene-speaking-title"
  ).textContent = lighting.speakingTitle;
  assertElement(
    document.querySelector<HTMLElement>("#lighting-scene-complete-title"),
    "lighting-scene-complete-title"
  ).textContent = lighting.completeTitle;
  assertElement(
    document.querySelector<HTMLElement>("#lighting-scene-error-title"),
    "lighting-scene-error-title"
  ).textContent = lighting.errorTitle;
  for (const sceneId of LIGHTING_SCENE_IDS) {
    assertElement(
      document.querySelector<HTMLElement>(`#lighting-scene-${sceneId}-color-label`),
      `lighting-scene-${sceneId}-color-label`
    ).textContent = lighting.colorLabel;
    assertElement(
      document.querySelector<HTMLElement>(`#lighting-scene-${sceneId}-effect-label`),
      `lighting-scene-${sceneId}-effect-label`
    ).textContent = lighting.effectLabel;
    assertElement(
      document.querySelector<HTMLElement>(`#lighting-scene-${sceneId}-brightness-label`),
      `lighting-scene-${sceneId}-brightness-label`
    ).textContent = lighting.brightnessLabel;
    assertElement(
      document.querySelector<HTMLElement>(`#lighting-scene-${sceneId}-speed-label`),
      `lighting-scene-${sceneId}-speed-label`
    ).textContent = lighting.speedLabel;
    assertElement(
      document.querySelector<HTMLElement>(`#lighting-scene-${sceneId}-intensity-label`),
      `lighting-scene-${sceneId}-intensity-label`
    ).textContent = lighting.intensityLabel;
  }
  if (!ui.speechSummaryNote.textContent) {
    ui.speechSummaryNote.textContent = strings.speechSummaryNote;
  }
  renderSpeechRateValue();
  renderLightingRangeValues();
  populateLightingEffects(cachedLightingInfo?.effects || LIGHTING_FALLBACK_EFFECTS, currentLightingSettings());
  renderLightingDeviceStatus();
  setSettingsPage(currentSettingsPage);
  renderStreamStatus();
  renderDiagnostics();
  refreshMessageLabels();

  if (cachedBridgeStatus) {
    renderBridgeStatus(cachedBridgeStatus);
  } else {
    ui.pendingCount.textContent = `0 ${strings.pendingCountSuffix}`;
    ui.pendingList.innerHTML = `<div class="pending-item-empty">${strings.pendingEmpty}</div>`;
    ui.sessionMonitorList.innerHTML = `<div class="session-monitor-empty">${sessionMonitor.empty}</div>`;
    ui.sessionMonitorUnpin.disabled = true;
    ui.activeSessionValue.textContent = strings.activeSessionEmpty;
    ui.pendingSummaryValue.textContent = strings.pendingSummaryEmpty;
    ui.speechSummaryValue.textContent = strings.speechSummaryIdleValue;
    setSpeechStatus(strings.speechStatusIdle);
  }
}

async function persistSettings(editedScene?: LightingSceneId): Promise<void> {
  if(!settingsHydrated)return;
  if(settingsPersistTimer!==null){window.clearTimeout(settingsPersistTimer);settingsPersistTimer=null;}
  const scene=editedScene??pendingEditedScene;pendingEditedScene=undefined;
  const sequence=++settingsSaveSequence;
  const result=await voiceStudioApi.saveSettings({
    locale: currentLocale(),
    theme: currentTheme(),
    shortcuts: currentShortcutSettings(),
    mode: ui.mode.value,
    autoSpeak: ui.autoSpeak.checked,
    dotAutoSpeak: ui.dotAutoSpeak.checked,
    subtitleOverlayEnabled: (document.getElementById("subtitle-overlay") as HTMLInputElement).checked,
    launchToTrayOnStartup: ui.launchToTray.checked,
    shortcutsEnabled: ui.shortcutsEnabled.checked,
    monitorAllCodexWindows: ui.monitorAllWindows.checked,
    speechRate: currentSpeechRate(),
    settingsPage: currentSettingsPage,
    lighting: currentLightingSettings()
  },scene);
  if(sequence===settingsSaveSequence&&result.lightingResult&&!result.lightingResult.ok){
    ui.lightingDeviceStatus.textContent=(currentLocale()==="zh-CN"?"配置已保存 · 灯带同步失败：":"Saved · device sync failed: ")+(result.lightingResult.error||"");
  }
}

function schedulePersistSettings(editedScene?:LightingSceneId): void {
  if(editedScene)pendingEditedScene=editedScene;
  if (settingsPersistTimer !== null) {
    window.clearTimeout(settingsPersistTimer);
  }

  settingsPersistTimer = window.setTimeout(() => {
    settingsPersistTimer = null;
    void persistSettings();
  }, 300);
}

async function hydrate(): Promise<void> {
  const [status, saved, diagnostics] = await Promise.all([
    voiceStudioApi.getStatus(),
    voiceStudioApi.loadSettings(),
    voiceStudioApi.getDiagnostics()
  ]);
  cachedDiagnostics = diagnostics;

  ui.locale.value = typeof saved.locale === "string" ? saved.locale : "zh-CN";
  ui.theme.value = saved.theme === "light" || saved.theme === "system" ? saved.theme : "dark";
  applyTheme(currentTheme());
  applyTranslations();
  const remoteRelaySetup = await voiceStudioApi.getRemoteRelaySetup();
  ui.remoteRelayEndpoint.value = remoteRelaySetup.endpoint;
  ui.remoteRelayCopy.disabled = !remoteRelaySetup.command;
  if (!remoteRelaySetup.command) ui.remoteRelayStatus.textContent = ui.locale.value === "zh-CN" ? "默认仅限本机。可信网络中可设置 VOICE_STUDIO_ENABLE_LAN_RELAY=1 后重新启动应用。" : "Loopback only by default. Set VOICE_STUDIO_ENABLE_LAN_RELAY=1 on a trusted network and restart.";
  applySavedShortcutSettings(saved);
  renderRuntimeCards(status);

  if (typeof saved.mode === "string") {
    ui.mode.value = saved.mode;
  }

  ui.dotAutoSpeak.checked = saved.dotAutoSpeak !== false;
  (document.getElementById("subtitle-overlay") as HTMLInputElement).checked=saved.subtitleOverlayEnabled!==false;
  if (typeof saved.autoSpeak === "boolean") {
    ui.autoSpeak.checked = saved.autoSpeak;
  }

  if (typeof saved.launchToTrayOnStartup === "boolean") {
    ui.launchToTray.checked = saved.launchToTrayOnStartup;
  }

  if (typeof saved.shortcutsEnabled === "boolean") {
    ui.shortcutsEnabled.checked = saved.shortcutsEnabled;
  }

  if (typeof saved.monitorAllCodexWindows === "boolean") {
    ui.monitorAllWindows.checked = saved.monitorAllCodexWindows;
  } else {
    ui.monitorAllWindows.checked = true;
  }

  if (typeof saved.speechRate === "number") {
    ui.speechRate.value = String(saved.speechRate);
  }

  applySavedLightingSettings(saved);
  setSettingsPage(saved.settingsPage==="lighting"?"lighting":"general");
  populateLightingEffects(LIGHTING_FALLBACK_EFFECTS, currentLightingSettings());
  settingsHydrated=true;
  renderSpeechRateValue();
  renderLightingRangeValues();
  await refreshBridgeStatus();
  await refreshLightingInfo();
}

function setConversationBusy(busy: boolean): void {
  ui.send.disabled = busy;
  ui.clear.disabled = busy;
}

async function submitPrompt(): Promise<void> {
  if (currentStreamState === "streaming") {
    return;
  }

  const prompt = ui.prompt.value.trim();
  if (!prompt) {
    appendMessage("system", t().missingPrompt);
    ui.prompt.focus();
    return;
  }

  appendMessage("user", prompt);
  ui.prompt.value = "";
  currentStreamState = "streaming";
  setConversationBusy(true);
  renderStreamStatus();

  try {
    const result = await voiceStudioApi.sendPrompt({
      mode: ui.mode.value === "openai-codex" ? "openai-codex" : "demo",
      prompt,
      locale: currentLocale()
    });
    if (!result.ok) {
      throw new Error(t().speechStatusFailed);
    }
  } catch (error) {
    currentStreamState = "error";
    setConversationBusy(false);
    renderStreamStatus();
    appendMessage("system", error instanceof Error ? error.message : t().speechStatusFailed);
  }
}

async function clearConversation(): Promise<void> {
  if (currentStreamState === "streaming") {
    return;
  }

  try {
    await voiceStudioApi.resetConversation(ui.mode.value === "openai-codex" ? "openai-codex" : "demo");
    requestMap.clear();
    ui.transcript.replaceChildren();
    ui.prompt.value = "";
    currentStreamState = "idle";
    setConversationBusy(false);
    renderStreamStatus();
  } catch (error) {
    appendMessage("system", error instanceof Error ? error.message : t().speechStatusFailed);
  }
}

function bindEvents(): void {
  ui.dotAutoSpeak.addEventListener("change", async () => { await persistSettings(); await refreshBridgeStatus(); });
  ui.send.addEventListener("click", () => {
    void submitPrompt();
  });

  ui.prompt.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      void submitPrompt();
    }
  });

  ui.clear.addEventListener("click", () => {
    void clearConversation();
  });

  ui.settingsTabGeneral.addEventListener("click", () => {
    setSettingsPage("general");
    void persistSettings();
  });

  ui.settingsTabLighting.addEventListener("click", () => {
    setSettingsPage("lighting");
    void persistSettings();
    void refreshLightingInfo(false);
  });

  ui.remoteRelayCopy.addEventListener("click", async () => {
    try {
      const setup = await voiceStudioApi.getRemoteRelaySetup();
      if (!setup.command) {
        ui.remoteRelayCopy.disabled = true;
        ui.remoteRelayStatus.textContent = ui.locale.value === "zh-CN" ? "未启用 LAN 转发。" : "LAN forwarding is disabled.";
        return;
      }
      await navigator.clipboard.writeText(setup.command);
      ui.remoteRelayStatus.textContent = t().remoteRelayCopied;
    } catch {
      ui.remoteRelayStatus.textContent = t().remoteRelayCopyFailed;
    }
  });

  ui.playNextPending.addEventListener("click", async () => {
    const result = await voiceStudioApi.playPendingRead();
    if (!result.ok && result.error) {
      appendMessage("system", result.error);
    }
  });

  ui.clearPending.addEventListener("click", () => {
    void voiceStudioApi.clearPendingReads();
  });

  ui.sessionMonitorUnpin.addEventListener("click", async () => {
    const result = await voiceStudioApi.selectMonitorSession(null);
    if (!result.ok && result.error) {
      appendMessage("system", result.error);
    }
  });

  ui.openLogs.addEventListener("click", async () => {
    const result = await voiceStudioApi.openDiagnosticsLogs();
    if (result.ok) {
      appendMessage("system", t().logsOpened);
      return;
    }

    appendMessage("system", `${t().logsOpenFailedPrefix} ${result.error || "unknown error"}`);
  });

  ui.locale.addEventListener("change", async () => {
    applyTranslations();
    renderRuntimeCards(await voiceStudioApi.getStatus());
    await refreshBridgeStatus();
    await refreshLightingInfo();
    await persistSettings();
  });

  ui.theme.addEventListener("change", async () => {
    applyTheme(currentTheme());
    await persistSettings();
  });

  ui.mode.addEventListener("change", () => {
    void persistSettings();
  });

  ui.autoSpeak.addEventListener("change", () => {
    void persistSettings();
  });

  ui.launchToTray.addEventListener("change", () => {
    void persistSettings();
  });

  ui.shortcutsEnabled.addEventListener("change", () => {
    void persistSettings();
  });

  document.getElementById("subtitle-overlay")?.addEventListener("change",()=>void persistSettings());
  for (const shortcutInput of [ui.shortcutShow, ui.shortcutPause, ui.shortcutStop]) {
    shortcutInput.addEventListener("change", () => {
      ui.shortcutHide.value=ui.shortcutShow.value;
      void persistSettings();
    });
  }

  ui.monitorAllWindows.addEventListener("change", async () => {
    await persistSettings();
    await refreshBridgeStatus();
  });

  ui.speechRate.addEventListener("input", () => {
    renderSpeechRateValue();
    schedulePersistSettings();
  });

  for(const kind of ["min","max"] as const){
    const range=document.getElementById("lighting-smart-"+kind);
    range?.addEventListener("input",()=>{renderAIRange(kind);renderLightVisual();schedulePersistSettings()});
    range?.addEventListener("change",()=>void persistSettings());
  }
  document.getElementById("smart-live-badge")?.addEventListener("click",async()=>{
    if(smartRotateBusy||!ui.lightingSmart.checked||!ui.lightingEnabled.checked)return;
    smartRotateBusy=true;renderLightVisual();
    try{
      await persistSettings();
      const result=await voiceStudioApi.rotateSmartLighting();
      await refreshLightingInfo(true);
      if(!result.ok||result.skipped)ui.lightingDeviceStatus.textContent=currentLocale()==="zh-CN"?(result.error?"切换失败："+result.error:"灯带关闭、休眠或报警中，未切换"):(result.error||"Light off, sleeping or alarm active; not switched");
    }finally{smartRotateBusy=false;renderLightVisual();}
  });
  document.addEventListener("pointerdown",e=>{if(!(e.target instanceof Element)||!e.target.closest(".palette-picker"))for(const scene of LIGHTING_SCENE_IDS)openPalette(scene,false)});
  ui.lightingSmart.addEventListener("change",async()=>{await persistSettings();renderLightVisual();await refreshLightingInfo(true);});
  ui.lightingHolidays.addEventListener("change",async()=>{await persistSettings();await refreshLightingInfo(true);});
  ui.lightingEnabled.addEventListener("change", async () => {
    await persistSettings();
    renderLightingDeviceStatus();
  });

  ui.lightingEndpoint.addEventListener("change", async () => {
    await persistSettings();
    await refreshLightingInfo();
  });

  ui.lightingCompleteHold.addEventListener("change", () => {
    void persistSettings();
  });

  ui.lightingErrorAlarmAfter.addEventListener("change", () => {
    void persistSettings();
  });

  ui.lightingSleepEnabled.addEventListener("change", () => {
    void persistSettings();
  });

  ui.lightingSleepAfter.addEventListener("change", () => {
    void persistSettings();
  });

  ui.lightingRefresh.addEventListener("click", async () => {
    await voiceStudioApi.refreshLightingPixels();
    await refreshLightingInfo(false,true);
  });

  ui.lightingSceneIdleDemo.addEventListener("click", () => {
    void previewLightingScene("idle");
  });

  ui.lightingSceneThinkingDemo.addEventListener("click", () => {
    void previewLightingScene("thinking");
  });

  ui.lightingSceneSpeakingDemo.addEventListener("click", () => {
    void previewLightingScene("speaking");
  });

  ui.lightingSceneCompleteDemo.addEventListener("click", () => {
    void previewLightingScene("complete");
  });

  ui.lightingSceneErrorDemo.addEventListener("click", () => {
    void previewLightingScene("error");
  });

  for (const sceneId of LIGHTING_SCENE_IDS) {
    const controls = lightingControls[sceneId];

    bindGroupConfig(sceneId);
    controls.color.addEventListener("input",()=>{
      const c=configFor(sceneId);c.groups[c.index][0]=controls.color.value;
      updateColorConfigVisual(sceneId);schedulePersistSettings(sceneId);
    });
    controls.color.addEventListener("change",()=>{const c=configFor(sceneId);c.groups[c.index][0]=controls.color.value;updateColorConfigVisual(sceneId);void persistSettings(sceneId)});
    controls.effect.addEventListener("change",()=>{
      selectEffect(sceneId,controls.effect.value);renderGroupConfig(sceneId);void persistSettings(sceneId);
    });

    for(const range of [controls.brightness,controls.speed,controls.intensity])range.addEventListener("change",()=>void persistSettings(sceneId));
    controls.brightness.addEventListener("input", () => {
      renderLightingRangeValues();
      schedulePersistSettings(sceneId);
    });

    controls.speed.addEventListener("input", () => {
      renderLightingRangeValues();
      schedulePersistSettings(sceneId);
    });

    controls.intensity.addEventListener("input", () => {
      renderLightingRangeValues();
      schedulePersistSettings(sceneId);
    });
  }

  ui.speakTest.addEventListener("click", () => {
    void speak(t().speakTestText);
  });

  ui.pauseSpeech.addEventListener("click", async () => {
    const result = await voiceStudioApi.pauseSpeech();
    if (!result.ok) {
      setSpeechStatus(result.error || t().speechStatusFailed);
    }
  });

  ui.resumeSpeech.addEventListener("click", async () => {
    const result = await voiceStudioApi.resumeSpeech();
    if (!result.ok) {
      setSpeechStatus(result.error || t().speechStatusFailed);
    }
  });

  ui.stopSpeech.addEventListener("click", () => {
    void voiceStudioApi.stopSpeech();
    setSpeechStatus(t().speechStatusStopped);
  });

  voiceStudioApi.onSpeechStatus((payload) => {
    if (payload.status === "stopped") {
      document.body.dataset.playback = "idle";
      setSpeechStatus(t().speechStatusStopped);
    } else if (payload.status === "paused") {
      document.body.dataset.playback = "paused";
      setSpeechStatus(t().speechStatusPaused);
    } else {
      document.body.dataset.playback = "speaking";
      setSpeechStatus(t().speechStatusResumed);
    }
  });

  voiceStudioApi.onUiVisibility(({visible})=>{document.body.dataset.uiVisible=String(visible);if(visible)void refreshLightingInfo(true);});
  voiceStudioApi.onReading(payload=>window.dispatchEvent(new CustomEvent("voice-studio:reading",{detail:payload})));
  voiceStudioApi.onBridgeStatus((payload) => {
    scheduleBridgeStatusRender(payload);
  });

  voiceStudioApi.onMonitorEvent((payload) => {
    if (payload.type === "spoke") {
      document.body.dataset.playback = "speaking";
      setSpeechStatus(currentLocale()==="zh-CN"?"正在朗读最新答复":"Reading latest answer");
      return;
    }

    const errorMessage = payload.error
      ? `${t().monitorCapturedErrorPrefix} ${payload.error}`
      : t().speechStatusFailed;
    setSpeechStatus(errorMessage);
    appendMessage("system", errorMessage);
  });

  let completionSequence=0;
  const completedIds=new Set<string>();
  function signalCompletion(id:string):void {
    if(!id||completedIds.has(id))return;
    completedIds.add(id);
    if(completedIds.size>128)completedIds.delete(completedIds.values().next().value!);
    document.body.dataset.completion=String(++completionSequence);
  }
  voiceStudioApi.onTaskCompleted(({id})=>signalCompletion(id));
  voiceStudioApi.onConversationEvent((event: ConversationEvent) => {
    if (event.type === "status") {
      currentStreamState = "streaming";
      setConversationBusy(true);
      renderStreamStatus();
      appendMessage("system", event.message);
      requestMap.set(event.requestId, appendMessage("assistant", ""));
      queueBridgeStatusRefresh();
      return;
    }

    if (event.type === "delta") {
      const node = requestMap.get(event.requestId);
      if (node) {
        const current = node.contentNode.textContent || "";
        updateMessageContent(node, `${current}${event.content}`);
      }
      return;
    }

    if (event.type === "complete") {
      signalCompletion(event.requestId);
      const node = requestMap.get(event.requestId);
      if (node) {
        updateMessageContent(node, event.content);
      }
      requestMap.delete(event.requestId);
      currentStreamState = "completed";
      setConversationBusy(false);
      renderStreamStatus();
      if (ui.autoSpeak.checked) {
        void speak(event.content);
      }
      queueBridgeStatusRefresh();
      return;
    }

    requestMap.delete(event.requestId);
    currentStreamState = "error";
    setConversationBusy(false);
    renderStreamStatus();
    appendMessage("system", event.message);
    queueBridgeStatusRefresh();
  });

  voiceStudioApi.onConversationStuck((payload) => {
    currentStreamState = "error";
    renderStreamStatus();
    appendMessage("system", currentLocale() === "zh-CN"
      ? `超过 ${Math.round(payload.timeoutMs / 1000)} 秒没有收到 Codex 响应，已触发重试提醒。`
      : `No Codex response arrived for ${Math.round(payload.timeoutMs / 1000)} seconds. Retry alert is active.`);
    setSpeechStatus(currentLocale() === "zh-CN" ? "语音状态：Codex 可能卡住，请重试" : "Speech: Codex may be stuck; retry");
  });
}

void hydrate();
bindEvents();
// Small, read-only state refresh, only while the window is visible.
const visualPoll=window.setInterval(()=>{if(!document.hidden&&document.body.dataset.uiVisible!=="false"&&ui.lightingEnabled.checked)void refreshLightingInfo(true);},10000);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)void refreshLightingInfo(true);});
window.addEventListener("pagehide",()=>window.clearInterval(visualPoll),{once:true});
