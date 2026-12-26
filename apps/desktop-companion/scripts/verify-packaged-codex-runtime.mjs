import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { listPackage } from "@electron/asar";

const args = process.argv.slice(2);
const [platform, arch, artifactPath] = args;

const targets = {
  "darwin-arm64": {
    packageName: "codex-darwin-arm64",
    triple: "aarch64-apple-darwin",
    executable: "codex",
    archives: [
      "mac-arm64/Codex Voice Studio.app/Contents/Resources/app.asar",
      "mac-arm64-unpacked/Codex Voice Studio.app/Contents/Resources/app.asar"
    ]
  },
  "darwin-x64": {
    packageName: "codex-darwin-x64",
    triple: "x86_64-apple-darwin",
    executable: "codex",
    archives: [
      "mac-x64/Codex Voice Studio.app/Contents/Resources/app.asar",
      "mac/Codex Voice Studio.app/Contents/Resources/app.asar",
      "mac-x64-unpacked/Codex Voice Studio.app/Contents/Resources/app.asar"
    ]
  },
  "win32-arm64": {
    packageName: "codex-win32-arm64",
    triple: "aarch64-pc-windows-msvc",
    executable: "codex.exe",
    archives: ["win-arm64-unpacked/resources/app.asar"]
  },
  "win32-x64": {
    packageName: "codex-win32-x64",
    triple: "x86_64-pc-windows-msvc",
    executable: "codex.exe",
    archives: ["win-unpacked/resources/app.asar"]
  }
};

if (!platform || !arch || !artifactPath) {
  process.stderr.write("Usage: node verify-packaged-codex-runtime.mjs <darwin|win32> <arm64|x64> [artifact-path-or-root]\n");
  process.exit(2);
}

const target = targets[`${platform}-${arch}`];

if (!target) {
  process.stderr.write(`Unsupported Codex runtime target: ${platform}-${arch}\n`);
  process.exit(2);
}

const resolvedArtifactPath = resolve(artifactPath);
const archiveCandidates = artifactPath.endsWith(".asar")
  ? [resolvedArtifactPath]
  : target.archives.map((relativePath) => resolve(resolvedArtifactPath, relativePath));
const resolvedArchivePath = archiveCandidates.find((candidate) => existsSync(candidate));

if (!resolvedArchivePath) {
  process.stderr.write(`Packaged app archive not found. Checked:\n${archiveCandidates.join("\n")}\n`);
  process.exit(2);
}

const files = await listPackage(resolvedArchivePath);
const normalized = files.map((file) => file.replaceAll("\\", "/"));
const unwanted = normalized.filter((file) =>
  /\/node_modules\/@openai\/codex(?:-(?:darwin|linux|win32)-(?:arm64|x64))?(?:\/|$)/.test(file) ||
  /\/codex-resources\//.test(file));
if (unwanted.length) {
  process.stderr.write("Unexpected native Codex payload: " + unwanted.slice(0, 10).join(", ") + "\n");
  process.exit(1);
}
if (!normalized.some((file) => file.endsWith("/node_modules/@openai/codex-sdk/dist/index.js"))) {
  process.stderr.write("The optional official Codex TypeScript SDK is missing.\n");
  process.exit(1);
}
process.stdout.write("Slim package verified: official SDK retained, native Codex CLI and voice runtime excluded.\n");
