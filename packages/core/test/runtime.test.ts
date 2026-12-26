import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { inspectAdapterAvailability, type RuntimeProbeDependencies } from "../src/runtime";

const windowsStoreCandidate =
  "C:/Program Files/WindowsApps/OpenAI.Codex_26.623.11225.0_x64__2p2nqsd0c76g0/app/resources/codex.exe";

describe("adapter availability", () => {
  it("does not probe a CLI or advertise prompt mode when the packaged app has no explicit binary", () => {
    const adapters = inspectAdapterAvailability({
      sdkInstalled: () => true, env: { VOICE_STUDIO_EXTERNAL_CODEX_REQUIRED: "1" },
      exists: () => { throw new Error("Must not discover binaries"); }
    });
    expect(adapters[0]?.available).toBe(true);
    expect(adapters[1]?.available).toBe(false);
    expect(adapters[1]?.details).toContain("OPENAI_CODEX_BINARY");
  });
  it("advertises prompt mode only with SDK and an explicitly configured runnable absolute path", () => {
    const binary = resolve("fixture-codex");
    const env = { VOICE_STUDIO_EXTERNAL_CODEX_REQUIRED: "1", OPENAI_CODEX_BINARY: binary };
    const runBinary = () => ({ status: 0 });
    const exists = (path: string) => path === binary;
    expect(inspectAdapterAvailability({ sdkInstalled: () => true, env, exists, runBinary })[1]?.available).toBe(true);
    expect(inspectAdapterAvailability({ sdkInstalled: () => false, env, exists, runBinary })[1]?.available).toBe(false);
    expect(inspectAdapterAvailability({ sdkInstalled: () => true, env, exists, runBinary: () => ({ status: 1 }) })[1]?.available).toBe(false);
    expect(inspectAdapterAvailability({ sdkInstalled: () => true, env: { ...env, OPENAI_CODEX_BINARY: "codex" }, exists, runBinary })[1]?.available).toBe(false);
  });

  it("always exposes demo and reports the installed official SDK without probing executables", () => {
    const adapters = inspectAdapterAvailability({
      sdkInstalled: () => true,
      exists: () => {
        throw new Error("The executable fallback must not run when the SDK is installed.");
      }
    });

    expect(adapters).toHaveLength(2);
    expect(adapters[0]).toMatchObject({ mode: "demo", available: true });
    expect(adapters[1]).toMatchObject({
      mode: "openai-codex",
      label: "OpenAI Codex",
      available: true,
      details: "Official Codex TypeScript SDK is installed and can start or resume local Codex threads."
    });
  });

  it("detects a runnable Codex executable in the Windows Store install path", () => {
    const runCalls: Array<{ path: string; args: string[]; options: { timeout: number; windowsHide: boolean } }> = [];
    const dependencies: RuntimeProbeDependencies = {
      sdkInstalled: () => false,
      env: {},
      exists: (path) => path === windowsStoreCandidate,
      runBinary: (path, args, options) => {
        runCalls.push({ path, args, options });
        return { status: 0, stdout: "codex-cli 0.1.0", stderr: "" };
      }
    };

    const adapters = inspectAdapterAvailability(dependencies);

    expect(adapters[1]).toMatchObject({ mode: "openai-codex", available: true });
    expect(adapters[1]?.details).toContain("Detected runnable Codex runtime");
    expect(runCalls).toEqual([{
      path: windowsStoreCandidate,
      args: ["--version"],
      options: { encoding: "utf8", timeout: 4000, windowsHide: true }
    }]);
  });

  it("reports a detected but non-runnable explicit executable", () => {
    const executable = "C:/fixture/codex.exe";
    const adapters = inspectAdapterAvailability({
      sdkInstalled: () => false,
      env: { OPENAI_CODEX_BINARY: executable },
      exists: (path) => path === executable,
      runBinary: () => ({ status: 1, stderr: "access denied" })
    });

    expect(adapters[0]).toMatchObject({ mode: "demo", available: true });
    expect(adapters[1]).toMatchObject({ mode: "openai-codex", available: false });
    expect(adapters[1]?.details).toContain("Codex runtime appears installed but is not runnable from this shell.");
    expect(adapters[1]?.details).toContain("access denied");
  });

  it("reports when no known Codex executable is available", () => {
    const adapters = inspectAdapterAvailability({
      sdkInstalled: () => false,
      env: {},
      exists: () => false,
      runBinary: () => {
        throw new Error("A missing executable must not be started.");
      }
    });

    expect(adapters[1]).toMatchObject({ mode: "openai-codex", available: false });
    expect(adapters[1]?.details).toBe("No runnable Codex binary was detected in the known locations.");
  });
});
