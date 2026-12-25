import type { BrowserWindow } from "electron";
import { normalizeLightingSettings } from "./wled";
import type { WledPixelFrame } from "../shared/wledPixelTypes";

const MAX_RING_PIXELS = 1024;
// WLED emits at most 25fps. At 10fps the dashboard doesn't consume resources
// painting every firmware frame while still showing the movement of the LEDs.
const FRAME_INTERVAL_MS = 100;
const STALE_MS = 5000;

/**
 * WLED live view protocol: 'L', version byte 1, then R/G/B per strip LED.
 * Matrices (version 2) are deliberately not presented as a circular strip.
 */
export function parseWledRingFrame(data: ArrayBuffer | ArrayBufferView): number[] | null {
  const bytes = data instanceof ArrayBuffer
    ? new Uint8Array(data)
    : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  if (bytes.length < 5 || bytes[0] !== 0x4c || bytes[1] !== 1 ||
    (bytes.length - 2) % 3 !== 0 || bytes.length > MAX_RING_PIXELS * 3 + 2) return null;
  return Array.from(bytes.subarray(2));
}

function liveUrl(endpoint: string): string {
  const url = new URL(endpoint);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.pathname = url.pathname.replace(/\/$/, "") + "/ws";
  url.search = "";
  url.hash = "";
  // Credentials and target addresses are never exposed to the renderer.
  url.username = "";
  url.password = "";
  return url.toString();
}

/** Confirm that nobody else holds the controller's sole Peek stream before
 * automatically reclaiming a previously stalled subscription. */
export async function peekCanRecover(endpoint:string):Promise<boolean> {
  try {
    const response=await fetch(`${endpoint}/json/info`,{signal:AbortSignal.timeout(1500)});
    if(!response.ok)return false;
    const payload=await response.json() as {ws?:unknown};
    return payload.ws===0;
  }catch{return false;}
}

export interface WledLivePreview {
  sync(): void;
  /** Explicit user action; do not call from periodic HTTP state polling. */
  refresh(): void;
  dispose(): void;
}

/**
 * Main-process read-only WLED Peek subscription. A hidden/minimised/not yet
 * loaded window has no live socket, retry, or watchdog. WLED supports ONE
 * Peek consumer: if frames cease on an otherwise open connection, don't
 * compete with another WLED UI by continually requesting the stream back.
 * A read-only, backed-off /json/info probe permits automatic recovery when
 * the device reports zero other WebSocket clients (e.g. a scene change stall).
 */
