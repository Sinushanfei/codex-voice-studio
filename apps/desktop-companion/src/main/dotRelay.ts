import { createHash, timingSafeEqual } from "node:crypto";
import { normalizeTone } from "./smartLighting";
import type { SessionMonitorReply } from "@codex-voice-studio/core";

export const DOT_MAX_TEXT = 32_000;
const MAX_AGE_MS = 15 * 60 * 1000;
const ID_PATTERN = /^[A-Za-z0-9_.:~/-]{1,400}$/u;

export function isTrustedDotRequest(remoteAddress: string | undefined, origin: string | undefined): boolean {
  return !origin && (remoteAddress === "127.0.0.1" || remoteAddress === "::1" || remoteAddress === "::ffff:127.0.0.1");
}

export function matchesDotToken(expected: string, received: string | undefined): boolean {
  if (!received || !received.startsWith("Bearer ")) return false;
  const actual = received.slice(7);
  const a = Buffer.from(expected);
  const b = Buffer.from(actual);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Explicit, user-visible, completed Dot replies only. No private app files or APIs. */
export function normalizeDotReply(value: unknown, now = Date.now()): SessionMonitorReply | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const event = value as Record<string, unknown>;
  if (event.source !== "dot" || event.role !== "assistant" || event.final !== true) return null;
  if (typeof event.messageId !== "string" || !ID_PATTERN.test(event.messageId)) return null;
  if (typeof event.text !== "string" || event.text.length > DOT_MAX_TEXT || !event.text.trim()) return null;
  const roomId = typeof event.roomId === "string" && ID_PATTERN.test(event.roomId) ? event.roomId : "personal";
  if (typeof event.timestamp !== "string") return null;
  const timestamp = Date.parse(event.timestamp);
  if (!Number.isFinite(timestamp) || timestamp < now - MAX_AGE_MS || timestamp > now + 60_000) return null;
  const roomKey = createHash("sha256").update(roomId).digest("hex").slice(0, 24);
  const messageKey = createHash("sha256").update(roomId + "\0" + event.messageId).digest("hex");
  return {
    dedupeKey: "dot:" + messageKey,
    filePath: "dot://local/" + roomKey,
    sessionId: "dot",
    sessionKey: "dot:" + roomKey,
    sessionTitle: "Dot",
    hostId: "dot-local",
    turnId: null,
    source: "dot_reply",
    ...(normalizeTone(event.lightingTone) ? { lightingTone: normalizeTone(event.lightingTone)! } : {}),
    text: event.text.trim(),
    timestamp: new Date(timestamp).toISOString()
  };
}
