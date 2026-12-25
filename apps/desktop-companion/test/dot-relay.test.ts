import { describe, expect, it } from "vitest";
import { isTrustedDotRequest, matchesDotToken, normalizeDotReply } from "../src/main/dotRelay";

const now = Date.now();
const reply = { source: "dot", role: "assistant", final: true, messageId: "m1", roomId: "private-room", text: "这是一条测试答复。", timestamp: new Date(now).toISOString() };
describe("Dot local reply relay", () => {
  it("accepts only finalized assistant messages on a dedicated session", () => {
    expect(normalizeDotReply(reply, now)).toMatchObject({ source: "dot_reply", sessionTitle: "Dot", text: reply.text });
    expect(normalizeDotReply({ ...reply, role: "user" }, now)).toBeNull();
    expect(normalizeDotReply({ ...reply, final: false }, now)).toBeNull();
    expect(normalizeDotReply({ ...reply, messageId: "" }, now)).toBeNull();
    expect(normalizeDotReply({ ...reply, timestamp: new Date(now - 20 * 60_000).toISOString() }, now)).toBeNull();
    expect(normalizeDotReply({ ...reply, text: " " }, now)).toBeNull();
    expect(normalizeDotReply({ ...reply, text: "x".repeat(32_001) }, now)).toBeNull();
  });
  it("deduplicates the message identity rather than identical text across replies", () => {
    expect(normalizeDotReply(reply, now)?.dedupeKey).toBe(normalizeDotReply(reply, now)?.dedupeKey);
    expect(normalizeDotReply({ ...reply, messageId: "m2" }, now)?.dedupeKey).not.toBe(normalizeDotReply(reply, now)?.dedupeKey);
    expect(normalizeDotReply({ ...reply, roomId: "another-room" }, now)?.sessionKey).not.toBe(normalizeDotReply(reply, now)?.sessionKey);
  });
  it("preserves the entire delivered transcript rather than a summary", () => {
    const fullText = "第一段，保留完整内容。\n\n第二段，也必须朗读。\n最后一段，不遗漏。";
    expect(normalizeDotReply({ ...reply, text: fullText }, now)?.text).toBe(fullText);
  });
  it("rejects cross-origin and non-local clients and invalid credentials", () => {
    expect(isTrustedDotRequest("127.0.0.1", undefined)).toBe(true);
    expect(isTrustedDotRequest("::1", undefined)).toBe(true);
    expect(isTrustedDotRequest("192.0.2.25", undefined)).toBe(false);
    expect(isTrustedDotRequest("127.0.0.1", "https://example.com")).toBe(false);
    expect(matchesDotToken("secret", "Bearer secret")).toBe(true);
    expect(matchesDotToken("secret", "Bearer wrong")).toBe(false);
    expect(matchesDotToken("secret", undefined)).toBe(false);
  });
});
