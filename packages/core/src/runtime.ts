import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";

import type { AdapterAvailability } from "./types";

function hasOfficialSdkInstalled(): boolean {
  try {
    require.resolve("@openai/codex-sdk");
    return true;
  } catch {
    // The SDK is ESM-only and its package exports omit a CommonJS condition,
    // so require.resolve(packageName) can reject even when it is installed.
    const lookupPaths = require.resolve.paths("@openai/codex-sdk") || [];
    return lookupPaths.some((nodeModulesPath) =>
      existsSync(join(nodeModulesPath, "@openai", "codex-sdk", "package.json"))
    );
  }
}

interface ExecutableProbeResult {
  error?: Error | null;
  status: number | null;
  stderr?: string | null;
}

export interface RuntimeProbeDependencies {
  sdkInstalled?: () => boolean;
  exists?: (path: string) => boolean;
  runBinary?: (
    path: string,
    args: string[],
    options: { encoding: "utf8"; timeout: number; windowsHide: boolean }
  ) => ExecutableProbeResult;
  env?: NodeJS.ProcessEnv;
}

function knownCodexCandidates(env: NodeJS.ProcessEnv): string[] {
  const candidates: string[] = [];
  const localAppData = env.LOCALAPPDATA;
  const explicit = env.OPENAI_CODEX_BINARY;

  if (explicit) {
    candidates.push(explicit);
  }

  candidates.push(
    "C:/Program Files/WindowsApps/OpenAI.Codex_26.623.11225.0_x64__2p2nqsd0c76g0/app/resources/codex.exe",
    "C:/Program Files/WindowsApps/OpenAI.Codex_26.623.11225.0_x64__2p2nqsd0c76g0/app/resources/codex",
    "C:/Program Files/WindowsApps/OpenAI.Codex_26.623.13972.0_x64__2p2nqsd0c76g0/app/resources/codex.exe",
    "C:/Program Files/WindowsApps/OpenAI.Codex_26.623.13972.0_x64__2p2nqsd0c76g0/app/resources/codex"
  );

  if (localAppData) {
    candidates.push(join(localAppData, "Programs", "OpenAI Codex", "codex.exe"));
  }

  return Array.from(new Set(candidates));
}

function probeExecutable(
  path: string,
  exists: (path: string) => boolean,
  runBinary: NonNullable<RuntimeProbeDependencies["runBinary"]>
): string | null | undefined {
  if (!exists(path)) {
    return undefined;
  }

  const result = runBinary(path, ["--version"], {
    encoding: "utf8",
    timeout: 4000,
    windowsHide: true
  });

  if (result.error) {
    return result.error.message;
  }

  if (result.status !== 0) {
    return result.stderr?.trim() || `Exited with code ${result.status}`;
  }

  return null;
}

function compactCandidate(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  const appFolder = normalized.match(/OpenAI\.Codex_[^/]+/);

  if (appFolder) {
    return `${appFolder[0]}/${basename(normalized)}`;
  }

  return basename(normalized) || normalized;
}

export function inspectAdapterAvailability(dependencies: RuntimeProbeDependencies = {}): AdapterAvailability[] {
  const sdkInstalled = dependencies.sdkInstalled || hasOfficialSdkInstalled;
  const exists = dependencies.exists || existsSync;
  const runBinary = dependencies.runBinary || ((path, args, options) => spawnSync(path, args, options));
  const env = dependencies.env || process.env;

  if (sdkInstalled()) {
    return [
      {
        mode: "demo",
        label: "Local Demo",
        available: true,
        details: "Always available for smoke testing and local UI development."
      },
      {
        mode: "openai-codex",
        label: "OpenAI Codex",
        available: true,
        details:
          "Official Codex TypeScript SDK is installed and can start or resume local Codex threads."
      }
    ];
  }

  const details: string[] = [];

  for (const candidate of knownCodexCandidates(env)) {
    const issue = probeExecutable(candidate, exists, runBinary);

    if (issue === null) {
      return [
        {
          mode: "demo",
          label: "Local Demo",
          available: true,
          details: "Always available for smoke testing and local UI development."
        },
        {
          mode: "openai-codex",
          label: "OpenAI Codex",
          available: true,
          details: `Detected runnable Codex runtime (${compactCandidate(candidate)}).`
        }
      ];
    }

    if (issue !== undefined) {
      details.push(`${compactCandidate(candidate)}: ${issue}`);
    }
  }

  const fallback =
    details.length > 0
      ? `Codex runtime appears installed but is not runnable from this shell. ${details.join(" | ")}`
      : "No runnable Codex binary was detected in the known locations.";

  return [
    {
      mode: "demo",
      label: "Local Demo",
      available: true,
      details: "Always available for smoke testing and local UI development."
    },
    {
      mode: "openai-codex",
      label: "OpenAI Codex",
      available: false,
      details: fallback
    }
  ];
}
