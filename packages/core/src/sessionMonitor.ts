import { createHash } from "node:crypto";
import { existsSync, watch, type FSWatcher } from "node:fs";
import { open, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";

import type { SessionMonitorStatus } from "./types";

interface JsonRecord {
  [key: string]: unknown;
}

interface SessionFileState {
  offset: number;
  remainder: Buffer;
}

export interface SessionMonitorReply {
  dedupeKey: string;
  filePath: string;
  sessionId: string | null;
  sessionKey?: string;
  sessionTitle?: string | null;
  hostId?: string | null;
  turnId: string | null;
  source: "task_complete" | "assistant_message" | "remote_log" | "dot_reply";
  lightingTone?: string;
  text: string;
  timestamp: string | null;
}

export interface SessionMonitorReplyResult {
  ok: boolean;
  error?: string;
}

export interface SessionMonitorOptions {
  rootDir?: string;
  pollIntervalMs?: number;
  maxSessionFiles?: number;
  onReply: (reply: SessionMonitorReply) => Promise<SessionMonitorReplyResult> | SessionMonitorReplyResult;
  onStatusChange?: (status: SessionMonitorStatus) => void;
}

// File events provide prompt detection; this interval is only a safety net for
// platforms/filesystems that drop watcher events.
const DEFAULT_POLL_INTERVAL_MS = 15000;
const DEFAULT_MAX_SESSION_FILES = 12;
export const SESSION_HISTORY_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_REMEMBERED_REPLIES = 256;
const MAX_TRACKED_FILES = 24;
const WATCH_DEBOUNCE_MS = 250;

export function defaultCodexSessionsRoot(): string {
  return join(homedir(), ".codex", "sessions");
}

export function isWithinSessionHistoryWindow(
  timestamp: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!timestamp) {
    return false;
  }

  const timestampMs = Date.parse(timestamp);
  return Number.isFinite(timestampMs) && timestampMs >= nowMs - SESSION_HISTORY_WINDOW_MS && timestampMs <= nowMs + 5 * 60 * 1000;
}

export function createDefaultSessionMonitorStatus(
  rootPath = defaultCodexSessionsRoot()
): SessionMonitorStatus {
  return {
    enabled: false,
    available: existsSync(rootPath),
    rootPath,
    watchedSessionCount: 0,
    lastSpokenSessionId: null,
    lastSpokenPreview: null,
    lastSpokenAt: null,
    lastError: null
  };
}

export function extractSessionMonitorReply(
  line: string,
  filePath: string
): SessionMonitorReply | null {
  const trimmed = line.trim();

  if (!trimmed) {
    return null;
  }

  let entry: JsonRecord;

  try {
    entry = JSON.parse(trimmed) as JsonRecord;
  } catch {
    return null;
  }

  if (entry.type !== "event_msg" && entry.type !== "response_item") {
    return null;
  }

  const payload = asRecord(entry.payload);
  if (!payload) {
    return null;
  }

  const extracted = extractAssistantText(entry, payload);
  if (!extracted) {
    return null;
  }

  const { text, source } = extracted;
  if (!text) {
    return null;
  }

  const turnId = firstString(payload.turn_id, entry.turn_id, payload.id);
  const sessionId = extractSessionIdFromPath(filePath);
  const eventId = firstString(payload.id, entry.id, payload.item_id);
  const dedupeSeed = eventId || turnId || `${sessionId || basename(filePath)}:${hashText(text)}`;

  return {
    dedupeKey: dedupeSeed,
    filePath,
    sessionId,
    turnId,
    source,
    text,
    timestamp: typeof entry.timestamp === "string" ? entry.timestamp : null
  };
}

/**
 * Normalizes a final assistant message delivered by a remote work window.
 * The desktop app does not expose a stable remote-window file path, so the
 * caller supplies a logical session key and the same playback queue can be
 * reused for local and remote replies.
 */
