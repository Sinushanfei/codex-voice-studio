import { createElement, useEffect, useMemo, useRef, useState } from "react";
import type { OrbTheme, TypeFrame, VoiceOrbProps, VoiceOrbState } from "voice-ring";
import { VoiceOrb, resolvePreset } from "./vendor/voice-ring-live";
import type { WledPixelFrame } from "../shared/wledPixelTypes";

type Stop = [offset: number, red: number, green: number, blue: number];
interface PaletteSample {
  stops: Stop[];
  /** Perceptual display transfer of WLED's separate global brightness. */
  lightness: number;
  revision: number;
}

export interface LiveWledPalette {
  readonly revision: number;
  update(frame: WledPixelFrame): void;
  sample(immediate?: boolean): PaletteSample | null;
  subscribe(listener: () => void): () => void;
}

const FADE_MS = 75;
// The actual Peek RGB samples retain their own relative brightness. WLED
// transmits its global dimmer independently (verified on the physical lamp:
// at bri20 the live pixel channels can reach 198). Apply the dimmer once,
// using a perceptual cube-root transfer on the display, with no fixed floor.
// The screen's lightness remains meaningfully variable at all lamp levels.
export function displayLightnessFor(brightness: number | undefined, on = true): number {
  if (!on) return 0;
  const b = typeof brightness === "number" && Number.isFinite(brightness)
    ? Math.max(0,Math.min(255,brightness))/255 : 1;
  if (b === 0) return 0;
  return Math.cbrt(b);
}

/**
 * Pass the confirmed strand palette to the actual voice-ring painter. It
 * samples the latest data without a React rerender for each incoming packet.
 * Adjacent true LED values are joined by the conic gradient; temporal joins
 * span only two successive confirmed frames, never invent a rainbow.
 */
export function createLiveWledPalette(now = () => performance.now()): LiveWledPalette {
  let previous: PaletteSample | null = null;
  let target: PaletteSample | null = null;
  let changedAt = 0;
  let revision = 0;
  const listeners = new Set<() => void>();

  const sample = (immediate = false): PaletteSample | null => {
    if (!target) return null;
    const phase = Math.max(0, Math.min(1, (now() - changedAt) / FADE_MS));
    if (immediate || phase === 1 || !previous || previous.stops.length !== target.stops.length) return target;
    const start = previous, end = target;
    const mix = (a: number, b: number) => a + (b - a) * phase;
    return {
      stops: end.stops.map(([offset,r,g,b], i): Stop => {
        const p = start.stops[i];
        return [offset, mix(p[1],r), mix(p[2],g), mix(p[3],b)];
      }),
      lightness: mix(start.lightness, end.lightness),
      revision: end.revision
    };
  };

  return {
    get revision(){return revision;},
    update(frame) {
      const { status, count, pixels, on, brightness } = frame;
      if (status !== "live" || !Number.isInteger(count) || count <= 0 || count > 1024 ||
        pixels.length !== count * 3 ||
        !pixels.every(value => Number.isInteger(value) && value >= 0 && value <= 255)) {
        if(!target)return;
        previous = target = null;
        revision++;
      } else {
        const lightness = displayLightnessFor(brightness,on !== false);
        const powered = lightness > 0;
        const stops = Array.from({length: count + 1}, (_, i): Stop => {
          const offset = (i % count) * 3;
          return [i / count, powered ? pixels[offset] : 0,
            powered ? pixels[offset+1] : 0, powered ? pixels[offset+2] : 0];
        });
        // RGB remains the actual firmware value. Overall brightness modifies
        // the light intensity separately (display/LED luminance are different).
        // A settings refresh can replay the latest frame. Do not restart its
        // color transition unless its confirmed RGB samples or dimmer changed.
        if(target?.lightness===lightness&&target.stops.length===stops.length&&
          stops.every((stop,i)=>stop.every((v,j)=>v===target!.stops[i][j])))return;
        const next = { stops, lightness, revision:++revision };
        previous = powered ? sample() ?? next : next;
        target = next;
        changedAt = now();
      }
      for (const listener of listeners) listener();
    },
    sample,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }
  };
}

const originalAuraFrame = resolvePreset("aura", 200).frame;

/**
 * Official VoiceRing is exactly VoiceOrb(type="aura"). Keep upstream's full
 * geometry, deformation, follower, bloom and drawing. The live-only flag
 * tells the licensed local painter not to replace 97 true spatial stops with
 * its demo's fixed 36 interpolated points. Its angular phase is locked to
 * the physical strip (LED zero at 12 o'clock) rather than artificially spun.
 */
export function createWledVoiceFrame(palette: LiveWledPalette, staticPalette = false): TypeFrame {
  return (size, time, voice, opts) => {
    const frame = originalAuraFrame(size, time, voice, opts);
    const actual = palette.sample(staticPalette);
    if (!frame.light) return frame;
    const light = frame.light as typeof frame.light & { wledLive?: boolean; wledRevision?: number };
    // Show the original moving geometry as a muted neutral placeholder when
    // no confirmed LED data is available. No misleading demo rainbow.
    if (!actual) {
      light.stops = [[0,132,132,132],[0.5,132,132,132],[1,132,132,132]];
      light.intensity *= 0.6;
      light.look = {...light.look,core:(light.look?.core??1)*.7};
      light.fringe = 0;
      light.spec = light.spec.map(spot=>({...spot,a:spot.a*.45}));
      return frame;
    }
    light.wledLive = true;
    light.wledRevision = actual.revision;
    light.stops = actual.stops;
    light.angle = -Math.PI / 2;
    light.intensity *= actual.lightness;
    light.look = {...light.look, core: (light.look?.core ?? 1) * actual.lightness};
    light.fringe = 0; // avoid artificial cyan/red fringe over a real LED
    light.spec = light.spec.map(spot => ({...spot,a:spot.a * actual.lightness}));
    return frame;
  };
}

interface WledVoiceRingProps {
  palette: LiveWledPalette;
  state: VoiceOrbState;
  size?: number;
  level?: number | (() => number);
  paused?: boolean;
  theme?: OrbTheme;
  speed?: number;
  hoverBend?: boolean;
}

export function WledVoiceRing({
  palette, state, size=200, level, paused=false, theme="dark", speed=.65, hoverBend=true
}: WledVoiceRingProps) {
  const [revision, setRevision] = useState(0);
  const lastGeometryDraw=useRef(-Infinity);
  // Normal animation reads the newest palette on each draw. If Chromium has
  // suspended its animation loop (e.g. a just-restored or occluded view),
  // force one redraw from the newest frame without recreating the animation
  // for every packet. Reduced motion intentionally redraws only on updates.
  useEffect(() => palette.subscribe(() => {
    if(paused||performance.now()-lastGeometryDraw.current>175)setRevision(v=>v+1);
  }), [palette,paused]);
  const frame = useMemo<TypeFrame>(() => {
    const draw=createWledVoiceFrame(palette,paused);
    return (size,time,voice,opts)=>{
      lastGeometryDraw.current=performance.now();
      return draw(size,time,voice,opts);
    };
  }, [palette, paused, revision]);
  const props: VoiceOrbProps = {
    type:"aura",size,state,level,paused,theme,speed,hoverBend,frame,
    "aria-label":"WLED Voice Ring"
  };
  return createElement(VoiceOrb, props);
}
