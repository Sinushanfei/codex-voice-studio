import { cpSync, mkdirSync, statSync, existsSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(currentDir, "..");
const srcDir = resolve(appDir, "src", "renderer");
const distDir = resolve(appDir, "dist", "renderer");
const assetsDir = resolve(appDir, "assets");
const distAssetsDir = resolve(appDir, "dist", "assets");

mkdirSync(distDir, { recursive: true });
cpSync(resolve(srcDir, "index.html"), resolve(distDir, "index.html"));
cpSync(resolve(srcDir, "styles.css"), resolve(distDir, "styles.css"));
mkdirSync(distAssetsDir, { recursive: true });
cpSync(assetsDir, distAssetsDir, { recursive: true });

// The existing renderer remains vanilla TS. Bundle only the isolated React
// visual island with its real Libraries.dev dependencies for Electron file://.
await build({
  entryPoints: [resolve(srcDir, "libraryVisuals.ts")],
  outfile: resolve(distDir, "libraryVisuals.js"),
  bundle: true, format: "iife", platform: "browser", target: "chrome120", minify: true,
  define: { "process.env.NODE_ENV": '"production"' }, legalComments: "linked"
});

await build({entryPoints:[resolve(srcDir,"renderer.ts")],outfile:resolve(distDir,"renderer.js"),bundle:true,format:"iife",platform:"browser",target:"chrome120",legalComments:"linked"});


// Subtitle window has its own sandboxed preload and only loads during speech.
for (const f of ["subtitle.html", "subtitle.css"]) cpSync(resolve(srcDir, f), resolve(distDir, f));
await build({
  entryPoints: [resolve(srcDir, "subtitle.ts")], outfile: resolve(distDir, "subtitle.js"),
  bundle: true, format: "iife", platform: "browser", target: "chrome120", minify: true,
  define: { "process.env.NODE_ENV": '"production"' }, legalComments: "linked"
});

// Native progress helper reuses the macOS system synthesizer and reports real
// UTF-16 boundaries. Build both mac architectures when their SDK is available.
if (process.platform === "darwin") {
  const source = resolve(appDir, "src/native/SpeechProgress.swift");
  const nativeDir = resolve(appDir, "dist/native");
  const target = resolve(nativeDir, "speech-progress");
  mkdirSync(nativeDir, { recursive: true });
  if (!existsSync(target) || statSync(source).mtimeMs > statSync(target).mtimeMs) {
    const binaries = [];
    for (const arch of ["arm64", "x86_64"]) {
      const output = resolve(nativeDir, "speech-progress-" + arch);
      const result = spawnSync("xcrun", ["swiftc", "-swift-version", "5", "-O", "-suppress-warnings",
        "-target", arch + "-apple-macos13.0", source, "-o", output], { encoding: "utf8" });
      if (result.status !== 0) throw new Error("Could not compile macOS speech progress helper: " + result.stderr);
      binaries.push(output);
    }
    const result = spawnSync("xcrun", ["lipo", "-create", ...binaries, "-output", target], { encoding: "utf8" });
    if (result.status !== 0) throw new Error("Could not combine macOS speech progress helper: " + result.stderr);
    for (const binary of binaries) rmSync(binary, { force: true });
  }
}
