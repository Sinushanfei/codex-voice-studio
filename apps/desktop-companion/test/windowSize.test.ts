import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fitWindowSize, readWindowSize, writeWindowSize } from "../src/main/windowSize";

const dir = mkdtempSync(join(tmpdir(), "voice-window-size-"));
const file = join(dir, "window-size.json");
afterEach(() => rmSync(file, { force: true }));

describe("main window size", () => {
  it("restores the user's last normal window size", () => {
    expect(readWindowSize(file)).toBeUndefined();
    writeWindowSize(file, { width: 1124, height: 765 });
    expect(readWindowSize(file)).toEqual({ width: 1124, height: 765 });
    writeWindowSize(file, { width: 1050, height: 740 });
    expect(readWindowSize(file)).toEqual({ width: 1050, height: 740 });
  });
  it("safely ignores invalid preferences", () => {
    for (const value of ["null", "bad JSON", '{"width":0,"height":900}', '{"width":"1000","height":800}']) {
      writeFileSync(file, value);
      expect(readWindowSize(file)).toBeUndefined();
    }
  });
  it("bounds restored sizes to the current display and minimum dimensions", () => {
    const large = { width: 1920, height: 1080 };
    expect(fitWindowSize(undefined, large)).toEqual({ width: 1180, height: 840 });
    expect(fitWindowSize({ width: 2300, height: 1100 }, { width: 1280, height: 720 })).toEqual({ width: 1280, height: 720 });
    expect(fitWindowSize({ width: 100, height: 100 }, large)).toEqual({ width: 900, height: 700 });
    expect(fitWindowSize(undefined, { width: 800, height: 600 })).toEqual({ width: 800, height: 600 });
  });
});
