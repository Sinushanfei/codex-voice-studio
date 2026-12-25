/**
 * Send a committed Dot reply to the local Voice Studio only.
 * Input: one JSON object on stdin with messageId, roomId, text, timestamp.
 * No ChatGPT storage inspection, network scraping, or passwords.
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
const dir = process.platform === "darwin" ? join(homedir(), "Library", "Application Support", "Codex Voice Studio")
  : process.platform === "win32" ? join(process.env.APPDATA || homedir(), "Codex Voice Studio")
  : join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "Codex Voice Studio");
try {
  const chunks = [];
  let length = 0;
  for await (const chunk of process.stdin) {
    length += chunk.length;
    if (length > 150_000) throw new Error("Dot reply exceeds input limit.");
    chunks.push(chunk);
  }
  const input = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const token = (await readFile(process.env.VOICE_STUDIO_DOT_TOKEN_FILE || join(dir, "dot-relay-token"), "utf8")).trim();
  const response = await fetch("http://127.0.0.1:" + (process.env.VOICE_STUDIO_RELAY_PORT || "47641") + "/dot-reply", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
    body: JSON.stringify({ source: "dot", role: "assistant", final: true, messageId: input.messageId, roomId: input.roomId, text: input.text, timestamp: input.timestamp || new Date().toISOString(), lightingTone: input.lightingTone }),
    signal: AbortSignal.timeout(4000)
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(result.error || "Dot relay rejected the reply.");
  // No content or credential printed.
  console.log(JSON.stringify({ ok: true, duplicate: Boolean(result.duplicate), queued: Boolean(result.queued), disabled: Boolean(result.disabled) }));
} catch (err) {
  console.error(err instanceof Error ? err.message : "Dot relay failed.");
  process.exitCode = 1;
}
