import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";

const builderConfig = require("../electron-builder.config.cjs") as {
  electronDist: (target: { platformName: string; arch: string }) => Promise<string | null>;
};

describe("electron-builder Electron runtime selection", () => {
  it("reuses the installed runtime for a matching host target", async () => {
    const result = await builderConfig.electronDist({
      platformName: process.platform,
      arch: process.arch
    });

    expect(result).toBeTruthy();
    expect(existsSync(result as string)).toBe(true);
  });

  it("lets electron-builder download a target runtime that differs from the host", async () => {
    const result = await builderConfig.electronDist({
      platformName: process.platform === "darwin" ? "win32" : "darwin",
      arch: "x64"
    });

    expect(result).toBeNull();
  });
});