export function extractRemoteLogReply(
  payload: unknown,
  options: {
    sessionId?: string | null;
    sessionKey?: string | null;
    sessionTitle?: string | null;
    hostId?: string | null;
    turnId?: string | null;
    timestamp?: string | null;
  } = {}
): SessionMonitorReply | null {
  const record = asRecord(payload);
  if (!record) {
    return null;
  }

  const extracted = extractAssistantText(record, asRecord(record.payload) || record);
  const text = extracted?.text || firstString(
    record.text,
    record.message,
    record.output,
    record.error,
    record.error_message,
    record.errorMessage
  );
  if (!text?.trim()) {
    return null;
  }

  const sessionId = options.sessionId || firstString(record.sessionId, record.threadId);
  const sessionKey = options.sessionKey || firstString(record.sessionKey, record.threadKey);
  const turnId = options.turnId || firstString(record.turnId, record.turn_id);
  const hostId = options.hostId || firstString(record.hostId, record.host_id);
  const item = asRecord(record.item);
  const dedupeSeed = firstString(record.dedupeKey, record.eventId, record.id, item?.id) ||
    turnId || `${sessionKey || sessionId || hostId || "remote"}:${hashText(text)}`;

  return {
    dedupeKey: dedupeSeed,
    filePath: `remote://${hostId || "unknown"}/${sessionKey || sessionId || "session"}`,
    sessionId,
    sessionKey: sessionKey || sessionId || undefined,
    sessionTitle: options.sessionTitle || firstString(record.sessionTitle, record.title) || null,
    hostId: hostId || null,
    turnId,
    source: "remote_log",
    text: text.trim(),
    timestamp: options.timestamp || firstString(record.timestamp, record.createdAt, record.created_at) || new Date().toISOString()
  };
}

export class CodexSessionMonitor {
  private readonly rootDir: string;
  private readonly pollIntervalMs: number;
  private readonly maxSessionFiles: number;
  private readonly onReply: SessionMonitorOptions["onReply"];
  private readonly onStatusChange?: SessionMonitorOptions["onStatusChange"];
  private readonly fileStates = new Map<string, SessionFileState>();
  private readonly seenReplyKeys = new Set<string>();
  private readonly seenReplyOrder: string[] = [];
  private readonly status: SessionMonitorStatus;
  private hasPrimedCurrentFiles = false;
  private timer: NodeJS.Timeout | null = null;
  private watcher: FSWatcher | null = null;
  private watchDebounceTimer: NodeJS.Timeout | null = null;
  private isScanning = false;
  private scanRequestedWhileBusy = false;
  private lastPublishedStatusSignature = "";

  public constructor(options: SessionMonitorOptions) {
    this.rootDir = options.rootDir || defaultCodexSessionsRoot();
    this.pollIntervalMs = options.pollIntervalMs || DEFAULT_POLL_INTERVAL_MS;
    this.maxSessionFiles = options.maxSessionFiles || DEFAULT_MAX_SESSION_FILES;
    this.onReply = options.onReply;
    this.onStatusChange = options.onStatusChange;
    this.status = createDefaultSessionMonitorStatus(this.rootDir);
  }

  public getStatus(): SessionMonitorStatus {
    return { ...this.status };
  }

  public async start(): Promise<void> {
    if (this.timer || this.watcher) {
      this.status.enabled = true;
      this.publishStatus();
      return;
    }

    this.status.enabled = true;
    this.publishStatus();

    try {
      if (!this.hasPrimedCurrentFiles) {
        await this.primeFromCurrentFiles();
        this.hasPrimedCurrentFiles = true;
      }

      await this.scanNow();
    } catch (error) {
      this.status.available = false;
      this.status.watchedSessionCount = 0;
      this.status.lastError = error instanceof Error ? error.message : "Failed to start session monitoring.";
      this.publishStatus();
    }

    this.timer = setInterval(() => {
      void this.scanNow();
    }, this.pollIntervalMs);
    this.startWatcherIfAvailable();
  }

  public stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    if (this.watchDebounceTimer) {
      clearTimeout(this.watchDebounceTimer);
      this.watchDebounceTimer = null;
    }

    this.watcher?.close();
    this.watcher = null;

