import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { buildWindowsSpeechScript, WINDOWS_SPEECH_COMMAND_READER } from "../src/main/windowsSpeech";

describe("Windows system speech command input", () => {
  it("uses an asynchronous raw stdin reader and stops on EOF", () => {
    const script = buildWindowsSpeechScript("A short fixture", "en-US", 2);
    expect(script).toContain("System.IO.StreamReader([Console]::OpenStandardInput())");
    expect(script).not.toContain("[Console]::In.ReadLineAsync()");
    expect(script).toContain("$inputTask = $inputReader.ReadLineAsync()");
    expect(script).toContain("$null -eq $command");
    expect(script).toContain(Buffer.from("A short fixture", "utf8").toString("base64"));
  });

  it.skipIf(process.platform !== "win32")("returns from the real PowerShell reader before any input arrives", async () => {
    const script = WINDOWS_SPEECH_COMMAND_READER + "\n[Console]::WriteLine('reader-ready')";
    const encoded = Buffer.from(script, "utf16le").toString("base64");
    const child = spawn("powershell", ["-NoProfile", "-EncodedCommand", encoded], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
    let output = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", chunk => { output += chunk; });
    try {
      // Keep stdin open; a synchronized reader hangs until an input/EOF.
      const status = await new Promise<number | null>((resolve, reject) => {
        const timer = setTimeout(() => { child.kill(); reject(new Error("PowerShell stdin read blocked")); }, 7000);
        child.once("error", error => { clearTimeout(timer); reject(error); });
        child.once("exit", code => { clearTimeout(timer); resolve(code); });
      });
      expect(status).toBe(0);
      expect(output).toContain("reader-ready");
    } finally { if (child.exitCode === null && !child.killed) child.kill(); }
  }, 9000);
});
