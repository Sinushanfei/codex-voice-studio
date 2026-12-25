/** The text is sent once for measurement and one-line lookahead. Native
 * synthesizer offsets are UTF-16 positions into that exact string. */
export type SubtitleFrame = { text?: string; start: number; end: number; active: boolean };

export function validSubtitleFrame(frame: SubtitleFrame, text: string): boolean {
  return Number.isSafeInteger(frame.start) && Number.isSafeInteger(frame.end) &&
    frame.start >= 0 && frame.end > frame.start && frame.end <= text.length;
}

/** Keep a previous, current and next complete line visible where possible.
 * Scroll only in line-height increments, never through a partially cut line. */
export function subtitleScrollTop(currentLine: number, totalLines: number, lineHeight: number): number {
  const firstLine = Math.max(0, Math.min(currentLine - 1, Math.max(0, totalLines - 3)));
  return firstLine * lineHeight;
}
