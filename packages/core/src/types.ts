export type AdapterMode = "demo" | "openai-codex";
export type Locale = "zh-CN" | "en-US";

export interface ChatRequest {
  mode: AdapterMode;
  prompt: string;
  locale: Locale;
}

export interface AdapterAvailability {
  mode: AdapterMode;
  label: string;
  available: boolean;
  details: string;
}

export interface BridgeStatus {
  activeOfficialThreadId: string | null;
  experimentalAllWindowsMonitor: SessionMonitorStatus;
  preferredMonitorSessionId: string | null;
  preferredMonitorSessionTitle: string | null;
  pinnedMonitorSessionId: string | null;
  pinnedMonitorSessionTitle: string | null;
  isSpeechActive: boolean;
  isSpeechPaused?: boolean;
  lightingVisual?: {color:string;brightness:number;effect:string;on:boolean;connection:"confirmed"|"acknowledged"|"offline"|"disabled";scene:string;smart:boolean;label:string|null;holiday:string|null};
  dotRelay?: { enabled: boolean; available: boolean; lastReceivedAt: string | null };
  monitoredSessions: MonitorSessionItem[];
  pendingReads: PendingReadItem[];
}

export interface SessionMonitorStatus {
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

export interface PendingReadItem {
  id: string;
  sessionId: string | null;
  sessionTitle: string | null;
  preview: string;
  timestamp: string | null;
}

export interface MonitorSessionItem {
  sessionKey: string;
  sessionId: string | null;
  sessionTitle: string | null;
  latestPreview: string;
  latestTimestamp: string | null;
  hasPending: boolean;
  isPreferred: boolean;
  isPinned: boolean;
}

export type ConversationEvent =
  | {
      type: "status";
      requestId: string;
      message: string;
    }
  | {
      type: "delta";
      requestId: string;
      content: string;
    }
  | {
      type: "complete";
      requestId: string;
      content: string;
    }
  | {
      type: "error";
      requestId: string;
      message: string;
    };
