import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { EOL } from "node:os";
import { join } from "node:path";

import { app } from "electron";

type LogLevel = "INFO" | "WARN" | "ERROR";

const SESSION_STARTED_AT = new Date().toISOString();
const LOG_FILE_NAME = "codex-voice-studio.log";

function ensureDirectory(path: string): string {
  if (!existsSync(path)) {
    mkdirSync(path, { recursive: true });
  }

  return path;
}

export function diagnosticsDirectory(): string {
  return ensureDirectory(join(app.getPath("userData"), "logs"));
}

export function diagnosticsLogPath(): string {
  return join(diagnosticsDirectory(), LOG_FILE_NAME);
}

export function writeDiagnosticsLog(
  level: LogLevel,
  message: string,
  details?: Record<string, unknown>
): void {
  const serializedDetails = details ? ` ${JSON.stringify(details)}` : "";
  const line = `[${new Date().toISOString()}] [${level}] ${message}${serializedDetails}${EOL}`;
  appendFileSync(diagnosticsLogPath(), line, "utf8");
}

export function readRecentDiagnostics(limit = 40): string[] {
  try {
    const lines = readFileSync(diagnosticsLogPath(), "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    return lines.slice(-limit);
  } catch {
    return [];
  }
}

export function diagnosticsSnapshot(version: string): {
  version: string;
  startedAt: string;
  logDirectory: string;
  logPath: string;
  recentEntries: string[];
} {
  return {
    version,
    startedAt: SESSION_STARTED_AT,
    logDirectory: diagnosticsDirectory(),
    logPath: diagnosticsLogPath(),
    recentEntries: readRecentDiagnostics()
  };
}
