import process from "node:process";

const RELAY_URL = process.env.VOICE_STUDIO_REMOTE_LOG_URL || "http://127.0.0.1:47641/remote-log";

function readStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    process.stdin.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", reject);
  });
}

const cliText = process.argv.slice(2).join(" ").trim();
const stdinText = cliText ? "" : (await readStdin()).trim();
const raw = cliText || stdinText;

if (!raw) {
  console.error("Usage: node ./scripts/relay-remote-log.mjs '{\"text\":\"remote answer\"}'");
  console.error("   or: cat remote-event.json | node ./scripts/relay-remote-log.mjs");
  process.exit(1);
}

let payload;
try {
  payload = JSON.parse(raw);
} catch {
  payload = { text: raw };
}

const response = await fetch(RELAY_URL, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload)
});
const result = await response.json();

if (!response.ok || result.ok !== true) {
  console.error(JSON.stringify(result, null, 2));
  process.exit(1);
}

console.log(JSON.stringify(result, null, 2));
