import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import {
  getOfficialCodexBridgeStatus,
  resetOfficialCodexThread,
  runOfficialCodexTurn
} from "./codexSdkAdapter";
import { buildDemoReply, splitIntoChunks } from "./demo";
import { inspectAdapterAvailability } from "./runtime";
import { createDefaultSessionMonitorStatus } from "./sessionMonitor";
import type {
  AdapterAvailability,
  AdapterMode,
  BridgeStatus,
  ChatRequest,
  ConversationEvent,
  Locale
} from "./types";

export class ConversationService {
  public getAdapterAvailability(): AdapterAvailability[] {
    return inspectAdapterAvailability();
  }

  public getBridgeStatus(): BridgeStatus {
    return {
      ...getOfficialCodexBridgeStatus(),
      experimentalAllWindowsMonitor: createDefaultSessionMonitorStatus(),
      preferredMonitorSessionId: null,
      preferredMonitorSessionTitle: null,
      pinnedMonitorSessionId: null,
      pinnedMonitorSessionTitle: null,
      isSpeechActive: false,
      monitoredSessions: [],
      pendingReads: []
    };
  }

  public reset(mode?: AdapterMode): void {
    if (!mode || mode === "openai-codex") {
      resetOfficialCodexThread();
    }
  }

  public async run(
    request: ChatRequest,
    emit: (event: ConversationEvent) => void
  ): Promise<void> {
    const requestId = randomUUID();
    const availability = this.getAdapterAvailability().find((item) => item.mode === request.mode);

    if (!availability?.available) {
      emit({
        type: "error",
        requestId,
        message:
          request.locale === "zh-CN"
            ? availability?.details || "所选适配器当前不可用。"
            : availability?.details || "Selected adapter is unavailable."
      });
      return;
    }

    emit({
      type: "status",
      requestId,
      message: this.startMessageForMode(request.mode, request.locale)
    });

    if (request.mode === "openai-codex") {
      await runOfficialCodexTurn(request, requestId, emit);
      return;
    }

    const reply = buildDemoReply(request.prompt, request.locale);

    for (const chunk of splitIntoChunks(reply)) {
      await delay(55);
      emit({
        type: "delta",
        requestId,
        content: chunk
      });
    }

    await delay(20);
    emit({
      type: "complete",
      requestId,
      content: reply
    });
  }

  private startMessageForMode(mode: AdapterMode, locale: Locale): string {
    const isChinese = locale === "zh-CN";

    if (mode === "openai-codex") {
      return isChinese
        ? "当前已选择 OpenAI Codex 适配器。这个模式现在会通过官方 Codex SDK 发起或恢复线程。"
        : "OpenAI Codex adapter is selected. This mode now starts or resumes threads through the official Codex SDK.";
    }

    return isChinese
      ? "本地演示适配器正在流式生成一个模拟的 Codex 风格答复。"
      : "Local demo adapter is streaming a synthetic Codex-style answer.";
  }
}
