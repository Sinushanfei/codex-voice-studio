import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Thread, ThreadEvent } from "@openai/codex-sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  getOfficialCodexBridgeStatus,
  resetOfficialCodexThread,
  runOfficialCodexTurnWithSdk
} from "../src/codexSdkAdapter";
import type { ChatRequest, ConversationEvent } from "../src/types";

const stateDirectoryVariable = "CODEX_VOICE_STUDIO_STATE_DIR";
const smokeIsolationVariable = "VOICE_STUDIO_TEST_ISOLATION";
const smokeModelVariable = "VOICE_STUDIO_TEST_CODEX_MODEL";
const request: ChatRequest = { mode: "openai-codex", prompt: "hello", locale: "en-US" };

function makeThread(eventsOrError: unknown[] | Error): Thread {
  return {
    runStreamed: vi.fn(async () => {
      if (eventsOrError instanceof Error) {
        throw eventsOrError;
      }
      const stream = async function* () {
        for (const event of eventsOrError) {
          yield event as ThreadEvent;
        }
      };
      return { events: stream() };
    })
  } as unknown as Thread;
}

function makeSdk(options: {
  startThread: ReturnType<typeof vi.fn>;
  resumeThread: ReturnType<typeof vi.fn>;
}): never {
  const FakeCodex = class {
    startThread = options.startThread;
    resumeThread = options.resumeThread;
  };
  return FakeCodex as never;
}

