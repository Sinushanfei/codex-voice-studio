import { createElement, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { VoiceBeam } from "voice-glow";
import { validSubtitleFrame, subtitleScrollTop, type SubtitleFrame } from "../shared/subtitleFrame";

declare global {
  interface Window { subtitleStudio: { onFrame(callback: (frame: SubtitleFrame) => void): void }; }
}
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let wordAt = 0;
let active = true;
// VoiceBeam visual is driven by real native word events, not a fabricated
// audio waveform or the microphone. Animation does not determine captions.
function progressLevel(): number {
  return active ? .19 + .3 * Math.exp(-(performance.now() - wordAt) / 150) : 0;
}
function Subtitle({ frame, text }: { frame: SubtitleFrame; text: string }) {
  const textRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLSpanElement>(null);
  const pulseRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = textRef.current;
    const current = currentRef.current;
    if (!node || !current) return;
    const lineHeight = Number.parseFloat(getComputedStyle(node).lineHeight);
    const rect = current.getClientRects()[0];
    if (!rect || !Number.isFinite(lineHeight)) return;
    // Derive the visual row from its actual composed rect. The glyph rect is
    // inset inside its line box; flooring yields an integral line number.
    // Translate from viewport to content coordinates using existing scrollTop.
    const contentY = rect.top - node.getBoundingClientRect().top + node.scrollTop;
    const currentLine = Math.max(0, Math.floor((contentY + .01) / lineHeight));
    const totalLines = Math.max(1, Math.ceil(node.scrollHeight / lineHeight));
    node.scrollTop = subtitleScrollTop(currentLine, totalLines, lineHeight);
    // The future text participates in real wrapping but do not show more
    // than the next line. The mask is at a whole line boundary, not a glyph.
    const visibleLine = currentLine - Math.round(node.scrollTop / lineHeight);
    const revealHeight = Math.min(3, visibleLine + 2) * lineHeight;
    node.style.clipPath = revealHeight < lineHeight * 3 ? `inset(0 0 ${lineHeight * 3 - revealHeight}px 0)` : "none";
    node.toggleAttribute("data-overflow-top", node.scrollTop > 1);
    node.dataset.currentLine = String(currentLine);
    // Transforming an inline span would either do nothing or require an
    // inline-block, changing wrapping at callback boundaries. Keep the
    // native span in normal layout and animate a positioned visual copy.
    const pulse = pulseRef.current;
    if (!pulse) return;
    pulse.replaceChildren();
    current.classList.remove("subtitle-source-hidden");
    if (reduceMotion.matches || !frame.active) return;
    const source = current.firstChild;
    if (!source || source.nodeType !== Node.TEXT_NODE) return;
    const value = source.textContent || "";
    const fragments: Array<{ text: string; rect: DOMRect }> = [];
    const rects = Array.from(current.getClientRects());
    if (rects.length === 1) fragments.push({ text: value, rect: rects[0] });
    else {
      // Unusually long callback ranges can cross a wrap. Split only those
      // words into visual line fragments, keeping Unicode graphemes intact.
      const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
      const range = document.createRange();
      for (const part of segmenter.segment(value)) {
        range.setStart(source, part.index);
        range.setEnd(source, part.index + part.segment.length);
        const r = range.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const previous = fragments.at(-1);
        if (previous && Math.abs(previous.rect.top - r.top) < 1) {
          const left = Math.min(previous.rect.left, r.left);
          const right = Math.max(previous.rect.right, r.right);
          previous.text += part.segment;
          previous.rect = new DOMRect(left, previous.rect.top, right - left, previous.rect.height);
        } else fragments.push({ text: part.segment, rect: r });
      }
    }
    const viewport = node.getBoundingClientRect();
    for (const fragment of fragments) {
      const clone = document.createElement("span");
      clone.className = "subtitle-pulse-word";
      clone.textContent = fragment.text;
      clone.style.left = `${fragment.rect.left - viewport.left}px`;
      clone.style.top = `${fragment.rect.top - viewport.top + node.scrollTop}px`;
      clone.style.width = `${fragment.rect.width}px`;
      clone.style.height = `${fragment.rect.height}px`;
      clone.style.lineHeight = `${fragment.rect.height}px`;
      clone.style.setProperty("--pulse-x", fragment.rect.width > 160 ? "1.018" : "1.045");
      pulse.appendChild(clone);
    }
    if (pulse.childElementCount) current.classList.add("subtitle-source-hidden");
  }, [text, frame.start, frame.end, frame.active]);
  const content = createElement("div", { ref: textRef, className: "subtitle-text", role: "status" },
    createElement("span", { className: "subtitle-past" }, text.slice(0, frame.start)),
    createElement("span", { ref: currentRef, className: "subtitle-current" }, text.slice(frame.start, frame.end)),
    createElement("span", { className: "subtitle-future" }, text.slice(frame.end)),
    createElement("div", { ref: pulseRef, className: "subtitle-pulse-layer", "aria-hidden": true }));
  return createElement("div", { className: "subtitle-veil" },
    reduceMotion.matches ? content : createElement(VoiceBeam, {
      type: "default", theme: "dark", colorVariant: "colorful", active: frame.active,
      level: progressLevel, className: "subtitle-voice", children: content
    }));
}
const element = document.querySelector("#subtitle-root");
if (element) {
  const root = createRoot(element);
  let preparedText = "";
  window.subtitleStudio.onFrame(frame => {
    if (typeof frame.text === "string") preparedText = frame.text;
    if (!validSubtitleFrame(frame, preparedText)) return;
    wordAt = performance.now();
    active = frame.active;
    root.render(createElement(Subtitle, { frame, text: preparedText }));
  });
  window.addEventListener("pagehide", () => root.unmount(), { once: true });
}
