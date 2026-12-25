import { mkdtemp, mkdir, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  CodexSessionMonitor,
  extractRemoteLogReply,
  extractSessionMonitorReply,
  isWithinSessionHistoryWindow,
  SESSION_HISTORY_WINDOW_MS
} from "../src/sessionMonitor";

const recentTimestamp = (secondsAgo = 30) =>
  new Date(Date.now() - secondsAgo * 1000).toISOString();

describe("extractSessionMonitorReply", () => {
  it("extracts the final assistant text from task_complete events", () => {
    const reply = extractSessionMonitorReply(
      JSON.stringify({
        timestamp: "2026-07-03T07:00:00.000Z",
        type: "event_msg",
        payload: {
          type: "task_complete",
          turn_id: "turn-123",
          last_agent_message: "Final answer from Codex"
        }
      }),
      "C:/temp/rollout-2026-07-03T12-00-00-11111111-2222-3333-4444-555555555555.jsonl"
    );

    expect(reply).toMatchObject({
      dedupeKey: "turn-123",
      turnId: "turn-123",
      source: "task_complete",
      text: "Final answer from Codex",
      sessionId: "11111111-2222-3333-4444-555555555555"
    });
  });

  it("ignores non-final session events", () => {
    const reply = extractSessionMonitorReply(
      JSON.stringify({
        timestamp: "2026-07-03T07:00:00.000Z",
        type: "event_msg",
        payload: {
          type: "agent_message",
          message: "Commentary update"
        }
      }),
      "C:/temp/example.jsonl"
    );

    expect(reply).toBeNull();
  });

  it("extracts assistant messages from Codex response item events", () => {
    const reply = extractSessionMonitorReply(
      JSON.stringify({
        timestamp: "2026-07-03T07:01:00.000Z",
        type: "response_item",
        payload: {
          type: "message",
          id: "msg-123",
          role: "assistant",
          content: [{ type: "output_text", text: "Remote-shaped assistant reply" }]
        }
      }),
      "/tmp/rollout-2026-07-03T12-00-00-11111111-2222-3333-4444-555555555555.jsonl"
    );

    expect(reply).toMatchObject({
      dedupeKey: "msg-123",
      source: "assistant_message",
      text: "Remote-shaped assistant reply"
    });
  });

  it("normalizes a remote work-window log into the shared playback shape", () => {
    const reply = extractRemoteLogReply(
      {
        type: "item.completed",
        item: {
          type: "agent_message",
          id: "remote-msg-1",
          text: "Answer from the remote work window"
        }
      },
      {
        sessionKey: "remote-control:env_test:thread-1",
        sessionTitle: "Remote build",
        hostId: "remote-control:env_test"
      }
    );

    expect(reply).toMatchObject({
      dedupeKey: "remote-msg-1",
      sessionKey: "remote-control:env_test:thread-1",
      sessionTitle: "Remote build",
      hostId: "remote-control:env_test",
      source: "remote_log",
      text: "Answer from the remote work window"
    });
  });
});

describe("session history window", () => {
  it("keeps replies from the last 14 days and rejects older ones", () => {
    const now = Date.now();
    expect(isWithinSessionHistoryWindow(new Date(now - SESSION_HISTORY_WINDOW_MS + 1000).toISOString(), now)).toBe(true);
    expect(isWithinSessionHistoryWindow(new Date(now - SESSION_HISTORY_WINDOW_MS - 1000).toISOString(), now)).toBe(false);
    expect(isWithinSessionHistoryWindow(null, now)).toBe(false);
  });
});

