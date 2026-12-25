import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(currentDir, "..");
const assetsDir = resolve(appDir, "assets");
const releaseDir = resolve(assetsDir, "release");
const pngDir = resolve(releaseDir, "png");
const winDir = resolve(releaseDir, "win");
const macDir = resolve(releaseDir, "mac");
const iconsetDir = resolve(macDir, "app-icon.iconset");
const masterPngPath = resolve(releaseDir, "app-icon-master.png");
const sourcePngPath = resolve(assetsDir, "app-icon.png");
const icoPath = resolve(winDir, "app-icon.ico");
const icnsPath = resolve(macDir, "app-icon.icns");

const pngSizes = [16, 32, 48, 64, 128, 256, 512, 1024];

function ensureDir(path) {
  mkdirSync(path, { recursive: true });
}

function stageMasterPng() {
  if (!existsSync(sourcePngPath)) {
    throw new Error(`Missing source icon PNG at ${sourcePngPath}.`);
  }

  copyFileSync(sourcePngPath, masterPngPath);
}

function resizePngsOnWindows() {
  const assignments = pngSizes
    .map((size) => `$targets[${size}]='${resolve(pngDir, `app-icon-${size}.png`).replace(/\\/g, "\\\\")}'`)
    .join("\n");
  const iconsetAssignments = [
    ["icon_16x16.png", 16],
    ["icon_16x16@2x.png", 32],
    ["icon_32x32.png", 32],
    ["icon_32x32@2x.png", 64],
    ["icon_128x128.png", 128],
    ["icon_128x128@2x.png", 256],
    ["icon_256x256.png", 256],
    ["icon_256x256@2x.png", 512],
    ["icon_512x512.png", 512],
    ["icon_512x512@2x.png", 1024]
  ]
    .map(
      ([fileName, size]) =>
        `$iconset['${fileName}']='${resolve(iconsetDir, fileName).replace(/\\/g, "\\\\")}'`
    )
    .join("\n");

  const script = `
Add-Type -AssemblyName System.Drawing
$source = [System.Drawing.Image]::FromFile('${masterPngPath.replace(/\\/g, "\\\\")}')
$targets = @{}
${assignments}
$iconset = @{}
${iconsetAssignments}

foreach ($size in $targets.Keys) {
  $bitmap = New-Object System.Drawing.Bitmap $size, $size
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $graphics.Clear([System.Drawing.Color]::Transparent)
  $graphics.DrawImage($source, 0, 0, $size, $size)
  $bitmap.Save($targets[$size], [System.Drawing.Imaging.ImageFormat]::Png)
  $graphics.Dispose()
  $bitmap.Dispose()
}

foreach ($entry in $iconset.GetEnumerator()) {
  $fileName = $entry.Key
  $sourcePath = switch ($fileName) {
    'icon_16x16.png' { $targets[16] }
    'icon_16x16@2x.png' { $targets[32] }
    'icon_32x32.png' { $targets[32] }
    'icon_32x32@2x.png' { $targets[64] }
    'icon_128x128.png' { $targets[128] }
    'icon_128x128@2x.png' { $targets[256] }
    'icon_256x256.png' { $targets[256] }
    'icon_256x256@2x.png' { $targets[512] }
    'icon_512x512.png' { $targets[512] }
    default { $targets[1024] }
  }
  [System.IO.File]::Copy($sourcePath, $entry.Value, $true)
}
$source.Dispose()
`;

  execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], {
    stdio: "inherit"
  });
}

