// Rebuild the pinned, MIT-licensed voice-ring painter with a narrowly scoped
// spatial-palette extension. No changes are made to its shape or voice geometry.
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url);
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const packageDir = resolve(dirname(require.resolve("voice-ring")), "..");
const pkg = JSON.parse(readFileSync(resolve(packageDir, "package.json"), "utf8"));
if (pkg.version !== "0.2.0") throw new Error("Review the spatial-palette patch before upgrading voice-ring");
const original = readFileSync(resolve(packageDir, "dist", "index.es.js"), "utf8");
let source = original;
const patch = (from, to) => {
  if (source.split(from).length !== 2) throw new Error("Original painter differs from the pinned release; review this patch");
  source = source.replace(from, to);
};
patch(
  "const h = Vs(Ks(Ws(Xs(e.stops, c), t, o, r, e.green)), Math.round(c.cycles)), i = Wn(n, e, h)",
  "const h = e.wledLive ? e.stops : Vs(Ks(Ws(Xs(e.stops, c), t, o, r, e.green)), Math.round(c.cycles)), i = Wn(n, e, h)"
);
// In live mode, keep the original glass light spot but tint it to the actual
// nearby LED, instead of inventing a white specular colour on a dark LED.
patch(
  'A.addColorStop(0, "rgba(255,255,255,1)"), A.addColorStop(0.35, "rgba(255,255,255,0.45)"), A.addColorStop(1, "rgba(255,255,255,0)"), n.strokeStyle = A',
  'const wledSpot = e.wledLive ? e.stops[Math.min(e.stops.length-2, Math.floor((((Math.atan2(b.y-e.cy,b.x-e.cx)-e.angle)/(2*Math.PI))%1+1)%1*(e.stops.length-1)))].slice(1) : [255,255,255];\n      A.addColorStop(0, "rgba("+wledSpot.join(",")+",1)"), A.addColorStop(0.35, "rgba("+wledSpot.join(",")+",0.45)"), A.addColorStop(1, "rgba("+wledSpot.join(",")+",0)"), n.strokeStyle = A'
);
// The original animation cap is 62fps. 31fps gives approximately 30fps on a
// 60Hz screen, without changing its motion or running background animations.
patch("Ie = 1e3 / 62;", "Ie = 1e3 / 31;");
// Record a real painter invocation after the stroke/halo has been rendered,
// distinguishing an incoming LED packet from a displayed on-screen revision.
patch(
  "ae(Nt, dt, et, us, dt.light || dt.tube ? st : void 0, gs);",
  "ae(Nt, dt, et, us, dt.light || dt.tube ? st : void 0, gs);\n      if (dt.light?.wledLive && Number.isInteger(dt.light.wledRevision)) { const stamp = String(dt.light.wledRevision); if (nt.dataset.wledPaintedRevision !== stamp) nt.dataset.wledPaintedRevision = stamp; } else if (nt.dataset.wledPaintedRevision) delete nt.dataset.wledPaintedRevision;"
);
const license = readFileSync(resolve(packageDir, "LICENSE"), "utf8");
const banner = "/*! voice-ring 0.2.0 (Jakub Antalik / Libraries.dev)\n" +
  "Source https://github.com/Jakubantalik/Libraries.dev/tree/main/packages/voice-ring\n" +
  "Original ES bundle SHA256 " + createHash("sha256").update(original).digest("hex") + "\n" +
  "Local patches: actual WLED spatial stops (no 36-stop resampling), LED-tinted glass specular light, visible 31fps cap, actual painted-revision marker.\n" +
  license + "\n*/\n";
const output = resolve(appDir, "src/renderer/vendor/voice-ring-live.js");
mkdirSync(dirname(output), {recursive:true});
writeFileSync(output,banner + source);
writeFileSync(resolve(dirname(output),"voice-ring-live.LICENSE.txt"),license);
console.log("Vendored official voice-ring painter with four local patches.");
