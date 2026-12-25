import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

interface ScriptResult {
  code: number | null;
  stdout: string;
  stderr: string;
  payload: unknown;
}

async function runRelayScript(
  scriptName: string,
  route: string,
  args: string[],
  stdinText = ""
): Promise<ScriptResult> {
  let requestBody = "";
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      requestBody = Buffer.concat(chunks).toString("utf8");
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ ok: true, accepted: true }));
    });
  });

  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Relay test server did not receive a TCP address.");
  }

  try {
    const child = spawn(
      process.execPath,
      [resolve("scripts", scriptName), ...args],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          VOICE_STUDIO_RELAY_URL: `http://127.0.0.1:${address.port}${route}`,
          VOICE_STUDIO_REMOTE_LOG_URL: `http://127.0.0.1:${address.port}${route}`
        },
        stdio: ["pipe", "pipe", "pipe"]
      }
    );

    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.stdin.end(stdinText);
    const [code] = await once(child, "close");

    return {
      code: code as number | null,
      stdout,
      stderr,
      payload: requestBody ? JSON.parse(requestBody) : null
    };
  } finally {
    server.close();
  }
}

describe("relay command line helpers", () => {
  it("sends a text argument to the local speech relay", async () => {
    const result = await runRelayScript("relay-text.mjs", "/speak", ["Hello", "Codex"]);
    expect(result.code).toBe(0);
    expect(result.payload).toEqual({ text: "Hello Codex" });
    expect(JSON.parse(result.stdout)).toMatchObject({ ok: true });
  });

  it("reads piped text for the local speech relay", async () => {
    const result = await runRelayScript("relay-text.mjs", "/speak", [], "Piped reply\n");
    expect(result.code).toBe(0);
    expect(result.payload).toEqual({ text: "Piped reply" });
  });

  it("wraps plain remote relay input as readable assistant text", async () => {
    const result = await runRelayScript("relay-remote-log.mjs", "/remote-log", [], "Remote answer");
    expect(result.code).toBe(0);
    expect(result.payload).toEqual({ text: "Remote answer" });
  });

  it("preserves structured remote event payloads", async () => {
    const payload = JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "Done" } });
    const result = await runRelayScript("relay-remote-log.mjs", "/remote-log", [payload]);
    expect(result.code).toBe(0);
    expect(result.payload).toEqual(JSON.parse(payload));
  });
});
