import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type WindowSize = { width: number; height: number };
export const DEFAULT_WINDOW_SIZE: WindowSize = { width: 1180, height: 840 };
export const MIN_WINDOW_SIZE: WindowSize = { width: 900, height: 700 };

export function readWindowSize(path: string): WindowSize | undefined {
  try {
    const value: Partial<WindowSize> = JSON.parse(readFileSync(path, "utf8"));
    if (typeof value.width === "number" && Number.isFinite(value.width) && value.width > 0 &&
        typeof value.height === "number" && Number.isFinite(value.height) && value.height > 0) {
      return { width: Math.round(value.width), height: Math.round(value.height) };
    }
  } catch {
    // A missing or invalid preferences file simply restores the default size.
  }
  return undefined;
}

export function fitWindowSize(saved: WindowSize | undefined, workArea: WindowSize): WindowSize {
  const preferred = saved ?? DEFAULT_WINDOW_SIZE;
  return {
    width: Math.min(Math.max(preferred.width, MIN_WINDOW_SIZE.width), workArea.width),
    height: Math.min(Math.max(preferred.height, MIN_WINDOW_SIZE.height), workArea.height)
  };
}

export function writeWindowSize(path: string, size: WindowSize): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = path + ".tmp";
  writeFileSync(temporary, JSON.stringify(size), { encoding: "utf8", mode: 0o600 });
  renameSync(temporary, path);
}
