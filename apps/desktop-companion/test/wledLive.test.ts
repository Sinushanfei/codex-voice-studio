import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { afterEach, describe, expect, it, vi } from "vitest";
import { attachWledLivePreview, parseWledRingFrame } from "../src/main/wledLive";
import type { WledPixelFrame } from "../src/shared/wledPixelTypes";

function rgbFrame(seed = 0) {
  const pixels = Array.from({length: 96 * 3}, (_, i) => (i * 13 + seed) % 256);
  return { pixels, data: new Uint8Array([0x4c, 1, ...pixels]) };
}

class FakeSocket {
  binaryType = "";
  onopen?: () => void;
  onmessage?: (e: { data: unknown }) => void;
  onclose?: () => void;
  onerror?: () => void;
  sent: string[] = [];
  closed = false;
  send(data: string) { this.sent.push(data); }
  close() { this.closed = true; this.onclose?.(); }
  open() { this.onopen?.(); }
  frame(data: unknown) { this.onmessage?.({ data }); }
}

function fixture(canRecover=async()=>false) {
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isLoading: () => false,
    getURL: () => "file:///index.html",
    send: vi.fn<(channel: string, frame: WledPixelFrame) => void>()
  });
  let visible = true;
  let minimized = false;
  const browser = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    isVisible: () => visible,
    isMinimized: () => minimized,
    webContents: contents
  });
  const settings = { lighting: { enabled: true, endpoint: "http://192.0.2.19" } };
  const sockets: FakeSocket[] = [];
  const destinations: string[] = [];
  const handle = attachWledLivePreview(browser as unknown as BrowserWindow, () => settings, url => {
    destinations.push(url);
    const ws = new FakeSocket();
    sockets.push(ws);
    return ws as unknown as WebSocket;
  },canRecover);
  return {
    handle, sockets, destinations, contents, settings,
    hide() { visible = false; browser.emit("hide"); },
    show() { visible = true; browser.emit("show"); },
    minimize() { minimized = true; browser.emit("minimize"); },
    restore() { minimized = false; browser.emit("restore"); },
    frames() { return contents.send.mock.calls.map(([, frame]) => frame); }
  };
}

