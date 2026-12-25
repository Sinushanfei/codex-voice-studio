import process from "node:process";

const RELAY_URL = process.env.VOICE_STUDIO_RELAY_URL || "http://127.0.0.1:47641/speak";

function readStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];

    process.stdin.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    process.stdin.on("end", () => {
      resolve(Buffer.concat(chunks).toString("utf8"));
    });

    process.stdin.on("error", reject);
  });
}

const cliText = process.argv.slice(2).join(" ").trim();
const stdinText = cliText ? "" : (await readStdin()).trim();
const text = cliText || stdinText;

if (!text) {
  console.error("Usage: node ./scripts/relay-text.mjs \"text to speak\"");
  console.error("   or: echo \"text to speak\" | node ./scripts/relay-text.mjs");
  process.exit(1);
}

const response = await fetch(RELAY_URL, {
  method: "POST",
  headers: {
    "Content-Type": "application/json"
  },
  body: JSON.stringify({ text })
});

const payload = await response.json();

if (!response.ok || payload.ok !== true) {
  console.error(JSON.stringify(payload, null, 2));
  process.exit(1);
}

console.log(JSON.stringify(payload, null, 2));
