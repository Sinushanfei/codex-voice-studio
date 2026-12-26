import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import type { Thread, ThreadEvent, ThreadOptions } from "@openai/codex-sdk";

import { getExternalCodexBinary } from "./runtime";
import type { ChatRequest, ConversationEvent, Locale } from "./types";

type CodexSdkModule = typeof import("@openai/codex-sdk");

interface BridgeState {
  openaiCodexThreadId?: string;
}

const loadCodexSdkModule = new Function(
  "specifier",
  "return import(specifier);"
) as (specifier: string) => Promise<CodexSdkModule>;

function bridgeStatePath(): string {
  const configuredDir = process.env.CODEX_VOICE_STUDIO_STATE_DIR;
  const dir = configuredDir || join(homedir(), ".codex-voice-studio");
  mkdirSync(dir, { recursive: true });
  return join(dir, "bridge-state.json");
}

function loadBridgeState(): BridgeState {
  try {
    return JSON.parse(readFileSync(bridgeStatePath(), "utf8")) as BridgeState;
  } catch {
    return {};
  }
}

function saveBridgeState(state: BridgeState): void {
  writeFileSync(bridgeStatePath(), JSON.stringify(state, null, 2), "utf8");
}

function getSavedThreadId(): string | null {
  return loadBridgeState().openaiCodexThreadId || null;
}

function saveThreadId(threadId: string | null): void {
  const nextState = loadBridgeState();

  if (threadId) {
    nextState.openaiCodexThreadId = threadId;
  } else {
    delete nextState.openaiCodexThreadId;
  }

  saveBridgeState(nextState);
}

function localizedText(
  locale: Locale,
  zhCN: string,
  enUS: string
): string {
  return locale === "zh-CN" ? zhCN : enUS;
}

function startStatus(locale: Locale): string {
  return localizedText(
    locale,
    "官方 Codex SDK 适配器已启动，正在请求新的答复。",
    "The official Codex SDK adapter is running and requesting a new answer."
  );
}

function resumeStatus(locale: Locale): string {
  return localizedText(
    locale,
    "正在恢复上一次的官方 Codex 线程，并继续这段会话。",
    "Resuming the previous official Codex thread and continuing the conversation."
  );
}

function threadReadyStatus(locale: Locale): string {
  return localizedText(
    locale,
    "官方 Codex 线程已就绪。",
    "The official Codex thread is ready."
  );
}

function resumeFallbackStatus(locale: Locale): string {
  return localizedText(
    locale,
    "旧的官方 Codex 线程恢复失败，已自动切换为新线程。",
    "Resuming the previous official Codex thread failed, so a new thread was started automatically."
  );
}

function noResponseError(locale: Locale): string {
  return localizedText(
    locale,
    "官方 Codex 线程已完成，但没有返回可朗读的答复文本。",
    "The official Codex thread completed without a readable assistant response."
  );
}

function threadOptions(): ThreadOptions {
  const smokeTestModel =
    process.env.VOICE_STUDIO_TEST_ISOLATION === "1"
      ? process.env.VOICE_STUDIO_TEST_CODEX_MODEL
      : undefined;
  return {
    sandboxMode: "read-only",
    skipGitRepoCheck: true,
    approvalPolicy: "never",
    ...(smokeTestModel ? { model: smokeTestModel } : {})
  };
}

function appendStatus(
  emit: (event: ConversationEvent) => void,
  requestId: string,
  message: string
): void {
  emit({
    type: "status",
    requestId,
    message
  });
}

async function streamThread(
  thread: Thread,
  request: ChatRequest,
  requestId: string,
  emit: (event: ConversationEvent) => void
): Promise<boolean> {
  const { events } = await thread.runStreamed(request.prompt);
  let latestAssistantText = "";
  let emittedComplete = false;

  for await (const event of events) {
    if (event.type === "thread.started") {
      saveThreadId(event.thread_id);
      appendStatus(emit, requestId, threadReadyStatus(request.locale));
      continue;
    }

    if (event.type === "item.updated" && event.item.type === "agent_message") {
      const nextText = event.item.text;

      if (nextText.startsWith(latestAssistantText)) {
        const delta = nextText.slice(latestAssistantText.length);
        if (delta) {
          emit({
            type: "delta",
            requestId,
            content: delta
          });
        }
      } else if (nextText !== latestAssistantText) {
        emit({
          type: "delta",
          requestId,
          content: nextText
        });
      }

      latestAssistantText = nextText;
      continue;
    }

    if (event.type === "item.completed" && event.item.type === "agent_message") {
      latestAssistantText = event.item.text;
      emit({
        type: "complete",
        requestId,
        content: latestAssistantText
      });
      emittedComplete = true;
      continue;
    }

    if (event.type === "turn.failed") {
      emit({
        type: "error",
        requestId,
        message: event.error.message
      });
      return true;
    }

    if (event.type === "error") {
      emit({
        type: "error",
        requestId,
        message: event.message
      });
      return true;
    }
  }

  if (!emittedComplete && latestAssistantText.trim()) {
    emit({
      type: "complete",
      requestId,
      content: latestAssistantText
    });
    return true;
  }

  if (!emittedComplete) {
    emit({
      type: "error",
      requestId,
      message: noResponseError(request.locale)
    });
    return true;
  }

  return true;
}

export async function runOfficialCodexTurn(
  request: ChatRequest,
  requestId: string,
  emit: (event: ConversationEvent) => void
): Promise<void> {
  const { Codex } = await loadCodexSdkModule("@openai/codex-sdk");
  await runOfficialCodexTurnWithSdk(Codex, request, requestId, emit);
}

export async function runOfficialCodexTurnWithSdk(
  Codex: CodexSdkModule["Codex"],
  request: ChatRequest,
  requestId: string,
  emit: (event: ConversationEvent) => void
): Promise<void> {
  const binary = process.env.VOICE_STUDIO_EXTERNAL_CODEX_REQUIRED === "1" ? getExternalCodexBinary() : undefined;
  if (process.env.VOICE_STUDIO_EXTERNAL_CODEX_REQUIRED === "1" && !binary) {
    emit({ type: "error", requestId, message: "Install the official Codex CLI separately and set OPENAI_CODEX_BINARY to its absolute executable path." });
    return;
  }
  const codex = binary ? new Codex({ codexPathOverride: binary }) : new Codex();
  const savedThreadId = getSavedThreadId();

  appendStatus(emit, requestId, startStatus(request.locale));

  if (savedThreadId) {
    appendStatus(emit, requestId, resumeStatus(request.locale));

    try {
      await streamThread(
        codex.resumeThread(savedThreadId, threadOptions()),
        request,
        requestId,
        emit
      );
      return;
    } catch {
      saveThreadId(null);
      appendStatus(emit, requestId, resumeFallbackStatus(request.locale));
    }
  }

  await streamThread(
    codex.startThread(threadOptions()),
    request,
    requestId,
    emit
  );
}

export function resetOfficialCodexThread(): void {
  saveThreadId(null);
}

export function getOfficialCodexBridgeStatus(): { activeOfficialThreadId: string | null } {
  return {
    activeOfficialThreadId: getSavedThreadId()
  };
}