describe("CodexSessionMonitor", () => {
  let sandboxDir = "";

  afterEach(async () => {
    // The temp directory is unique per test run, so there is nothing we need to clean up eagerly.
    sandboxDir = "";
  });

  it("starts a local session watch with a polling fallback, detects a new final reply, and stops cleanly", async () => {
    sandboxDir = await mkdtemp(join(tmpdir(), "codex-session-monitor-watch-"));
    const sessionDir = join(sandboxDir, "2026", "07", "03");
    await mkdir(sessionDir, { recursive: true });
    const sessionFile = join(
      sessionDir,
      "rollout-2026-07-03T12-45-00-11111111-2222-3333-4444-555555555555.jsonl"
    );
    await writeFile(sessionFile, "", "utf8");

    const spokenReplies: string[] = [];
    const monitor = new CodexSessionMonitor({
      rootDir: sandboxDir,
      pollIntervalMs: 500,
      onReply: async (reply) => {
        spokenReplies.push(reply.text);
        return { ok: true };
      }
    });

    try {
      await monitor.start();
      expect(monitor.getStatus()).toMatchObject({ enabled: true, available: true, watchedSessionCount: 1 });

      await writeFile(
        sessionFile,
        `${JSON.stringify({
          timestamp: recentTimestamp(1),
          type: "event_msg",
          payload: { type: "task_complete", turn_id: "watch-turn", last_agent_message: "Watched final reply" }
        })}\n`,
        "utf8"
      );

      const deadline = Date.now() + 8000;
      while (spokenReplies.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }

      expect(spokenReplies).toEqual(["Watched final reply"]);
    } finally {
      monitor.stop();
    }

    expect(monitor.getStatus().enabled).toBe(false);
  });

  it("detects each final reply once even across repeated scans", async () => {
    sandboxDir = await mkdtemp(join(tmpdir(), "codex-session-monitor-"));
    const sessionDir = join(sandboxDir, "2026", "07", "03");
    await mkdir(sessionDir, { recursive: true });

    const sessionFile = join(
      sessionDir,
      "rollout-2026-07-03T12-00-00-11111111-2222-3333-4444-555555555555.jsonl"
    );

    await writeFile(
      sessionFile,
      [
        JSON.stringify({
          timestamp: recentTimestamp(90),
          type: "event_msg",
          payload: {
            type: "task_started",
            turn_id: "turn-1"
          }
        }),
        JSON.stringify({
          timestamp: recentTimestamp(80),
          type: "event_msg",
          payload: {
            type: "task_complete",
            turn_id: "turn-1",
            last_agent_message: "First final answer"
          }
        }),
        ""
      ].join("\n"),
      "utf8"
    );

    const spokenReplies: string[] = [];
    const monitor = new CodexSessionMonitor({
      rootDir: sandboxDir,
      onReply: async (reply) => {
        spokenReplies.push(reply.text);
        return { ok: true };
      }
    });

    await monitor.scanNow();
    await monitor.scanNow();

    await writeFile(
      sessionFile,
      [
        JSON.stringify({
          timestamp: recentTimestamp(90),
          type: "event_msg",
          payload: {
            type: "task_started",
            turn_id: "turn-1"
          }
        }),
        JSON.stringify({
          timestamp: recentTimestamp(80),
          type: "event_msg",
          payload: {
            type: "task_complete",
            turn_id: "turn-1",
            last_agent_message: "First final answer"
          }
        }),
        JSON.stringify({
          timestamp: recentTimestamp(20),
          type: "event_msg",
          payload: {
            type: "task_complete",
            turn_id: "turn-2",
            last_agent_message: "Second final answer"
          }
        }),
        ""
      ].join("\n"),
      "utf8"
    );

    await monitor.scanNow();

    expect(spokenReplies).toEqual(["First final answer", "Second final answer"]);
    expect(monitor.getStatus()).toMatchObject({
      available: true,
      watchedSessionCount: 1,
      lastSpokenSessionId: "11111111-2222-3333-4444-555555555555",
      lastSpokenPreview: "Second final answer"
    });
  });

  it("starts from the current file end so historical replies are not replayed after restart", async () => {
    sandboxDir = await mkdtemp(join(tmpdir(), "codex-session-monitor-prime-"));
    const sessionDir = join(sandboxDir, "2026", "07", "03");
    await mkdir(sessionDir, { recursive: true });

    const sessionFile = join(
      sessionDir,
      "rollout-2026-07-03T12-30-00-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee.jsonl"
    );

    await writeFile(
      sessionFile,
      [
        JSON.stringify({
          timestamp: recentTimestamp(60),
          type: "event_msg",
          payload: {
            type: "task_complete",
            turn_id: "turn-old",
            last_agent_message: "Old answer"
          }
        }),
        ""
      ].join("\n"),
      "utf8"
    );

    const spokenReplies: string[] = [];
    const monitor = new CodexSessionMonitor({
      rootDir: sandboxDir,
      onReply: async (reply) => {
        spokenReplies.push(reply.text);
        return { ok: true };
      }
    });

    await monitor.start();

    expect(spokenReplies).toEqual([]);

    await writeFile(
      sessionFile,
      [
        JSON.stringify({
          timestamp: recentTimestamp(60),
          type: "event_msg",
          payload: {
            type: "task_complete",
            turn_id: "turn-old",
            last_agent_message: "Old answer"
          }
        }),
        JSON.stringify({
          timestamp: recentTimestamp(10),
          type: "event_msg",
          payload: {
            type: "task_complete",
            turn_id: "turn-new",
            last_agent_message: "Fresh answer"
          }
        }),
        ""
      ].join("\n"),
      "utf8"
    );

    await monitor.scanNow();

    expect(spokenReplies).toEqual(["Fresh answer"]);
    monitor.stop();
  });

  it("ignores old replies and files outside the 14-day window", async () => {
    sandboxDir = await mkdtemp(join(tmpdir(), "codex-session-monitor-retention-"));
    const sessionDir = join(sandboxDir, "2026", "07", "03");
    await mkdir(sessionDir, { recursive: true });
    const sessionFile = join(
      sessionDir,
      "rollout-2026-07-03T12-00-00-11111111-2222-3333-4444-555555555555.jsonl"
    );
    const oldTimestamp = new Date(Date.now() - SESSION_HISTORY_WINDOW_MS - 60_000).toISOString();
    await writeFile(
      sessionFile,
      `${JSON.stringify({
        timestamp: oldTimestamp,
        type: "event_msg",
        payload: { type: "task_complete", turn_id: "old-turn", last_agent_message: "Old answer" }
      })}\n`,
      "utf8"
    );

    const spokenReplies: string[] = [];
    const monitor = new CodexSessionMonitor({
      rootDir: sandboxDir,
      onReply: async (reply) => {
        spokenReplies.push(reply.text);
        return { ok: true };
      }
    });

    await monitor.scanNow();
    expect(spokenReplies).toEqual([]);

    const oldFileTime = new Date(Date.now() - SESSION_HISTORY_WINDOW_MS - 60_000);
    await utimes(sessionFile, oldFileTime, oldFileTime);
    await monitor.scanNow();
    expect(monitor.getStatus().watchedSessionCount).toBe(0);
    expect(spokenReplies).toEqual([]);
  });
});

describe("UTF-8 partial writes", () => {
  it("preserves a multibyte reply across append boundaries", async () => {
    const root = await mkdtemp(join(tmpdir(), "session-utf8-"));
    const path = join(root, "rollout-2026-07-03T12-00-00-11111111-2222-3333-4444-555555555555.jsonl");
    await writeFile(path, "");
    const spoken: string[] = [];
    const monitor = new CodexSessionMonitor({ rootDir: root, pollIntervalMs: 60_000, onReply: reply => { spoken.push(reply.text); return { ok: true }; } });
    try {
      await monitor.start();
      const text = "中文测试，语音正常。🎙️";
      const raw = Buffer.from(JSON.stringify({ timestamp: recentTimestamp(), type: "event_msg", payload: { type: "task_complete", turn_id: "utf8-1", last_agent_message: text } }) + "\n");
      const split = raw.indexOf(Buffer.from("中")) + 1;
      await writeFile(path, raw.subarray(0, split));
      await monitor.scanNow();
      expect(spoken).toEqual([]);
      await writeFile(path, raw, { flag: "w" });
      await monitor.scanNow();
      expect(spoken).toEqual([text]);
    } finally { monitor.stop(); }
  });
});
