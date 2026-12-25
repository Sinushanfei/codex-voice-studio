import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    failures.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
}

function requireFile(relativePath) {
  if (!existsSync(resolve(root, relativePath))) {
    failures.push(`required file is missing: ${relativePath}`);
  }
}

const rootPackage = readJson(resolve(root, "package.json"));
for (const path of [
  "README.md",
  "LICENSE",
  "AUTHORS.md",
  "COPYRIGHT",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "docs/workflow-examples/ci.yml",
  "docs/workflow-examples/release-windows.yml",
  "apps/desktop-companion/electron-builder.config.cjs",
  "apps/desktop-companion/scripts/verify-packaged-codex-runtime.mjs"
]) {
  requireFile(path);
}

const workspacePackages = [];
if (!Array.isArray(rootPackage?.workspaces) || rootPackage.workspaces.length === 0) {
  failures.push("package.json must declare at least one npm workspace pattern");
} else {
  for (const pattern of rootPackage.workspaces) {
    const wildcardIndex = pattern.indexOf("*");
    const base = wildcardIndex >= 0 ? pattern.slice(0, wildcardIndex).replace(/[\\/]$/, "") : pattern;
    const basePath = resolve(root, base);
    if (!existsSync(basePath) || !statSync(basePath).isDirectory()) {
      failures.push(`workspace directory is missing: ${base}`);
      continue;
    }

    const candidates = wildcardIndex >= 0
      ? readdirSync(basePath, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => resolve(basePath, entry.name))
      : [basePath];

    for (const candidate of candidates) {
      const packagePath = resolve(candidate, "package.json");
      if (!existsSync(packagePath)) {
        if (!existsSync(resolve(candidate, "README.md"))) {
          failures.push(`workspace is missing package.json: ${candidate.slice(root.length + 1)}`);
        }
        continue;
      }
      const pkg = readJson(packagePath);
      if (!pkg?.name) {
        failures.push(`workspace package has no name: ${packagePath.slice(root.length + 1)}`);
        continue;
      }
      workspacePackages.push({ path: candidate, package: pkg });
    }
  }
}

const names = workspacePackages.map(({ package: pkg }) => pkg.name);
if (new Set(names).size !== names.length) {
  failures.push("workspace package names must be unique");
}

for (const { path, package: pkg } of workspacePackages) {
  for (const script of ["build", "typecheck"]) {
    if (!pkg.scripts?.[script]) {
      failures.push(`${pkg.name} is missing its ${script} script`);
    }
  }
  if (pkg.name === "@codex-voice-studio/desktop-companion") {
    for (const script of ["test", "smoke", "smoke:tray", "smoke:relay", "smoke:speech", "package:win", "package:mac:arm64"]) {
      if (!pkg.scripts?.[script]) {
        failures.push(`${pkg.name} is missing its ${script} script`);
      }
    }
    for (const source of ["src/main/main.ts", "src/preload/preload.ts", "src/renderer/index.html", "src/renderer/renderer.ts"]) {
      requireFile(`${path.slice(root.length + 1)}${sep}${source}`);
    }
    if (!pkg.scripts?.["package:win"]?.includes("verify-packaged-codex-runtime.mjs --preflight win32 x64") || !pkg.scripts?.["package:win"]?.includes("verify-packaged-codex-runtime.mjs win32 x64")) {
      failures.push(`${pkg.name} package:win must preflight and verify the Windows x64 Codex runtime`);
    }
  }
  if (pkg.name === "@codex-voice-studio/core" && !pkg.scripts?.test) {
    failures.push(`${pkg.name} is missing its test script`);
  }
}

requireFile("plugins/codex-voice-studio/.codex-plugin/plugin.json");
requireFile("plugins/codex-voice-studio/skills/voice-foundation/SKILL.md");
const ciPath = resolve(root, "docs/workflow-examples/ci.yml");
if (existsSync(ciPath)) {
  const ci = readFileSync(ciPath, "utf8");
  for (const command of ["npm ci", "npm run build", "npm run typecheck", "npm run test"]) {
    if (!ci.includes(command)) {
      failures.push(`CI workflow is missing ${command}`);
    }
  }
}

const windowsReleasePath = resolve(root, "docs/workflow-examples/release-windows.yml");
if (existsSync(windowsReleasePath)) {
  const windowsRelease = readFileSync(windowsReleasePath, "utf8");
  for (const command of ["runs-on: windows-latest", "npm ci", "npm run test", "npm run typecheck", "npm run smoke", "npm run package:win"]) {
    if (!windowsRelease.includes(command)) {
      failures.push(`Windows release workflow is missing ${command}`);
    }
  }
}

if (failures.length > 0) {
  console.error(`Repository check failed (${failures.length} issue${failures.length === 1 ? "" : "s"}):`);
  for (const failure of failures) {
    console.error(`- ${failure}`);
  }
  process.exitCode = 1;
} else {
  console.log(`Repository check passed: ${workspacePackages.length} workspaces, required source/docs, and CI commands are present.`);
}