export function attachWledLivePreview(
  window: BrowserWindow,
  readSettings: () => Record<string, unknown>,
  socketFactory: (url: string) => WebSocket = (url) => new WebSocket(url),
  canRecover: (endpoint:string)=>Promise<boolean> = peekCanRecover
): WledLivePreview {
  const contents = window.webContents;
  let ready = false;
  let disposed = false;
  let socket: WebSocket | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let watchdog: ReturnType<typeof setInterval> | null = null;
  let endpoint = "";
  let attempts = 0;
  let stale = false;
  let recoveryChecking = false;
  let epoch = 0;
  let lastFrame = 0;
  let lastSent = -Infinity;
  let on: boolean | undefined;
  let brightness: number | undefined;
  let deviceCount: number | undefined;
  let latest: WledPixelFrame | null = null;

  const visible = () => !disposed && ready && !window.isDestroyed() &&
    !contents.isDestroyed() && window.isVisible() && !window.isMinimized();

  const publish = (frame: WledPixelFrame) => {
    latest = frame;
    if (visible()) contents.send("lighting:pixels", frame);
  };
  const status = (state: WledPixelFrame["status"]) =>
    publish({ status: state, count: 0, pixels: [] });

  const disconnect = () => {
    epoch++;
    recoveryChecking=false;
    if (retry) clearTimeout(retry);
    if (watchdog) clearInterval(watchdog);
    retry = null;
    watchdog = null;
    const old = socket;
    socket = null;
    // Closing relinquishes Peek without globally disabling another client's
    // subscription (which may have taken ownership since we last got a frame).
    try { old?.close(); } catch { /* already disconnected */ }
  };

  const schedule = () => {
    if (retry || recoveryChecking || !endpoint || !visible()) return;
    const delay = Math.min(30000, 3000 * Math.pow(2, Math.min(attempts++, 4)));
    const expectedEpoch=epoch, target=endpoint;
    retry = setTimeout(() => {
      retry = null;
      if (!visible()||endpoint!==target||epoch!==expectedEpoch)return;
      if(!stale){connect();return;}
      // A firmware effect transition can briefly stop sending Peek frames.
      // Never stay offline forever, but don't blindly steal another client's
      // exclusive stream. Exactly one backed-off read-only check is in flight.
      recoveryChecking=true;
      void canRecover(target).catch(()=>false).then(free=>{
        if(epoch!==expectedEpoch||endpoint!==target||!visible())return;
        recoveryChecking=false;
        if(free){stale=false;connect();}
        else schedule();
      });
    }, delay);
  };

  const connect = () => {
    if (socket || !endpoint || !visible() || stale) return;
    status("connecting");
    lastFrame = Date.now();
    lastSent = -Infinity;
    on = undefined;
    brightness = undefined;
    deviceCount = undefined;
    let ws: WebSocket;
    try {
      ws = socketFactory(liveUrl(endpoint));
      ws.binaryType = "arraybuffer";
    } catch {
      status("offline");
      schedule();
      return;
    }
    socket = ws;
    let receivedFrame = false;
    let opened = false;
    ws.onopen = () => {
      if (socket !== ws) return;
      opened = true;
      lastFrame = Date.now();
      // This is the only message sent to the device. It requests read-only
      // per-LED preview and doesn't change an effect, power or brightness.
      ws.send(JSON.stringify({ lv: true }));
    };
    ws.onmessage = ({ data }) => {
      if (socket !== ws || !visible()) return;
      if (typeof data === "string") {
        try {
          const payload = JSON.parse(data);
          const state = payload?.state;
          if (typeof state?.on === "boolean") on = state.on;
          if (typeof state?.bri === "number" && Number.isFinite(state.bri)) {
            brightness = Math.max(0, Math.min(255, Math.round(state.bri)));
          }
          const count = payload?.info?.leds?.count;
          if (typeof count === "number" && Number.isInteger(count) && count > 0) deviceCount = count;
        } catch { /* non-state response */ }
        return;
      }
      if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) return;
      const now = Date.now();
      // Update the liveness marker even for frames that are too early to paint.
      // Validate before doing so, without allocating RGB copies for skipped frames.
      const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) :
        new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
      if (bytes.length < 5 || bytes[0] !== 0x4c || bytes[1] !== 1 ||
        (bytes.length - 2) % 3 !== 0 || bytes.length > MAX_RING_PIXELS * 3 + 2) return;
      lastFrame = now;
      receivedFrame = true;
      attempts = 0;
      if (now - lastSent < FRAME_INTERVAL_MS) return;
      if (latest?.status === "live" && latest.on === on &&
        latest.brightness === brightness && latest.deviceCount === deviceCount &&
        latest.pixels.length === bytes.length - 2 &&
        bytes.subarray(2).every((byte, index) => byte === latest!.pixels[index])) {
        return; // static scenes need zero redundant IPC/canvas updates
      }
      const pixels = parseWledRingFrame(bytes);
      if (!pixels) return;
      lastSent = now;
      publish({ status: "live", pixels, count: pixels.length / 3, on, brightness, deviceCount });
    };
    const lost = () => {
      if (socket !== ws) return;
      disconnect();
      status("offline");
      // An already-open Peek connection might have been replaced by another
      // client, so guard automatic recovery even when the socket closed.
      stale=opened||receivedFrame;
      schedule();
    };
    ws.onerror = lost;
    ws.onclose = lost;
    watchdog = setInterval(() => {
      if (socket !== ws || Date.now() - lastFrame < STALE_MS) return;
      disconnect();
      status("offline");
      // An open connection which no longer supplies valid frames may be held
      // by another Peek client or a matrix. Don't fight it for ownership.
      stale=opened||receivedFrame;
      schedule();
    }, 1000);
  };

  const sync = () => {
    if (!visible()) {
      disconnect();
      endpoint = "";
      latest = null;
      attempts = 0;
      stale = false;
      return;
    }
    const settings = normalizeLightingSettings(readSettings());
    const target = settings.enabled ? settings.endpoint : "";
    if (target === endpoint) {
      // did-finish-load can happen again after a renderer reload; relay the
      // last frame without creating a second connection.
      if (latest) contents.send("lighting:pixels", latest);
      else if (!target) status("disabled");
      if(stale)schedule();
      return;
    }
    disconnect();
    endpoint = target;
    latest = null;
    attempts = 0;
    stale = false;
    if (target) connect();
    else status("disabled");
  };

  const refresh = () => {
    if (!visible() || (socket && !stale)) { sync(); return; }
    // An explicit Refresh may reclaim a stopped preview. Normal sync/polling
    // never clears stale ownership or competes with another Peek client.
    disconnect();
    endpoint = "";
    latest = null;
    attempts = 0;
    stale = false;
    sync();
  };

  const loaded = () => { ready = true; sync(); };
  const loading = (navigation:{isMainFrame:boolean;isSameDocument:boolean}) => {
    // Electron's generic did-start-loading is also emitted by subframes/
    // resources (e.g. the distortion renderer captures a reading text box).
    // Such work does not reload the dashboard or emit did-finish-load. Only
    // a genuine new top-level document invalidates this subscriber.
    if(navigation.isMainFrame&&!navigation.isSameDocument){ready=false;sync();}
  };
  const dispose = () => {
    disposed = true;
    disconnect();
    latest = null;
    if (!contents.isDestroyed()) {
      contents.removeListener("did-finish-load", loaded);
      contents.removeListener("did-start-navigation", loading);
    }
    if (!window.isDestroyed()) {
      window.removeListener("show", sync);
      window.removeListener("hide", sync);
      window.removeListener("minimize", sync);
      window.removeListener("restore", sync);
      window.removeListener("closed", dispose);
    }
  };
  contents.on("did-finish-load", loaded);
  contents.on("did-start-navigation", loading);
  window.on("show", sync);
  window.on("hide", sync);
  window.on("minimize", sync);
  window.on("restore", sync);
  window.once("closed", dispose);
  // Also supports attaching after an already-loaded main window.
  if (!contents.isLoading() && contents.getURL()) loaded();
  return { sync, refresh, dispose };
}