describe("WLED real pixel preview", () => {
  afterEach(() => vi.useRealTimers());

  it("preserves each of the 96 RGB triples exactly in device order", () => {
    const { data, pixels } = rgbFrame();
    expect(data.byteLength).toBe(290);
    expect(parseWledRingFrame(data)).toEqual(pixels);
    expect(parseWledRingFrame(data.buffer)).toEqual(pixels);
    const padded = new Uint8Array(data.length + 12);
    padded.set(data, 4);
    expect(parseWledRingFrame(padded.subarray(4, 4 + data.length))).toEqual(pixels);
  });

  it("rejects matrix and malformed/oversized frames rather than inventing colors", () => {
    const { data } = rgbFrame();
    expect(parseWledRingFrame(new Uint8Array([0x4c, 2, 4, 4, 250, 240, 210]))).toBeNull();
    expect(parseWledRingFrame(data.subarray(0, 289))).toBeNull();
    expect(parseWledRingFrame(new Uint8Array([0x4a, 1, 4, 5, 6]))).toBeNull();
    expect(parseWledRingFrame(new Uint8Array([0x4c, 1]))).toBeNull();
    const oversized = new Uint8Array(3 * 1025 + 2);
    oversized.set([0x4c, 1]);
    expect(parseWledRingFrame(oversized)).toBeNull();
  });

  it("requests Peek only, forwards exact bytes at <=10fps, skips identical frames and preserves metadata", () => {
    vi.useFakeTimers();
    const f = fixture();
    expect(f.destinations).toEqual(["ws://192.0.2.19/ws"]);
    const ws = f.sockets[0];
    ws.open();
    expect(ws.sent).toEqual(['{"lv":true}']);
    ws.frame(JSON.stringify({state:{on:true,bri:13},info:{leds:{count:96}}}));
    const first = rgbFrame(12);
    const second = rgbFrame(98);
    ws.frame(first.data.buffer);
    expect(f.frames().at(-1)).toEqual({
      status:"live", pixels:first.pixels, count:96, on:true, brightness:13, deviceCount:96
    });
    ws.frame(second.data.buffer);
    expect(f.frames().filter(f=>f.status==="live")).toHaveLength(1);
    vi.advanceTimersByTime(100);
    ws.frame(second.data.buffer);
    expect(f.frames().filter(f=>f.status==="live")).toHaveLength(2);
    vi.advanceTimersByTime(100);
    ws.frame(second.data.buffer);
    expect(f.frames().filter(f=>f.status==="live")).toHaveLength(2);
    f.handle.dispose();
    expect(ws.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("closes connection and every timer while hidden or minimized, starts afresh on show/restore", () => {
    vi.useFakeTimers();
    const f = fixture();
    f.sockets[0].open();
    f.hide();
    expect(f.sockets[0].closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    const count = f.frames().length;
    f.sockets[0].frame(rgbFrame().data);
    vi.advanceTimersByTime(30000);
    expect(f.frames()).toHaveLength(count);
    expect(f.sockets).toHaveLength(1);
    f.show();
    expect(f.sockets).toHaveLength(2);
    f.minimize();
    expect(f.sockets[1].closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    f.restore();
    expect(f.sockets).toHaveLength(3);
    f.settings.lighting.enabled = false;
    f.handle.sync();
    expect(f.frames().at(-1)?.status).toBe("disabled");
    expect(f.sockets[2].closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    f.handle.dispose();
  });

  it("ignores reading-wave resource/subframe loads and only disconnects on a real top-level reload",()=>{
    vi.useFakeTimers();
    const f=fixture();
    const first=f.sockets[0];first.open();first.frame(rgbFrame(1).data);
    f.contents.emit("did-start-loading"); // actual Electron reading-wave event
    f.contents.emit("did-start-navigation",{isMainFrame:false,isSameDocument:false});
    f.contents.emit("did-start-navigation",{isMainFrame:true,isSameDocument:true});
    expect(first.closed).toBe(false);
    vi.advanceTimersByTime(100);first.frame(rgbFrame(11).data);
    expect(f.frames().at(-1)).toMatchObject({status:"live",pixels:rgbFrame(11).pixels});
    f.contents.emit("did-start-navigation",{isMainFrame:true,isSameDocument:false});
    expect(first.closed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    f.contents.emit("did-finish-load");
    expect(f.sockets).toHaveLength(2);
    f.handle.dispose();
  });

  it("does not steal an occupied Peek stream back after an open connection stops sending", () => {
    vi.useFakeTimers();
    const f = fixture();
    f.sockets[0].open();
    f.sockets[0].frame(rgbFrame().data);
    vi.advanceTimersByTime(5000);
    expect(f.frames().at(-1)?.status).toBe("offline");
    expect(f.sockets[0].closed).toBe(true);
    vi.advanceTimersByTime(60000);
    expect(f.sockets).toHaveLength(1);
    f.handle.sync();
    expect(f.sockets).toHaveLength(1);
    f.hide();
    f.show();
    expect(f.sockets).toHaveLength(2);
    f.handle.dispose();
  });

  it("recovers a stalled speech-era Peek when WLED confirms no other clients",async()=>{
    vi.useFakeTimers();
    const check=vi.fn(async()=>false);
    const f=fixture(check);
    const ws=f.sockets[0];ws.open();ws.frame(rgbFrame(1).data);
    vi.advanceTimersByTime(5000);
    expect(f.frames().at(-1)?.status).toBe("offline");
    await vi.advanceTimersByTimeAsync(3000);
    expect(check).toHaveBeenCalledTimes(1);
    expect(f.sockets).toHaveLength(1);
    check.mockResolvedValue(true);
    await vi.advanceTimersByTimeAsync(6000);
    expect(f.sockets).toHaveLength(2);
    f.sockets[1].open();f.sockets[1].frame(rgbFrame(14).data);
    expect(f.frames().at(-1)).toMatchObject({status:"live",pixels:rgbFrame(14).pixels});
    f.handle.dispose();
  });
  it("cancels any stale recovery in flight when hidden",async()=>{
    vi.useFakeTimers();
    let complete!: (v:boolean)=>void;
    const f=fixture(()=>new Promise(resolve=>complete=resolve));
    f.sockets[0].open();f.sockets[0].frame(rgbFrame(1).data);
    await vi.advanceTimersByTimeAsync(8000);
    expect(typeof complete).toBe("function");
    f.hide();complete(true);await Promise.resolve();await Promise.resolve();
    expect(f.sockets).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
    f.handle.dispose();
  });
  it("reconnects a stopped preview only when the user explicitly refreshes or reopens it", () => {
    vi.useFakeTimers();
    const f=fixture();
    f.sockets[0].open();
    f.sockets[0].frame(rgbFrame().data);
    vi.advanceTimersByTime(5000);
    expect(f.sockets).toHaveLength(1);
    f.handle.sync();
    expect(f.sockets).toHaveLength(1);
    f.handle.refresh();
    expect(f.sockets).toHaveLength(2);
    f.sockets[1].open();
    f.sockets[1].frame(rgbFrame(5).data);
    f.handle.refresh();
    expect(f.sockets).toHaveLength(2);
    f.hide();
    f.handle.refresh();
    expect(f.sockets).toHaveLength(2);
    f.handle.dispose();
  });

  it("retries a network failure with backoff only while visible", () => {
    vi.useFakeTimers();
    const f = fixture();
    f.sockets[0].onerror?.();
    expect(f.frames().at(-1)?.status).toBe("offline");
    vi.advanceTimersByTime(2999);
    expect(f.sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(f.sockets).toHaveLength(2);
    f.sockets[1].onerror?.();
    f.hide();
    vi.advanceTimersByTime(60000);
    expect(f.sockets).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
    f.handle.dispose();
  });
});


describe("spatial palette on the original VoiceRing aura", () => {
  it("preserves all 96 true angular RGB samples and the wrap seam", async () => {
    const { createLiveWledPalette } = await import("../src/renderer/wledPixels");
    const palette = createLiveWledPalette(() => 100);
    const {pixels}=rgbFrame(12);
    palette.update({status:"live", count:96, pixels,on:true,brightness:13,deviceCount:96});
    const sample = palette.sample();
    expect(sample?.stops).toHaveLength(97);
    expect(sample?.stops[0]).toEqual([0,pixels[0],pixels[1],pixels[2]]);
    for(let i=0;i<96;i++) expect(sample?.stops[i]).toEqual([i/96,...pixels.slice(i*3,i*3+3)]);
    expect(sample?.stops[96]).toEqual([1,pixels[0],pixels[1],pixels[2]]);
    expect(sample?.lightness).toBeCloseTo(Math.cbrt(13/255));
    palette.update({status:"offline",count:0,pixels:[]});
    expect(palette.sample()).toBeNull();
  });

  it("keeps low global brightness readable while preserving real RGB and total darkness", async () => {
    const { createLiveWledPalette, displayLightnessFor } = await import("../src/renderer/wledPixels");
    expect(displayLightnessFor(0)).toBe(0);
    expect(displayLightnessFor(255,false)).toBe(0);
    expect(displayLightnessFor(255)).toBe(1);
    expect(displayLightnessFor(10)).toBeCloseTo(.34,2);
    expect(displayLightnessFor(128)).toBeCloseTo(.795,2);
    expect(displayLightnessFor(128)).toBeGreaterThan(displayLightnessFor(10)*2);
    for(let i=1;i<=255;i++) expect(displayLightnessFor(i)).toBeGreaterThan(displayLightnessFor(i-1));
    const {pixels}=rgbFrame(12);
    pixels[0]=pixels[1]=pixels[2]=0; // an unlit physical pixel, adjacent colors still real
    const palette=createLiveWledPalette(()=>100);
    palette.update({status:"live", count:96, pixels,on:true,brightness:10,deviceCount:96});
    expect(palette.sample()?.stops[0]).toEqual([0,0,0,0]);
    expect(palette.sample()?.stops[1]).toEqual([1/96,...pixels.slice(3,6)]);
    palette.update({status:"live", count:96, pixels,on:true,brightness:0,deviceCount:96});
    expect(palette.sample()?.lightness).toBe(0);
    expect(palette.sample()?.stops.every(([,r,g,b])=>r===0&&g===0&&b===0)).toBe(true);
  });

  it("ignores repeated state-refresh frames so the received revision and color transition do not reset", async () => {
    const {createLiveWledPalette}=await import("../src/renderer/wledPixels");
    let now=0;const palette=createLiveWledPalette(()=>now);
    const a={status:"live" as const,count:96,pixels:rgbFrame(1).pixels,on:true,brightness:20};
    const b={...a,pixels:rgbFrame(100).pixels};
    palette.update(a);palette.update(b);
    const revision=palette.revision;
    now=40;palette.update(b);expect(palette.revision).toBe(revision);
    now=76;expect(palette.sample()?.stops[0].slice(1)).toEqual(b.pixels.slice(0,3));
  });

  it("interpolates only between confirmed RGB channels and extinguishes immediately", async () => {
    const { createLiveWledPalette } = await import("../src/renderer/wledPixels");
    let time=100;
    const palette=createLiveWledPalette(()=>time);
    const p1=rgbFrame(0).pixels,p2=rgbFrame(120).pixels;
    palette.update({status:"live",count:96,pixels:p1,brightness:255,on:true});
    palette.update({status:"live",count:96,pixels:p2,brightness:128,on:true});
    expect(palette.sample()?.stops[0].slice(1)).toEqual(p1.slice(0,3));
    time+=37.5;
    expect(palette.sample()?.stops[0].slice(1)).toEqual(p1.slice(0,3).map((v,i)=>(v+p2[i])/2));
    expect(palette.sample(true)?.stops[0].slice(1)).toEqual(p2.slice(0,3));
    time+=37.5;
    expect(palette.sample()?.stops[0].slice(1)).toEqual(p2.slice(0,3));
    palette.update({status:"live",count:96,pixels:p2,on:false,brightness:128});
    expect(palette.sample()?.lightness).toBe(0);
    expect(palette.sample()?.stops.every(s=>s.slice(1).every(v=>v===0))).toBe(true);
  });

  it("preserves the exact upstream flowing stroke geometry, changing only the lighting palette", async () => {
    const { createLiveWledPalette, createWledVoiceFrame } = await import("../src/renderer/wledPixels");
    const { resolvePreset } = await import("voice-ring");
    const palette=createLiveWledPalette(()=>100);
    const original = resolvePreset("aura",200);
    const voice = { level:.65,bands:[.7,.5,.4] as [number,number,number],soft:.6,
      softBands:[.7,.5,.4] as [number,number,number],spectrum:new Float32Array(16),drive:4,processing:.2,spin:.4,pan:0 };
    const stock=original.frame(200,3.5,voice,original.opts);
    const live=createWledVoiceFrame(palette);
    const placeholder=live(200,3.5,voice,original.opts);
    expect(placeholder.strokes).toEqual(stock.strokes);
    expect(placeholder.light?.stops.every(([,r,g,b])=>r===g&&g===b)).toBe(true);
    expect((placeholder.light as any)?.wledLive).not.toBe(true);
    expect(placeholder.light?.fringe).toBe(0);
    palette.update({status:"live",count:96,pixels:rgbFrame(25).pixels,on:true,brightness:205});
    const painted=live(200,3.5,voice,original.opts);
    expect(painted.strokes).toEqual(stock.strokes);
    expect(painted.dots).toEqual(stock.dots);
    expect(painted.light?.stops).toHaveLength(97);
    expect(painted.light?.angle).toBe(-Math.PI/2);
    expect((painted.light as any).wledLive).toBe(true);
    expect(painted.light?.fringe).toBe(0);
  });
});
