import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(currentDir, "..");
const workspaceDir = resolve(appDir, "..", "..");
const releaseRoot = resolve(appDir, "release");
const metadataDir = resolve(releaseRoot, "metadata");

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function ensureDir(path) {
  mkdirSync(path, { recursive: true });
}

const appPackage = readJson(resolve(appDir, "package.json"));
const workspacePackage = readJson(resolve(workspaceDir, "package.json"));

const metadata = {
  appId: "com.codex.voice.studio",
  name: appPackage.name,
  productName: appPackage.productName,
  version: appPackage.version,
  description: appPackage.description,
  author: workspacePackage.author,
  license: workspacePackage.license,
  generatedAt: new Date().toISOString(),
  packagingTargets: {
    win: ["nsis", "portable"],
    mac: ["dmg", "zip"]
  },
  assets: {
    masterPng: existsSync(resolve(appDir, "assets", "release", "app-icon-master.png")),
    trayPng: existsSync(resolve(appDir, "assets", "app-icon.png")),
    winIco: existsSync(resolve(appDir, "assets", "release", "win", "app-icon.ico")),
    macIcns: existsSync(resolve(appDir, "assets", "release", "mac", "app-icon.icns"))
  }
};

ensureDir(metadataDir);
writeFileSync(resolve(metadataDir, "app-release.json"), JSON.stringify(metadata, null, 2));
console.log(`Release metadata written to ${resolve(metadataDir, "app-release.json")}`);