function resizePngsOnMac() {
  const iconsetAssignments = [
    ["icon_16x16.png", 16],
    ["icon_16x16@2x.png", 32],
    ["icon_32x32.png", 32],
    ["icon_32x32@2x.png", 64],
    ["icon_128x128.png", 128],
    ["icon_128x128@2x.png", 256],
    ["icon_256x256.png", 256],
    ["icon_256x256@2x.png", 512],
    ["icon_512x512.png", 512],
    ["icon_512x512@2x.png", 1024]
  ];

  for (const size of pngSizes) {
    execFileSync("sips", ["-z", String(size), String(size), masterPngPath, "--out", resolve(pngDir, `app-icon-${size}.png`)], {
      stdio: "ignore"
    });
  }

  for (const [fileName, size] of iconsetAssignments) {
    copyFileSync(resolve(pngDir, `app-icon-${size}.png`), resolve(iconsetDir, fileName));
  }
}

function toIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  let offset = 6 + entries.length * 16;
  const directories = [];

  for (const entry of entries) {
    const directory = Buffer.alloc(16);
    directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, 0);
    directory.writeUInt8(entry.size >= 256 ? 0 : entry.size, 1);
    directory.writeUInt8(0, 2);
    directory.writeUInt8(0, 3);
    directory.writeUInt16LE(1, 4);
    directory.writeUInt16LE(32, 6);
    directory.writeUInt32LE(entry.buffer.length, 8);
    directory.writeUInt32LE(offset, 12);
    directories.push(directory);
    offset += entry.buffer.length;
  }

  return Buffer.concat([header, ...directories, ...entries.map((entry) => entry.buffer)]);
}

function toIcns(entries) {
  const chunks = entries.map((entry) => {
    const chunkHeader = Buffer.alloc(8);
    chunkHeader.write(entry.type, 0, 4, "ascii");
    chunkHeader.writeUInt32BE(entry.buffer.length + 8, 4);
    return Buffer.concat([chunkHeader, entry.buffer]);
  });
  const totalSize = 8 + chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const header = Buffer.alloc(8);
  header.write("icns", 0, 4, "ascii");
  header.writeUInt32BE(totalSize, 4);
  return Buffer.concat([header, ...chunks]);
}

function buildContainers() {
  const icoSizes = [16, 32, 48, 64, 128, 256];
  const icoEntries = icoSizes.map((size) => ({
    size,
    buffer: readPng(size)
  }));
  writeFileSync(icoPath, toIco(icoEntries));

  // Keep the transparent silver drop as a native macOS app/Dock icon.
  // The native iconset includes standard and Retina sizes, including the
  // small sizes used in menus, Finder and the Dock.
  if (process.platform === "darwin") {
    execFileSync("/usr/bin/iconutil", ["-c", "icns", iconsetDir, "-o", icnsPath], {
      stdio: "inherit"
    });
  } else {
    const icnsEntries = [
      { type: "icp4", buffer: readPng(16) },
      { type: "icp5", buffer: readPng(32) },
      { type: "icp6", buffer: readPng(64) },
      { type: "ic07", buffer: readPng(128) },
      { type: "ic08", buffer: readPng(256) },
      { type: "ic09", buffer: readPng(512) },
      { type: "ic10", buffer: readPng(1024) },
      { type: "ic11", buffer: readPng(32) },
      { type: "ic12", buffer: readPng(64) },
      { type: "ic13", buffer: readPng(256) },
      { type: "ic14", buffer: readPng(512) }
    ];
    writeFileSync(icnsPath, toIcns(icnsEntries));
  }
}

function readPng(size) {
  return readFileSync(resolve(pngDir, `app-icon-${size}.png`));
}

function ensureCleanDirectories() {
  rmSync(releaseDir, { recursive: true, force: true });
  ensureDir(releaseDir);
  ensureDir(pngDir);
  ensureDir(winDir);
  ensureDir(macDir);
  ensureDir(iconsetDir);
}

ensureCleanDirectories();

if (process.platform === "win32") {
  stageMasterPng();
  resizePngsOnWindows();
} else if (process.platform === "darwin") {
  stageMasterPng();
  resizePngsOnMac();
} else {
  throw new Error(`Release asset generation is supported on Windows and macOS, not ${process.platform}.`);
}

buildContainers();
console.log(`Release assets generated under ${releaseDir}`);
