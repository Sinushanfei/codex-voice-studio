import { describe, expect, it } from "vitest";
import { renderReadingMarkdown } from "../src/renderer/readingMarkdown";
describe("formatted reading reply",()=>{
  it("retains GPT-style paragraphs, numbered bullets, emphasis, headings, inline code and tables",()=>{
    const source="**Codex Voice Studio 已更新。**\n\n1. 第一项\n2. **第二项**\n\n### 验证\n\n- `AI` 按钮\n\n|项目|结果|\n|---|---|\n|灯光|通过|";
    const html=renderReadingMarkdown(source);
    expect(html).toContain("<strong>Codex Voice Studio 已更新。</strong>");
    expect(html).toContain("<ol>");
    expect(html).toContain("<li><strong>第二项</strong></li>");
    expect(html).toContain("<h3>验证</h3>");
    expect(html).toContain("<code>AI</code>");
    expect(html).toContain("<table>");
  });
  it("escapes HTML and displays only safe link/image text with no active network references",()=>{
    const html=renderReadingMarkdown('<img src=x onerror=alert(1)>\n\n[链接](https://example.org) ![替代文字](https://example.org/x.png)\n\n<script>alert(1)</script>');
    expect(html).toContain("&lt;img");
    expect(html).toContain('class="reading-link">链接</span>');
    expect(html).toContain('class="reading-image-label">替代文字</span>');
    expect(html).not.toMatch(/<(?:img|script)|<[^>]*\b(?:href|src|onerror)=|https:\/\//i);
  });
});
