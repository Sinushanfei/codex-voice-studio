import { contextBridge, ipcRenderer } from "electron";

import type {
  AdapterAvailability,
  BridgeStatus,
  ChatRequest,
  ConversationEvent
} from "@codex-voice-studio/core";

const voiceStudioApi = {
  platform: process.platform,
  getStatus(): Promise<AdapterAvailability[]> {
    return ipcRenderer.invoke("status:get");
  },
  getBridgeStatus(): Promise<BridgeStatus> {
    return ipcRenderer.invoke("bridge-status:get");
  },
  loadSettings(): Promise<Record<string, unknown>> {
    return ipcRenderer.invoke("settings:load");
  },
  saveSettings(settings: Record<string, unknown>, editedScene?: string): Promise<{ ok: boolean; lightingResult?: {ok:boolean;skipped?:boolean;error?:string} }> {
    return ipcRenderer.invoke("settings:save", settings, editedScene);
  },
  getRemoteRelaySetup(): Promise<{ endpoint: string; command: string }> {
    return ipcRenderer.invoke("remote-relay:setup:get");
  },
  sendPrompt(request: ChatRequest): Promise<{ ok: boolean }> {
    return ipcRenderer.invoke("conversation:send", request);
  },
  resetConversation(mode?: string): Promise<{ ok: boolean }> {
    return ipcRenderer.invoke("conversation:reset", mode);
  },
  speakText(
    text: string,
    locale: string,
    rate: number
  ): Promise<{ ok: boolean; backend: string; error?: string }> {
    return ipcRenderer.invoke("speech:speak", { text, locale, rate });
  },
  stopSpeech(): Promise<{ ok: boolean }> {
    return ipcRenderer.invoke("speech:stop");
  },
  pauseSpeech(): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke("speech:pause");
  },
  resumeSpeech(): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke("speech:resume");
  },
  playPendingRead(pendingId?: string): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke("pending:play", pendingId);
  },
  clearPendingReads(): Promise<{ ok: boolean }> {
    return ipcRenderer.invoke("pending:clear");
  },
  selectMonitorSession(sessionKey: string | null): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke("monitor:select-session", sessionKey);
  },
  replayLatestMonitorSession(sessionKey: string): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke("monitor:replay-latest", sessionKey);
  },
  getDiagnostics(): Promise<{
    version: string;
    startedAt: string;
    logDirectory: string;
    logPath: string;
    recentEntries: string[];
  }> {
    return ipcRenderer.invoke("diagnostics:get");
  },
  openDiagnosticsLogs(): Promise<{ ok: boolean; path?: string; error?: string }> {
    return ipcRenderer.invoke("diagnostics:open-logs");
  },
  syncLightingPixels():Promise<{ok:boolean}>{return ipcRenderer.invoke("lighting:sync-pixels");},
  refreshLightingPixels():Promise<{ok:boolean}>{return ipcRenderer.invoke("lighting:refresh-pixels");},
  getLightingInfo(options?:{full?:boolean;force?:boolean}): Promise<{
    available: boolean;
    enabled: boolean;
    endpoint: string;
    deviceName: string | null;
    effects:string[];
    palettes?:string[];
    palettePreviews?:Record<string,Array<string|[number,number,number,number]>>;
    effectDetails?:{id:number;name:string;colors:number;palette:boolean;sliders?:{key:string;label:string;min:number;max:number;defaultValue?:number}[];toggles?:{key:string;label:string;defaultValue?:boolean}[]}[];
    currentState: "idle" | "thinking" | "speaking" | "complete" | "error";
    visual?: {color:string;colors?:string[];palette?:string;brightness:number;effect:string;on:boolean;connection:string;scene:string;smart:boolean;label:string|null;holiday:string|null};
    error?: string;
  }> {
    return ipcRenderer.invoke("lighting:get-info",options);
  },
  rotateSmartLighting():Promise<{ok:boolean;skipped?:boolean;error?:string}>{return ipcRenderer.invoke("lighting:rotate-smart");},
  previewLightingScene(
    sceneId: "idle" | "thinking" | "speaking" | "complete" | "error"
  ): Promise<{ ok: boolean; error?: string }> {
    return ipcRenderer.invoke("lighting:preview", sceneId);
  },
  onTaskCompleted(callback: (payload: { id: string }) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: { id: string }) => callback(payload);
    ipcRenderer.on("monitor:completed", listener);
    return () => ipcRenderer.removeListener("monitor:completed", listener);
  },
  onConversationEvent(callback: (event: ConversationEvent) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: ConversationEvent) => {
      callback(payload);
    };

    ipcRenderer.on("conversation:event", listener);

    return () => {
      ipcRenderer.removeListener("conversation:event", listener);
    };
  },
  onConversationStuck(callback: (payload: { timeoutMs: number }) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: { timeoutMs: number }) => {
      callback(payload);
    };

    ipcRenderer.on("conversation:stuck", listener);

    return () => {
      ipcRenderer.removeListener("conversation:stuck", listener);
    };
  },
  onReading(callback: (payload: { id: string; text: string; active: boolean; sessionKey?: string }) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: { id: string; text: string; active: boolean; sessionKey?: string }) => callback(payload);
    ipcRenderer.on("speech:reading", listener);
    return () => ipcRenderer.removeListener("speech:reading", listener);
  },
  onSpeechStatus(callback: (payload: { status: "paused" | "resumed" | "stopped" }) => void): () => void {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: { status: "paused" | "resumed" | "stopped" }
    ) => {
      callback(payload);
    };

    ipcRenderer.on("speech:status", listener);

    return () => {
      ipcRenderer.removeListener("speech:status", listener);
    };
  },
  onLightingPixels(callback: (payload: {status:"live"|"connecting"|"offline"|"disabled";pixels:number[];count:number}) => void): () => void {
    const listener=(_event: Electron.IpcRendererEvent,payload: {status:"live"|"connecting"|"offline"|"disabled";pixels:number[];count:number})=>callback(payload);
    ipcRenderer.on("lighting:pixels",listener);
    return ()=>ipcRenderer.removeListener("lighting:pixels",listener);
  },
  onUiVisibility(callback:(payload:{visible:boolean})=>void):()=>void {
    const listener=(_event:Electron.IpcRendererEvent,payload:{visible:boolean})=>callback(payload);
    ipcRenderer.on("ui:visibility",listener);
    return ()=>ipcRenderer.removeListener("ui:visibility",listener);
  },
  onBridgeStatus(callback: (payload: BridgeStatus) => void): () => void {
    const listener = (_event: Electron.IpcRendererEvent, payload: BridgeStatus) => {
      callback(payload);
    };

    ipcRenderer.on("bridge:status", listener);

    return () => {
      ipcRenderer.removeListener("bridge:status", listener);
    };
  },
  onMonitorEvent(
    callback: (payload: {
      type: "spoke" | "error";
      sessionId: string | null;
      preview: string;
      backend?: string;
      error?: string;
    }) => void
  ): () => void {
    const listener = (
      _event: Electron.IpcRendererEvent,
      payload: {
        type: "spoke" | "error";
        sessionId: string | null;
        preview: string;
        backend?: string;
        error?: string;
      }
    ) => {
      callback(payload);
    };

    ipcRenderer.on("monitor:event", listener);

    return () => {
      ipcRenderer.removeListener("monitor:event", listener);
    };
  }
};

if (process.env.VOICE_STUDIO_TEST_ISOLATION === "1") {
  Object.assign(voiceStudioApi, {
    seedSmokeMonitorReplies(): Promise<BridgeStatus> {
      return ipcRenderer.invoke("smoke:seed-session-replies");
    }
  });
}

contextBridge.exposeInMainWorld("voiceStudio", voiceStudioApi);