    this.status.enabled = false;
    this.publishStatus();
  }

  private async primeFromCurrentFiles(): Promise<void> {
    const recentFiles = await this.listRecentSessionFiles();
    this.status.available = true;
    this.status.watchedSessionCount = recentFiles.length;
    this.status.lastError = null;
    this.trimTrackedFiles(recentFiles);

    for (const filePath of recentFiles) {
      const fileStat = await stat(filePath);
      this.fileStates.set(filePath, {
        offset: fileStat.size,
        remainder: Buffer.alloc(0)
      });
    }

    this.publishStatus();
  }

  public async scanNow(): Promise<void> {
    if (this.isScanning) {
      this.scanRequestedWhileBusy = true;
      return;
    }

    this.isScanning = true;

    try {
      const recentFiles = await this.listRecentSessionFiles();
      this.status.available = true;
      this.status.watchedSessionCount = recentFiles.length;
      this.status.lastError = null;
      this.trimTrackedFiles(recentFiles);

      for (const filePath of recentFiles) {
        await this.processFile(filePath);
      }
    } catch (error) {
      this.status.available = false;
      this.status.watchedSessionCount = 0;
      this.status.lastError =
        error instanceof Error ? error.message : "Failed to scan local Codex session files.";
    } finally {
      this.isScanning = false;
      this.publishStatus();

      if (this.scanRequestedWhileBusy) {
        this.scanRequestedWhileBusy = false;
        this.scheduleScan();
      }
    }
  }

  private startWatcherIfAvailable(): void {
    if (this.watcher || !existsSync(this.rootDir)) {
      return;
    }

    try {
      this.watcher = watch(this.rootDir, { recursive: true }, () => {
        this.scheduleScan();
      });
      this.watcher.on("error", () => {
        this.watcher?.close();
        this.watcher = null;
      });
    } catch {
      // The fallback timer remains active when recursive watching is unavailable.
      this.watcher = null;
    }
  }

  private scheduleScan(): void {
    if (this.watchDebounceTimer) {
      clearTimeout(this.watchDebounceTimer);
    }

    this.watchDebounceTimer = setTimeout(() => {
      this.watchDebounceTimer = null;
      void this.scanNow();
    }, WATCH_DEBOUNCE_MS);
  }

  private async listRecentSessionFiles(): Promise<string[]> {
    if (!existsSync(this.rootDir)) {
      throw new Error(`Codex session directory was not found at ${this.rootDir}.`);
    }

    const files = await walkJsonlFiles(this.rootDir);
    const stats = await Promise.all(
      files.map(async (filePath) => ({
        filePath,
        mtimeMs: (await stat(filePath)).mtimeMs
      }))
    );
    const cutoffMs = Date.now() - SESSION_HISTORY_WINDOW_MS;

    return stats
      .filter((entry) => entry.mtimeMs >= cutoffMs)
      .sort((left, right) => right.mtimeMs - left.mtimeMs)
      .slice(0, this.maxSessionFiles)
      .map((entry) => entry.filePath);
  }

  private trimTrackedFiles(recentFiles: string[]): void {
    const keep = new Set(recentFiles.slice(0, MAX_TRACKED_FILES));

    for (const filePath of this.fileStates.keys()) {
      if (!keep.has(filePath)) {
        this.fileStates.delete(filePath);
      }
    }
  }

  private async processFile(filePath: string): Promise<void> {
    const fileStat = await stat(filePath);
    const previous = this.fileStates.get(filePath) || { offset: 0, remainder: Buffer.alloc(0) };
    let nextOffset = previous.offset;
    let remainder = previous.remainder;

    if (fileStat.size < previous.offset) {
      nextOffset = 0;
      remainder = Buffer.alloc(0);
    }

    if (fileStat.size === nextOffset) {
      this.fileStates.set(filePath, { offset: nextOffset, remainder });
      return;
    }

    const handle = await open(filePath, "r");

    try {
      const CHUNK_BYTES = 256 * 1024;
      while (nextOffset < fileStat.size) {
        const buffer = Buffer.allocUnsafe(Math.min(CHUNK_BYTES, fileStat.size - nextOffset));
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, nextOffset);
        if (!bytesRead) break;
        nextOffset += bytesRead;
        // Split on byte boundaries before decoding, so a partial Chinese/emoji
        // character at the end of a write is not replaced with U+FFFD.
        const content = Buffer.concat([remainder, buffer.subarray(0, bytesRead)]);
        let lineStart = 0;
        for (let newline = content.indexOf(10, lineStart); newline !== -1; newline = content.indexOf(10, lineStart)) {
          const line = content.subarray(lineStart, newline).toString("utf8");
          lineStart = newline + 1;
          const reply = extractSessionMonitorReply(line, filePath);
          if (!reply || !isWithinSessionHistoryWindow(reply.timestamp)) continue;
          const key = `${reply.sessionId || filePath}:${reply.dedupeKey}`;
          if (this.seenReplyKeys.has(key)) continue;
          this.rememberReplyKey(key);
          const result = await this.onReply(reply);
          if (result.ok) {
            this.status.lastSpokenSessionId = reply.sessionId;
            this.status.lastSpokenPreview = buildPreview(reply.text);
            this.status.lastSpokenAt = reply.timestamp || new Date().toISOString();
            this.status.lastError = null;
          } else {
            this.status.lastError = result.error || "Speech playback failed for the detected reply.";
          }
        }
        // Copy just the incomplete line, not the full preceding buffered chunk.
        remainder = Buffer.from(content.subarray(lineStart));
      }
    } finally {
      await handle.close();
      this.fileStates.set(filePath, { offset: nextOffset, remainder });
    }
  }

  private rememberReplyKey(key: string): void {
    this.seenReplyKeys.add(key);
    this.seenReplyOrder.push(key);

    if (this.seenReplyOrder.length <= MAX_REMEMBERED_REPLIES) {
      return;
    }

    const evicted = this.seenReplyOrder.shift();
    if (evicted) {
      this.seenReplyKeys.delete(evicted);
    }
  }

  private publishStatus(): void {
    const nextStatus = this.getStatus();
    const signature = JSON.stringify(nextStatus);
    if (signature === this.lastPublishedStatusSignature) {
      return;
    }

    this.lastPublishedStatusSignature = signature;
    this.onStatusChange?.(nextStatus);
  }
}