describe("official Codex SDK adapter with a fake SDK", () => {
  let stateDirectory = "";
  let previousStateDirectory: string | undefined;
  let previousSmokeIsolation: string | undefined;
  let previousSmokeModel: string | undefined;

  beforeEach(() => {
    previousStateDirectory = process.env[stateDirectoryVariable];
    previousSmokeIsolation = process.env[smokeIsolationVariable];
    previousSmokeModel = process.env[smokeModelVariable];
    stateDirectory = mkdtempSync(join(tmpdir(), "codex-sdk-adapter-test-"));
    process.env[stateDirectoryVariable] = stateDirectory;
    delete process.env[smokeIsolationVariable];
    delete process.env[smokeModelVariable];
  });

  afterEach(() => {
    if (previousStateDirectory === undefined) {
      delete process.env[stateDirectoryVariable];
    } else {
      process.env[stateDirectoryVariable] = previousStateDirectory;
    }
    if (previousSmokeIsolation === undefined) {
      delete process.env[smokeIsolationVariable];
    } else {
      process.env[smokeIsolationVariable] = previousSmokeIsolation;
    }
    if (previousSmokeModel === undefined) {
      delete process.env[smokeModelVariable];
    } else {
      process.env[smokeModelVariable] = previousSmokeModel;
    }
    rmSync(stateDirectory, { recursive: true, force: true });
  });

  it("packaged prompt mode explicitly supplies the user-selected CLI to the SDK", async () => {
    const priorRequired = process.env.VOICE_STUDIO_EXTERNAL_CODEX_REQUIRED;
    const priorBinary = process.env.OPENAI_CODEX_BINARY;
    const binary = join(stateDirectory, "codex");
    try {
      process.env.VOICE_STUDIO_EXTERNAL_CODEX_REQUIRED = "1";
      process.env.OPENAI_CODEX_BINARY = binary;
      const constructor = vi.fn();
      class FakeCodex {
        constructor(options: unknown) { constructor(options); }
        startThread() { return makeThread([{ type: "item.completed", item: { type: "agent_message", text: "Done" } }]); }
      }
      await runOfficialCodexTurnWithSdk(FakeCodex as never, request, "packed", () => undefined);
      expect(constructor).toHaveBeenCalledWith({ codexPathOverride: binary });
      delete process.env.OPENAI_CODEX_BINARY;
      const emitted: ConversationEvent[] = [];
      await runOfficialCodexTurnWithSdk(FakeCodex as never, request, "missing", event => emitted.push(event));
      expect(constructor).toHaveBeenCalledTimes(1);
      expect(emitted[0]).toMatchObject({type: "error"});
    } finally {
      if (priorRequired === undefined) delete process.env.VOICE_STUDIO_EXTERNAL_CODEX_REQUIRED; else process.env.VOICE_STUDIO_EXTERNAL_CODEX_REQUIRED = priorRequired;
      if (priorBinary === undefined) delete process.env.OPENAI_CODEX_BINARY; else process.env.OPENAI_CODEX_BINARY = priorBinary;
    }
  });
  it("starts a thread, emits streamed events, and saves its thread id", async () => {
    const thread = makeThread([
      { type: "thread.started", thread_id: "thread-new" },
      { type: "item.updated", item: { type: "agent_message", text: "Hello" } },
      { type: "item.updated", item: { type: "agent_message", text: "Hello Codex" } },
      { type: "item.completed", item: { type: "agent_message", text: "Hello Codex" } }
    ]);
    const startThread = vi.fn(() => thread);
    const resumeThread = vi.fn();
    const events: ConversationEvent[] = [];

    await runOfficialCodexTurnWithSdk(makeSdk({ startThread, resumeThread }), request, "request-1", (event) => events.push(event));

    expect(startThread).toHaveBeenCalledWith({ sandboxMode: "read-only", skipGitRepoCheck: true, approvalPolicy: "never" });
    expect(resumeThread).not.toHaveBeenCalled();
    expect(events.filter((event) => event.type === "delta").map((event) => event.type === "delta" && event.content)).toEqual(["Hello", " Codex"]);
    expect(events.at(-1)).toMatchObject({ type: "complete", content: "Hello Codex" });
    expect(getOfficialCodexBridgeStatus().activeOfficialThreadId).toBe("thread-new");
    expect(JSON.parse(readFileSync(join(stateDirectory, "bridge-state.json"), "utf8"))).toEqual({ openaiCodexThreadId: "thread-new" });
  });

  it("uses a temporary model override only in isolated integration tests", async () => {
    process.env[smokeIsolationVariable] = "1";
    process.env[smokeModelVariable] = "gpt-6.1-sol";
    const thread = makeThread([{ type: "item.completed", item: { type: "agent_message", text: "Done" } }]);
    const startThread = vi.fn(() => thread);
    const resumeThread = vi.fn();

    await runOfficialCodexTurnWithSdk(makeSdk({ startThread, resumeThread }), request, "request-test-model", () => undefined);

    expect(startThread).toHaveBeenCalledWith({
      sandboxMode: "read-only",
      skipGitRepoCheck: true,
      approvalPolicy: "never",
      model: "gpt-6.1-sol"
    });
  });

  it("resumes the saved thread on the next turn", async () => {
    const firstThread = makeThread([
      { type: "thread.started", thread_id: "thread-saved" },
      { type: "item.completed", item: { type: "agent_message", text: "First" } }
    ]);
    const resumedThread = makeThread([
      { type: "thread.started", thread_id: "thread-saved" },
      { type: "item.completed", item: { type: "agent_message", text: "Second" } }
    ]);
    const startThread = vi.fn(() => firstThread);
    const resumeThread = vi.fn(() => resumedThread);
    const FakeSdk = makeSdk({ startThread, resumeThread });

    await runOfficialCodexTurnWithSdk(FakeSdk, request, "request-1", () => undefined);
    const events: ConversationEvent[] = [];
    await runOfficialCodexTurnWithSdk(FakeSdk, request, "request-2", (event) => events.push(event));

    expect(startThread).toHaveBeenCalledTimes(1);
    expect(resumeThread).toHaveBeenCalledWith("thread-saved", { sandboxMode: "read-only", skipGitRepoCheck: true, approvalPolicy: "never" });
    expect(events.some((event) => event.type === "status" && event.message.includes("Resuming"))).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "complete", content: "Second" });
  });

  it("falls back to a new thread when resuming the saved thread throws", async () => {
    const startThread = vi.fn(() => makeThread([
      { type: "thread.started", thread_id: "thread-recovered" },
      { type: "item.completed", item: { type: "agent_message", text: "Recovered" } }
    ]));
    const resumeThread = vi.fn(() => makeThread(new Error("old thread unavailable")));
    const FakeSdk = makeSdk({ startThread, resumeThread });

    await runOfficialCodexTurnWithSdk(makeSdk({
      startThread: vi.fn(() => makeThread([{ type: "thread.started", thread_id: "thread-old" }, { type: "item.completed", item: { type: "agent_message", text: "Old" } }])),
      resumeThread: vi.fn()
    }), request, "request-1", () => undefined);
    const events: ConversationEvent[] = [];
    await runOfficialCodexTurnWithSdk(FakeSdk, request, "request-2", (event) => events.push(event));

    expect(resumeThread).toHaveBeenCalledWith("thread-old", expect.any(Object));
    expect(startThread).toHaveBeenCalledTimes(1);
    expect(events.some((event) => event.type === "status" && event.message.includes("new thread"))).toBe(true);
    expect(events.at(-1)).toMatchObject({ type: "complete", content: "Recovered" });
    expect(getOfficialCodexBridgeStatus().activeOfficialThreadId).toBe("thread-recovered");
  });

  it("surfaces failed-turn events without marking a reply complete", async () => {
    const thread = makeThread([{ type: "turn.failed", error: { message: "Codex request failed" } }]);
    const events: ConversationEvent[] = [];
    const FakeSdk = makeSdk({ startThread: vi.fn(() => thread), resumeThread: vi.fn() });

    await runOfficialCodexTurnWithSdk(FakeSdk, request, "request-1", (event) => events.push(event));

    expect(events.at(-1)).toMatchObject({ type: "error", message: "Codex request failed" });
    expect(events.some((event) => event.type === "complete")).toBe(false);
  });

  it("resets the saved thread id", async () => {
    const FakeSdk = makeSdk({
      startThread: vi.fn(() => makeThread([
        { type: "thread.started", thread_id: "thread-to-reset" },
        { type: "item.completed", item: { type: "agent_message", text: "Done" } }
      ])),
      resumeThread: vi.fn()
    });
    await runOfficialCodexTurnWithSdk(FakeSdk, request, "request-1", () => undefined);

    resetOfficialCodexThread();
    expect(getOfficialCodexBridgeStatus().activeOfficialThreadId).toBeNull();
  });
});
