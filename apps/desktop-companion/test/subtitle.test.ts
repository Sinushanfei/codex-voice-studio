import { describe, expect, it } from "vitest";
import { subtitleScrollTop, validSubtitleFrame } from "../src/shared/subtitleFrame";

describe("native subtitle progress", () => {
  it("preserves UTF-16 boundaries for Mandarin and emoji", () => {
    const text = "你好🌕，真实的原始文本。";
    expect(validSubtitleFrame({ start: 2, end: 4, active: true }, text)).toBe(true);
    expect(text.slice(2, 4)).toBe("🌕");
    expect(validSubtitleFrame({ start: 2, end: 20, active: true }, text)).toBe(false);
    expect(validSubtitleFrame({ start: 2.5, end: 4, active: true }, text)).toBe(false);
  });
  it("scrolls whole lines without cropping glyphs", () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(row => subtitleScrollTop(row, 7, 30)))
      .toEqual([0, 0, 30, 60, 90, 120, 120]);
    expect(subtitleScrollTop(1, 2, 30)).toBe(0);
  });
});
