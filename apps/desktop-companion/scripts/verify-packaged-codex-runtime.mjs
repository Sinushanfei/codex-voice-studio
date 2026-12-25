import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { listPackage } from "@electron/asar";

const args = process.argv.slice(2);
const isPreflight = args[0] === "--preflight";
const [platform, arch, artifactPath] = isPreflight ? args.slice(1) : args;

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

if (!platform || !arch || (!artifactPath && !isPreflight)) {
  process.stderr.write("Usage: node verify-packaged-codex-runtime.mjs [--preflight] <darwin|win32> <arm64|x64> [artifact-path-or-root]\n");
  process.exit(2);
}

const target = targets[`${platform}-${arch}`];

if (!target) {
  process.stderr.write(`Unsupported Codex runtime target: ${platform}-${arch}\n`);
  process.exit(2);
}

if (isPreflight) {
  const scriptDirectory = dirname(fileURLToPath(import.meta.url));
  const expectedExecutable = join(
    scriptDirectory,
    "../../../node_modules/@openai",
    target.packageName,
    "vendor",
    target.triple,
    "bin",
    target.executable
  );

  if (!existsSync(expectedExecutable)) {
    process.stderr.write(
      `Missing build-target Codex executable ${expectedExecutable}. Run npm ci on ${platform}-${arch} before packaging.\n`
    );
    process.exit(1);
  }

  process.stdout.write(`Build dependencies contain the ${platform}-${arch} Codex executable.\n`);
  process.exit(0);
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
const expectedPath = `/node_modules/@openai/${target.packageName}/vendor/${target.triple}/bin/${target.executable}`;

if (!files.includes(expectedPath)) {
  process.stderr.write(
    `Packaged app is missing its ${platform}-${arch} Codex executable: ${expectedPath}\n`
  );
  process.exit(1);
}

process.stdout.write(`Packaged app contains the ${platform}-${arch} Codex executable.\n`);
