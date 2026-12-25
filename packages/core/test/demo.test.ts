import { describe, expect, it } from "vitest";

import { buildDemoReply, normalizePrompt, splitIntoChunks } from "../src/demo";

describe("demo helpers", () => {
  it("normalizes whitespace", () => {
    expect(normalizePrompt("  hello   world  ")).toBe("hello world");
  });

  it("builds a roadmap-oriented reply", () => {
    expect(buildDemoReply("show me the roadmap", "en-US")).toContain("Recommended next milestone");
  });

  it("builds a Chinese reply when locale is zh-CN", () => {
    expect(buildDemoReply("请给我下一步里程碑", "zh-CN")).toContain("建议的下一阶段里程碑");
  });

  it("splits long content into deterministic chunks", () => {
    expect(splitIntoChunks("abcdefghij", 3)).toEqual(["abc", "def", "ghi", "j"]);
  });
});
