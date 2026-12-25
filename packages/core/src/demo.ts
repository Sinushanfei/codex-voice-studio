import type { Locale } from "./types";

const SYSTEM_NOTE: Record<Locale, string> = {
  "zh-CN":
    "这是本地演示适配器。它复用了项目架构，并且在没有外部凭证时依然保证桌面 companion 可以运行。",
  "en-US":
    "This is the local demo adapter. It mirrors the project structure and keeps the desktop companion runnable without external credentials."
};

export function normalizePrompt(prompt: string): string {
  return prompt.replace(/\s+/g, " ").trim();
}

export function buildDemoReply(prompt: string, locale: Locale): string {
  const normalized = normalizePrompt(prompt);
  const isChinese = locale === "zh-CN";
  const systemNote = SYSTEM_NOTE[locale];

  if (!normalized) {
    return isChinese
      ? [
          "我还没有收到可处理的提示词。",
          "你可以试试让我整理下一阶段里程碑、检查插件方案，或者生成测试计划。",
          systemNote
        ].join(" ")
      : [
          "I did not receive a prompt.",
          "Try asking for the next implementation milestone, a plugin review, or a test plan.",
          systemNote
        ].join(" ");
  }

  const lower = normalized.toLowerCase();

  if (lower.includes("roadmap") || normalized.includes("里程碑")) {
    return isChinese
      ? [
          "建议的下一阶段里程碑是先完成文字优先的桌面壳，再补上语音控制以及真实 Codex 适配器的特性开关。",
          "这样可以同时兼顾 Windows 和 macOS，并避免项目过早依赖未公开的 UI 能力。",
          systemNote
        ].join(" ")
      : [
          "Recommended next milestone: finish the text-first desktop shell, then add speech controls and the real Codex adapter behind a feature flag.",
          "That keeps Windows and macOS aligned while protecting the project from undocumented UI assumptions.",
          systemNote
        ].join(" ");
  }

  if (lower.includes("test") || normalized.includes("测试")) {
    return isChinese
      ? [
          "测试重点应该放在适配器可用性探测、流式内容拼接、设置持久化，以及 Electron 的冒烟启动验证。",
          "一个健康的 companion 应该在真实 Codex 运行时暂时不可用时，依然可以靠本地演示路径稳定运行。",
          systemNote
        ].join(" ")
      : [
          "Test focus: adapter availability detection, streaming assembly, settings persistence, and smoke-launch validation for Electron.",
          "A companion app is healthy when the local demo path still works even if the real Codex runtime is unavailable.",
          systemNote
        ].join(" ");
  }

  return isChinese
    ? [
        `演示适配器已收到：${normalized}。`,
        "当你可以发送文本、看到流式更新，并听到最终答复朗读时，就说明桌面 companion 的主链路已经接通。",
        systemNote
      ].join(" ")
    : [
        `Demo adapter received: ${normalized}.`,
        "The desktop companion is wired correctly when you can send text, observe streaming updates, and hear the final answer using the local speech layer.",
        systemNote
      ].join(" ");
}

export function splitIntoChunks(content: string, size = 24): string[] {
  const chunks: string[] = [];

  for (let index = 0; index < content.length; index += size) {
    chunks.push(content.slice(index, index + size));
  }

  return chunks;
}
