import { BrowserWindow, screen } from "electron";
import { join } from "node:path";

import type { SubtitleFrame } from "../shared/subtitleFrame";

/** A separate, lazy window with no input/focus ownership or persistent content. */
export class SubtitleOverlay {
  private window: BrowserWindow | null = null;
  private readingId: string | null = null;
  private enabled = false;
  private paused = false;
  private preparedText = "";
  private end = 0;
  private frame: SubtitleFrame | null = null;
  private ready = false;
  private textDelivered = false;
  private speechSmokeStats: { updates: number; positiveLength: boolean; windowShown: boolean } | null = null;

  async prepare(id: string, text: string, enabled: boolean): Promise<void> {
    this.close();
    this.readingId = id;
    this.preparedText = text;
    this.enabled = enabled;
    this.paused = false;
    this.end = 0;
    if (!enabled) return;

    try {
      const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      const width = Math.max(240, Math.min(790, workArea.width - 48));
      const height = 144;
      const window = new BrowserWindow({
        x: workArea.x + Math.round((workArea.width - width) / 2),
        // Keep the overlay directly below the current display’s menu bar.
        y: workArea.y + 12,
        width, height,
        title: "Voice Studio Subtitles",
        transparent: true, backgroundColor: "#00000000", frame: false,
        resizable: false, movable: false, maximizable: false, minimizable: false,
        fullscreenable: false, focusable: false, skipTaskbar: true, hasShadow: false,
        alwaysOnTop: true, show: false,
        webPreferences: {
          preload: join(__dirname, "..", "preload", "subtitlePreload.js"),
          sandbox: true, contextIsolation: true, nodeIntegration: false,
          backgroundThrottling: true
        }
      });
      this.window = window;
      this.ready = false;
      this.textDelivered = false;
      window.setIgnoreMouseEvents(true);
      window.setAlwaysOnTop(true, "floating");
      window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
      window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
      window.webContents.on("will-navigate", event => event.preventDefault());
      window.on("closed", () => {
        if (this.window === window) {
          this.window = null;
          this.ready = false;
        }
      });
      await window.loadFile(join(__dirname, "..", "renderer", "subtitle.html"));
      if (this.window === window && !window.isDestroyed() && this.readingId === id) {
        this.ready = true;
        this.deliver();
      }
    } catch {
      // Subtitles are optional. A window/compositor problem must never prevent speech.
      if (this.readingId === id) this.dropWindow();
    }
  }

  word(id: string, start: number, length: number): void {
    if (id !== this.readingId || !this.enabled || !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(length) || start < 0 || length <= 0 || start + length > this.preparedText.length) return;
    const end = start + length;
    if (end <= this.end) return;
    this.end = end;
    // Native offsets are UTF-16 positions in the exact string given to the
    // synthesizer. Send the string once; subsequent events carry only offsets.
    this.frame = { start, end, active: !this.paused };
    if (this.speechSmokeStats) {
      this.speechSmokeStats.updates += 1;
      this.speechSmokeStats.positiveLength ||= end > start;
    }
    this.deliver();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (this.frame) this.frame = { ...this.frame, active: !paused };
    if (paused && this.window && !this.window.isDestroyed()) this.window.hide();
    else this.deliver();
  }

  private deliver(): void {
    const window = this.window;
    const frame = this.frame;
    if (!window || window.isDestroyed() || !this.ready || !frame || this.paused) return;
    window.webContents.send("subtitle:frame", this.textDelivered ? frame : { ...frame, text: this.preparedText });
    this.textDelivered = true;
    if (!window.isVisible()) window.showInactive();
    if (this.speechSmokeStats) this.speechSmokeStats.windowShown ||= window.isVisible();
  }

  finish(id: string, completed: boolean): void {
    if (id !== this.readingId) return;
    // Natural ending: punctuation after the last spoken word can be displayed only
    // once the synthesizer has confirmed completion.
    if (completed && this.frame && !this.paused) {
      const tail = this.preparedText.slice(this.end);
      if (tail && !/[\p{L}\p{N}]/u.test(tail)) {
        this.frame = { ...this.frame, end: this.preparedText.length };
        this.deliver();
      }
    }
    this.close();
  }

  private dropWindow(): void {
    const window = this.window;
    this.window = null;
    this.ready = false;
    this.textDelivered = false;
    if (window && !window.isDestroyed()) window.destroy();
  }

  close(): void {
    this.dropWindow();
    this.readingId = null;
    this.preparedText = "";
    this.frame = null;
    this.ready = false;
    this.paused = false;
    this.enabled = false;
    this.end = 0;
  }

  beginSmokeProbe(): void {
    this.speechSmokeStats = { updates: 0, positiveLength: false, windowShown: false };
  }

  probeResult(): { updates: number; positiveLength: boolean; windowShown: boolean; released: boolean } {
    return { ...(this.speechSmokeStats ?? { updates: 0, positiveLength: false, windowShown: false }), released: this.window === null };
  }

  async inspectSmoke(): Promise<Record<string, unknown> | null> {
    const window = this.window;
    if (!window || window.isDestroyed() || !this.ready) return null;
    const bounds = window.getBounds();
    const { workArea } = screen.getDisplayMatching(bounds);
    // BrowserWindow readiness precedes React's first rendered frame. Poll the
    // actual caption DOM only after its nodes exist; getComputedStyle(null)
    // would otherwise abort the isolated speech smoke during startup.
    const dom = await window.webContents.executeJavaScript(`(() => {
      if (![".subtitle-past", ".subtitle-current", ".subtitle-future", ".subtitle-text"].every(selector => document.querySelector(selector))) return null;
      return ({
      text: ((document.querySelector(".subtitle-past")?.textContent || "") + (document.querySelector(".subtitle-current")?.textContent || "")),
      previewLength: document.querySelector(".subtitle-future")?.textContent?.length || 0,
      currentColor: getComputedStyle(document.querySelector(".subtitle-current")).color,
      pastColor: getComputedStyle(document.querySelector(".subtitle-past")).color,
      futureColor: getComputedStyle(document.querySelector(".subtitle-future")).color,
      lineHeight: parseFloat(getComputedStyle(document.querySelector(".subtitle-text")).lineHeight),
      glowRendered: Boolean(document.querySelector("canvas")),
      transparent: getComputedStyle(document.body).backgroundColor === "rgba(0, 0, 0, 0)",
      veilBackground: document.querySelector(".subtitle-veil") ? getComputedStyle(document.querySelector(".subtitle-veil")).backgroundColor : null,
      topFade: document.querySelector(".subtitle-text")?.hasAttribute("data-overflow-top") ?? false,
      mask: document.querySelector(".subtitle-text") ? getComputedStyle(document.querySelector(".subtitle-text")).maskImage : null,
      contentScrollTop: document.querySelector(".subtitle-text")?.scrollTop ?? 0,
      contentHeight: document.querySelector(".subtitle-text")?.clientHeight ?? 0,
      contentScrollHeight: document.querySelector(".subtitle-text")?.scrollHeight ?? 0
    }); })()`);
    if (!dom) return null;
    const topGap = bounds.y - workArea.y;
    const horizontalCenterOffset = Math.abs((bounds.x + bounds.width / 2) - (workArea.x + workArea.width / 2));
    return { ...dom, topGap, horizontalCenterOffset, topCentered: topGap === 12 && horizontalCenterOffset <= 1,
      visible: window.isVisible(), focused: window.isFocused(), alwaysOnTop: window.isAlwaysOnTop() };
  }
}
