const path = require("node:path");
const { afterPack } = require("./scripts/product-macho-uuid.cjs");

const localElectronDist = path.resolve(__dirname, "../../node_modules/electron/dist");

module.exports = {
  appId: "com.codex.voice.studio",
  productName: "Codex Voice Studio",
  electronVersion: "42.11.18",
  // Reuse npm's Electron runtime only when it matches the target. For cross-platform builds,
  // electron-builder downloads the matching target runtime instead of copying the host binary.
  electronDist: async ({ platformName, arch }) =>
    platformName === process.platform && arch === process.arch ? localElectronDist : null,
  copyright: "Copyright (c) 2026 SinusFlyeen",
  artifactName: "Codex-Voice-Studio-${version}-${os}-${arch}.${ext}",
  afterPack,
  asar: true,
  asarUnpack: ["dist/native/**"],
  directories: {
    output: "release/artifacts",
    buildResources: "assets/release"
  },
  // Runtime SDK remains available; native Codex platform payloads (which include
  // separately licensed audio libraries) are never redistributed. The packaged
  // prompt adapter uses a separately installed CLI selected by the user.
  files: [
    "dist/**/*", "package.json",
    "!**/node_modules/@openai/codex/**",
    "!**/node_modules/@openai/codex-{darwin,linux,win32}-{arm64,x64}/**"
  ],
  extraResources: [
    { from: "../../licenses", to: "licenses" },
    { from: "../../node_modules/electron/dist/LICENSES.chromium.html", to: "licenses/Electron-LICENSES.chromium.html" },
    { from: "../../node_modules/electron/dist/LICENSE", to: "licenses/Electron-runtime-LICENSE.txt" },
    { from: "scripts", to: "scripts", filter: ["relay-*.mjs"] },
    { from: "../../THIRD_PARTY_NOTICES.md", to: "THIRD_PARTY_NOTICES.md" },
    { from: "../../LICENSE", to: "LICENSE.txt" }
  ],
  extraMetadata: {
    main: "dist/main/main.js"
  },
  win: {
    icon: "assets/release/win/app-icon.ico",
    signAndEditExecutable: false,
    target: [
      { target: "nsis", arch: ["x64"] },
      { target: "portable", arch: ["x64"] }
    ]
  },
  nsis: {
    artifactName: "Codex-Voice-Studio-${version}-${os}-${arch}-Setup.${ext}",
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: "Codex Voice Studio",
    uninstallDisplayName: "Codex Voice Studio"
  },
  portable: {
    artifactName: "Codex-Voice-Studio-${version}-${os}-${arch}-Portable.${ext}"
  },
  mac: {
    category: "public.app-category.productivity",
    extendInfo:{NSLocalNetworkUsageDescription:"Connect to your WLED lamp on the local network to synchronize real-time colors and lighting effects. 用于连接您的局域网 WLED 灯带，同步实时颜色及灯光效果。"},
    icon: "assets/release/mac/app-icon.icns",
    target: ["dmg", "zip"]
  },
  publish: null
};