function asRecord(value: unknown): JsonRecord | null {
  if (!value || typeof value !== "object") {
    return null;
  }

  return value as JsonRecord;
}

function firstString(...values: unknown[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return null;
}

function extractAssistantText(entry: JsonRecord, payload: JsonRecord):
  | { text: string; source: "task_complete" | "assistant_message" }
  | null {
  if (/error|failure|failed/i.test(firstString(payload.type, entry.type) || "")) {
    const text = firstString(
      payload.message,
      payload.error,
      payload.error_message,
      payload.errorMessage,
      payload.output,
      payload.text,
      entry.message,
      entry.error
    );
    return text ? { text, source: "assistant_message" } : null;
  }

  if (payload.type === "task_complete") {
    const text = firstString(payload.last_agent_message);
    return text ? { text, source: "task_complete" } : null;
  }

  const role = firstString(payload.role, payload.item_role);
  const item = asRecord(payload.item) || (entry.type === "item.completed" ? asRecord(entry.item) : null);
  const itemType = firstString(item?.type, payload.item_type);
  if (
    (payload.type === "item_completed" || entry.type === "item.completed") &&
    item &&
    (!itemType || /agent.?message/i.test(itemType))
  ) {
    const text = extractContentText(item.content) || firstString(item.text, item.message);
    return text ? { text, source: "assistant_message" } : null;
  }

  if (entry.type === "response_item" && role === "assistant" && payload.type === "message") {
    const text = extractContentText(payload.content) || firstString(payload.text);
    return text ? { text, source: "assistant_message" } : null;
  }

  return null;
}

function extractContentText(value: unknown): string | null {
  if (typeof value === "string") {
    return value.trim() || null;
  }

  if (!Array.isArray(value)) {
    return null;
  }

  const parts = value
    .map((item) => {
      const record = asRecord(item);
      return record ? firstString(record.text, record.output_text, record.content) : null;
    })
    .filter((part): part is string => Boolean(part));

  return parts.join("\n").trim() || null;
}

async function walkJsonlFiles(rootDir: string): Promise<string[]> {
  const results: string[] = [];
  const pending = [rootDir];

  while (pending.length > 0) {
    const currentDir = pending.pop();
    if (!currentDir) {
      continue;
    }

    const entries = await readdir(currentDir, { withFileTypes: true });

    for (const entry of entries) {
      const fullPath = join(currentDir, entry.name);

      if (entry.isDirectory()) {
        pending.push(fullPath);
        continue;
      }

      if (entry.isFile() && entry.name.endsWith(".jsonl")) {
        results.push(fullPath);
      }
    }
  }

  return results;
}

function extractSessionIdFromPath(filePath: string): string | null {
  const base = basename(filePath, ".jsonl");
  const match = base.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
  return match ? match[1] : null;
}

function hashText(value: string): string {
  return createHash("sha1").update(value).digest("hex");
}

function buildPreview(value: string): string {
  return value.replace(/\s+/g, " ").trim().slice(0, 96);
}
