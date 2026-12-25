import { normalizeTone, resolveSmartScene, SMART_ROTATION_MS, SMART_TRANSITION_DS, SMART_GRADIENT_PALETTE, SMART_SAFE_EFFECTS, type LightingTone, type SmartResolution } from "./smartLighting";
export type LightingSceneId = "idle" | "thinking" | "speaking" | "complete" | "error";

export interface LightingSceneSettings {
  enabled: boolean;
  color: string;
  // Legacy callers can still supply one color. A selected group is authoritative.
  colorGroups?: string[][];
  colorGroupIndex?: number;
  palette?: string;
  effect: string;
  brightness: number;
  speed: number;
  intensity: number;
  /** WLED effect-specific manual controls; omitted values keep firmware defaults. */
  custom1?:number;
  custom2?:number;
  custom3?:number;
  check1?:boolean;
  check2?:boolean;
  check3?:boolean;
}

export interface LightingSettings {
  enabled: boolean;
  smartEnabled: boolean;
  smartHolidays: boolean;
  smartBrightnessMin?:number;
  smartBrightnessMax?:number;
  endpoint: string;
  speechCompleteHoldMs: number;
  errorAlarmAfterMs: number;
  sleepEnabled: boolean;
  sleepAfterMs: number;
  scenes: Record<LightingSceneId, LightingSceneSettings>;
}

export interface LightingActionResult {
  ok: boolean;
  skipped?: boolean;
  error?: string;
}

export interface LightingDeviceInfo {
  available: boolean;
  enabled: boolean;
  endpoint: string;
  deviceName: string | null;
  effects: string[];
  palettes: string[];
  palettePreviews: Record<string, WledPalettePreview>;
  effectDetails: LightingEffectDetail[];
  currentState: LightingSceneId;
  visual: LightingVisualState;
  error?: string;
}

export type WledPaletteStop = [number,number,number,number];
export type WledPaletteToken = "r"|"c1"|"c2"|"c3";
export type WledPalettePreview = Array<WledPaletteStop|WledPaletteToken>;
export type LightingSliderKey = "speed"|"intensity"|"custom1"|"custom2"|"custom3";
export type LightingToggleKey = "check1"|"check2"|"check3";
export interface LightingEffectSlider {
  key:LightingSliderKey;label:string;min:number;max:number;defaultValue?:number;
}
export interface LightingEffectToggle {
  key:LightingToggleKey;label:string;defaultValue?:boolean;
}
export interface LightingEffectDetail {
  id: number; name: string; colors: number; palette: boolean;
  sliders:LightingEffectSlider[];
  toggles:LightingEffectToggle[];
  colorSlots:Array<{index:number;label:string}>;
  defaultPalette?:number;
}

export interface LightingVisualState {
  color: string; colors?: string[]; palette?: string; brightness: number; effect: string; on: boolean;
  connection: "confirmed" | "acknowledged" | "offline" | "disabled";
  scene: LightingSceneId; smart: boolean; label: string | null; holiday: string | null;
}
const DEFAULT_ENDPOINT = "http://wled.local";
const DEFAULT_EFFECTS = ["Solid", "Breathe", "Blink", "Fade", "Rainbow", "Colorloop", "Scan"] as const;
const DEFAULT_TRANSITION = 7;
const MANUAL_PREVIEW_MS=9000;
const RECOVERY_DELAYS_MS=[3000,8000,20000] as const;
const DEFAULT_PALETTES=["Default","* Random Cycle","* Color 1","* Colors 1&2","* Color Gradient","* Colors Only"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function clampByte(value: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(0, Math.min(255, Math.round(value)));
}

function clampPositive(value: number, fallback: number, max: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(1, Math.min(max, Math.round(value)));
}

function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") {
    return fallback;
  }

  const trimmed = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }

  if (/^[0-9a-f]{6}$/i.test(trimmed)) {
    return `#${trimmed.toLowerCase()}`;
  }

  return fallback;
}

function sanitizeEndpoint(value: unknown): string {
  if (typeof value !== "string") {
    return DEFAULT_ENDPOINT;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return DEFAULT_ENDPOINT;
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;

  try {
    const url = new URL(withScheme);
    url.hash = "";
    return url.toString().replace(/\/$/, "");
  } catch {
    return DEFAULT_ENDPOINT;
  }
}

function defaultLightingSettings(): LightingSettings {
  return {
    enabled: false,
    smartEnabled: true,
    smartHolidays: true,
    smartBrightnessMin:20,
    smartBrightnessMax:96,
    endpoint: DEFAULT_ENDPOINT,
    speechCompleteHoldMs: 4200,
    errorAlarmAfterMs: 120000,
    sleepEnabled: true,
    sleepAfterMs: 60 * 60 * 1000,
    scenes: {
      idle: {
        enabled: true,
        color: "#163b45",
        effect: "Solid",
        brightness: 36,
        speed: 64,
        intensity: 92
      },
      thinking: {
        enabled: true,
        color: "#68a8ff",
        effect: "Phased",
        brightness: 168,
        speed: 58,
        intensity: 134
      },
      speaking: {
        enabled: true,
        color: "#d9b894",
        effect: "Flow",
        brightness: 188,
        speed: 96,
        intensity: 146
      },
      complete: {
        enabled: true,
        color: "#d5b277",
        effect: "Sweep",
        brightness: 214,
        speed: 82,
        intensity: 164
      },
      error: {
        enabled: true,
        color: "#ff2d2d",
        effect: "Blink",
        brightness: 255,
        speed: 180,
        intensity: 255
      }
    }
  };
}

function normalizeColorGroups(value:unknown,color:string):string[][] {
  if(!Array.isArray(value))return [[color]];
  const groups:string[][]=[];
  for(const item of value.slice(0,12)){
    if(!Array.isArray(item))continue;
    const group=item.slice(0,3).map(c=>normalizeHexColor(c,"")).filter(Boolean);
    if(group.length)groups.push(group);
  }
  return groups.length?groups:[[color]];
}

export function sceneColors(scene:LightingSceneSettings):string[]{
  const groups=normalizeColorGroups(scene.colorGroups,normalizeHexColor(scene.color,"#000000"));
  const index=Math.max(0,Math.min(groups.length-1,Math.floor(scene.colorGroupIndex||0)));
  return [...groups[index]];
}

function sceneSettingsFromRaw(
  rawValue: unknown,
  fallback: LightingSceneSettings
): LightingSceneSettings {
  const raw = isRecord(rawValue) ? rawValue : {};

  const legacyColor=normalizeHexColor(raw.color,fallback.color);
  const groups=normalizeColorGroups(raw.colorGroups,legacyColor);
  const idx=Math.max(0,Math.min(groups.length-1,Number.isFinite(Number(raw.colorGroupIndex))?Math.floor(Number(raw.colorGroupIndex)):0));
  const palette=typeof raw.palette==="string" && raw.palette.trim()
    ? raw.palette.trim().slice(0,120) : groups[idx].length>1?SMART_GRADIENT_PALETTE:"Default";
  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : fallback.enabled,
    color: groups[idx][0], colorGroups:groups, colorGroupIndex:idx, palette,
    effect: typeof raw.effect === "string" && raw.effect.trim() ? raw.effect.trim() : fallback.effect,
    brightness: clampByte(Number(raw.brightness), fallback.brightness),
    speed: clampByte(Number(raw.speed), fallback.speed),
    intensity: clampByte(Number(raw.intensity), fallback.intensity),
    ...(typeof raw.custom1==="number"&&Number.isFinite(raw.custom1)?{custom1:clampByte(raw.custom1,128)}:{}),
    ...(typeof raw.custom2==="number"&&Number.isFinite(raw.custom2)?{custom2:clampByte(raw.custom2,128)}:{}),
    ...(typeof raw.custom3==="number"&&Number.isFinite(raw.custom3)?{custom3:Math.max(0,Math.min(31,Math.round(raw.custom3)))}:{}),
    ...(typeof raw.check1==="boolean"?{check1:raw.check1}:{}),
    ...(typeof raw.check2==="boolean"?{check2:raw.check2}:{}),
    ...(typeof raw.check3==="boolean"?{check3:raw.check3}:{})
  };
}

export function normalizeLightingSettings(settings: Record<string, unknown>): LightingSettings {
  const defaults = defaultLightingSettings();
  const lighting = isRecord(settings.lighting) ? settings.lighting : {};
  const scenes = isRecord(lighting.scenes) ? lighting.scenes : {};
  const smartMax=Math.min(112,clampByte(typeof lighting.smartBrightnessMax==="number"?lighting.smartBrightnessMax:NaN,96));
  const smartMin=Math.min(smartMax,clampByte(typeof lighting.smartBrightnessMin==="number"?lighting.smartBrightnessMin:NaN,20));

  return {
    enabled: typeof lighting.enabled === "boolean" ? lighting.enabled : typeof lighting.endpoint === "string" && lighting.endpoint.trim().length > 0,
    smartEnabled: typeof lighting.smartEnabled==="boolean"?lighting.smartEnabled:defaults.smartEnabled,
    smartHolidays: lighting.smartHolidays !== false,
    smartBrightnessMin:smartMin,
    smartBrightnessMax:smartMax,
    endpoint: sanitizeEndpoint(lighting.endpoint),
    speechCompleteHoldMs: clampPositive(
      Number(lighting.speechCompleteHoldMs),
      defaults.speechCompleteHoldMs,
      60000
    ),
    errorAlarmAfterMs: clampPositive(
      Number(lighting.errorAlarmAfterMs),
      defaults.errorAlarmAfterMs,
      24 * 60 * 60 * 1000
    ),
    sleepEnabled:
      typeof lighting.sleepEnabled === "boolean" ? lighting.sleepEnabled : defaults.sleepEnabled,
    sleepAfterMs: clampPositive(Number(lighting.sleepAfterMs), defaults.sleepAfterMs, 24 * 60 * 60 * 1000),
    scenes: {
      idle: sceneSettingsFromRaw(scenes.idle, defaults.scenes.idle),
      thinking: sceneSettingsFromRaw(scenes.thinking, defaults.scenes.thinking),
      speaking: sceneSettingsFromRaw(scenes.speaking, defaults.scenes.speaking),
      complete: sceneSettingsFromRaw(scenes.complete, defaults.scenes.complete),
      error: sceneSettingsFromRaw(scenes.error, defaults.scenes.error)
    }
  };
}

function colorToRgbTuple(color: string): [number, number, number] {
  const hex = normalizeHexColor(color, "#000000").slice(1);
  return [
    Number.parseInt(hex.slice(0, 2), 16),
    Number.parseInt(hex.slice(2, 4), 16),
    Number.parseInt(hex.slice(4, 6), 16)
  ];
}

async function fetchDeviceJson(endpoint: string): Promise<{
  effects: string[];
  palettes: string[];
  deviceName: string | null;
  state: unknown;
}> {
  const response = await fetch(`${endpoint}/json`, {
    method: "GET", signal: AbortSignal.timeout(2500)
  });

  if (!response.ok) {
    throw new Error(`WLED responded with ${response.status}.`);
  }

  const payload = (await response.json()) as {
    info?: {
      name?: string;
    };
    effects?: unknown[];
    palettes?: unknown[];
    state?: unknown;
  };

  return {
    effects: Array.isArray(payload.effects)
      ? payload.effects.map(entry => typeof entry === "string" && entry.trim() ? entry : "RSVD")
      : [...DEFAULT_EFFECTS],
    palettes:Array.isArray(payload.palettes)?payload.palettes.map(p=>typeof p==="string"?p:"RSVD"):[...DEFAULT_PALETTES],
    deviceName: typeof payload.info?.name === "string" ? payload.info.name : null,
    state: payload.state
  };
}

function resolveEffectIndex(effectName: string, effects: string[]): number {
  if (/^\d+$/.test(effectName.trim())) {
    return clampByte(Number.parseInt(effectName, 10), 0);
  }

  const index = effects.findIndex((entry) => entry.toLowerCase() === effectName.trim().toLowerCase());
  return index >= 0 ? index : 0;
}

// Firmware /json/fxdata strings are position-sensitive. Empty slots are not
// controls. "!" means use the generic label, and firmware defaults live in
// the fifth section (sx/ix/c1..3/o1..3). custom3 is a 5-bit field.
const sliderFields = [
  ["speed","sx","Speed",255],["intensity","ix","Intensity",255],
  ["custom1","c1","Custom 1",255],["custom2","c2","Custom 2",255],["custom3","c3","Custom 3",31]
] as const;
const toggleFields = [
  ["check1","o1","Option 1"],["check2","o2","Option 2"],["check3","o3","Option 3"]
] as const;
export function parseEffectDetails(effects:string[],data:unknown):LightingEffectDetail[]{
  return effects.map((name,id)=>{
    const raw=Array.isArray(data)&&typeof data[id]==="string"?data[id] as string:null;
    if(id===0)return {id,name,colors:1,palette:false,sliders:[],toggles:[],colorSlots:[{index:0,label:"Color 1"}]};
    // On old firmware retain only the two original controls, never fabricate
    // support for three extras or toggle switches.
    if(raw===null)return {id,name,colors:3,palette:true,sliders:[
      {key:"speed",label:"Speed",min:0,max:255},{key:"intensity",label:"Intensity",min:0,max:255}
    ],toggles:[],colorSlots:[{index:0,label:"Color 1"},{index:1,label:"Color 2"},{index:2,label:"Color 3"}]};
    const sections=raw.split(";");
    const labels=(sections[0]||"").split(",");
    const defaults=new Map<string,number>();
    for(const field of (sections[4]||"").split(",")){
      const pair=field.match(/^([a-z0-9]+)=(-?\d+)$/);
      if(pair)defaults.set(pair[1],Number(pair[2]));
    }
    const sliders:LightingEffectSlider[]=sliderFields.flatMap(([key,wire,standard,max],i)=>{
      const label=labels[i]?.trim();
      if(!label)return [];
      const d=defaults.get(wire);
      return [{key,label:label==="!"?standard:label,min:0,max,
        ...(d!==undefined?{defaultValue:Math.max(0,Math.min(max,d))}:{})}];
    });
    const toggles:LightingEffectToggle[]=toggleFields.flatMap(([key,wire,standard],i)=>{
      const label=labels[i+5]?.trim();
      if(!label)return [];
      const d=defaults.get(wire);
      return [{key,label:label==="!"?standard:label,...(d!==undefined?{defaultValue:d!==0}:{})}];
    });
    const colorSlots=(sections[1]||"").split(",").slice(0,3).flatMap((raw,index)=>{
      const label=raw.trim();
      return label?[{index,label:label==="!"?`Color ${index+1}`:label}]:[];
    });
    const pal=defaults.get("pal");
    return {id,name,colors:colorSlots.length,palette:Boolean(sections[2]?.trim()),sliders,toggles,colorSlots,
      ...(pal!==undefined?{defaultPalette:Math.max(0,Math.min(255,pal))}:{})};
  });
}

/** Read the valid leading entries from an occasionally truncated controller
 * response. Do not shift IDs; every token must occur in sequence. */
export function parseFxdataText(text:string):unknown[]{
  try{const parsed:unknown=JSON.parse(text);return Array.isArray(parsed)?parsed:[];}catch{}
  const prefix:unknown[]=[];
  let cursor=0;
  while(/\s/.test(text[cursor]||""))cursor++;
  if(text[cursor++]!=="[")return prefix;
  const stringToken=/"(?:\\.|[^"\\])*"/y;
  for(let i=0;i<1024;i++){
    while(/\s/.test(text[cursor]||""))cursor++;
    stringToken.lastIndex=cursor;
    const match=stringToken.exec(text);
    if(!match)break;
    let value:unknown;
    try{value=JSON.parse(match[0]);}catch{break;}
    if(typeof value!=="string")break;
    prefix.push(value);
    cursor=stringToken.lastIndex;
    while(/\s/.test(text[cursor]||""))cursor++;
    if(text[cursor++]!==",")break;
  }
  return prefix;
}
async function fetchEffectDetails(endpoint:string,effects:string[]):Promise<{details:LightingEffectDetail[];complete:boolean;known:Set<number>}>{
  try{
    const response=await fetch(`${endpoint}/json/fxdata`,{method:"GET",signal:AbortSignal.timeout(1500)});
    if(response.ok){
      const data=parseFxdataText(await response.text());
      const known=new Set(effects.map((_,i)=>i).filter(i=>typeof data[i]==="string"));
      return {details:parseEffectDetails(effects,data),complete:known.size===effects.length,known};
    }
  }catch{/* Legacy firmware: still offer original effects and color slots. */}
  return {details:parseEffectDetails(effects,null),complete:false,known:new Set()};
}

/** Preserve WLED's actual color stops/slots for the indexed palette names. */
export function parsePalettePreviewPage(data:unknown,palettes:string[]):Record<string,WledPalettePreview>{
  const result:Record<string,WledPalettePreview>=Object.create(null);
  if(!isRecord(data)||!isRecord(data.p))return result;
  for(const [id,raw] of Object.entries(data.p)){
    if(!/^\d+$/.test(id)||!Array.isArray(raw))continue;
    const name=palettes[Number(id)];
    if(!name||name==="RSVD")continue;
    const stops:WledPalettePreview=[];
    for(const s of raw.slice(0,256)){
      if(s==="r"||s==="c1"||s==="c2"||s==="c3")stops.push(s);
      else if(Array.isArray(s)&&s.length===4&&s.every(v=>typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=255)){
        stops.push([s[0],s[1],s[2],s[3]]);
      }
    }
    if(stops.length)result[name]=stops;
  }
  return result;
}

async function fetchPalettePreviews(endpoint:string,palettes:string[]):Promise<Record<string,WledPalettePreview>>{
  const result:Record<string,WledPalettePreview>=Object.create(null);
  // /json/palx page zero reports m = page count (WLED 16.0.1 has 9,
  // eight previews per page). Fetch once per unchanged palette inventory.
  // Serial reads keep the microcontroller workload bounded.
  const get=async(page:number):Promise<unknown>=>{
    const response=await fetch(`${endpoint}/json/palx?page=${page}`,{method:"GET",signal:AbortSignal.timeout(1200)});
    if(!response.ok)throw new Error("Palette preview unavailable.");
    return response.json();
  };
  try{
    const first=await get(0);
    Object.assign(result,parsePalettePreviewPage(first,palettes));
    const count=isRecord(first)&&typeof first.m==="number"&&Number.isInteger(first.m)?first.m:1;
    const pages=Math.max(1,Math.min(32,Math.ceil(palettes.length/8),count));
    for(let page=1;page<pages;page++)Object.assign(result,parsePalettePreviewPage(await get(page),palettes));
  }catch{/* Partial valid previews remain available. No invented colors. */}
  return result;
}

function resolvePaletteIndex(palette:string|undefined,palettes:string[]):number{
  const index=palettes.findIndex(p=>p.toLowerCase()===(palette||"Default").trim().toLowerCase());
  return index>=0?index:0;
}
function sceneRgb(scene:LightingSceneSettings):number[][]{
  const group=sceneColors(scene);
  const rgb=group.map(colorToRgbTuple);
  // Custom gradients have three anchors. Two configured colors interpolate
  // naturally through their midpoint rather than an unrequested black slot.
  if(rgb.length===2 && scene.palette===SMART_GRADIENT_PALETTE){
    rgb.push(rgb[0].map((v,i)=>Math.round((v+rgb[1][i])/2)) as [number,number,number]);
  }
  while(rgb.length<3)rgb.push([0,0,0]);
  return rgb;
}

export function sceneEffectParameters(scene:LightingSceneSettings,detail:LightingEffectDetail|undefined,smart=false):Record<string,number|boolean>{
  const result:Record<string,number|boolean>={};
  for(const [key,wire,,max] of sliderFields){
    // Keep legacy speed/intensity compatibility if metadata is unavailable.
    const supported=detail?detail.sliders.some(d=>d.key===key):key==="speed"||key==="intensity";
    if(!supported)continue;
    if(smart&&key!=="speed"&&key!=="intensity")continue;
    const value=scene[key];
    if(typeof value==="number"&&Number.isFinite(value))result[wire]=Math.max(0,Math.min(max,Math.round(value)));
  }
  if(!smart)for(const [key,wire] of toggleFields){
    if(detail?.toggles.some(d=>d.key===key)&&typeof scene[key]==="boolean")result[wire]=scene[key]!;
  }
  return result;
}

async function postSceneToDevice(
  endpoint: string,
  scene: LightingSceneSettings,
  effects: string[],
  palettes:string[],
  details:LightingEffectDetail[],
  smart=false,
  transitionDs?:number
): Promise<void> {
  const fx=resolveEffectIndex(scene.effect,effects);
  const payload = {
    on: true,
    bri: scene.brightness,
    tt:transitionDs??(smart?SMART_TRANSITION_DS:DEFAULT_TRANSITION), // one-shot, not device-wide default
    seg: [
      {
        id: 0,
        on: true,
        col:sceneRgb(scene),
        pal:resolvePaletteIndex(scene.palette,palettes),
        fx,
        ...sceneEffectParameters(scene,details[fx],smart)
      }
    ]
  };

  const response = await fetch(`${endpoint}/json/state`, {
    method: "POST",
    signal: AbortSignal.timeout(2500),
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    throw new Error(`Failed to update WLED state (${response.status}).`);
  }
}

async function postDevicePower(endpoint: string, on: boolean): Promise<void> {
  const response = await fetch(`${endpoint}/json/state`, {
    method: "POST",
    signal: AbortSignal.timeout(2500),
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ on })
  });

  if (!response.ok) {
    throw new Error(`Failed to update WLED power state (${response.status}).`);
  }
}

function deviceVisual(raw: unknown, effects: string[], state: LightingVisualState, palettes:string[]=DEFAULT_PALETTES): LightingVisualState | null {
  if (!isRecord(raw) || typeof raw.on !== "boolean" || typeof raw.bri !== "number" || !Array.isArray(raw.seg)) return null;
  const seg = raw.seg.find(s => isRecord(s) && s.id === 0) || raw.seg[0];
  if (!isRecord(seg)) return null;
  const rgb = Array.isArray(seg.col) && Array.isArray(seg.col[0]) ? seg.col[0] : null;
  if (!rgb || rgb.length < 3 || !rgb.slice(0,3).every(x => typeof x === "number" && Number.isFinite(x))) return null;
  const toHex=(triplet: number[])=>"#" + triplet.slice(0,3).map(x=>clampByte(x,0).toString(16).padStart(2,"0")).join("");
  const color=toHex(rgb);
  const colors=(seg.col as unknown[]).filter((c):c is number[]=>Array.isArray(c)&&c.length>=3&&c.slice(0,3).every(n=>typeof n==="number"&&Number.isFinite(n))).map(toHex);
  const palette=typeof seg.pal==="number"?palettes[seg.pal]||"Default":state.palette||"Default";
  const fx = typeof seg.fx === "number" ? (effects[seg.fx] || "Solid") : "Solid";
  const same = state.color === color && state.effect === fx && state.brightness === raw.bri;
  return {...state,color,colors,palette,brightness:clampByte(raw.bri,0),effect:fx,on:raw.on && seg.on!==false,connection:"confirmed",smart:same && state.smart,label:same?state.label:null,holiday:same?state.holiday:null};
}
type LightingMetadata={endpoint:string;effects:string[];palettes:string[];effectDetails:LightingEffectDetail[];
  palettePreviews:Record<string,WledPalettePreview>;previewAt:number|null;detailsComplete:boolean;detailsAt:number;deviceName:string|null;at:number};
type ApplyOptions={force?:boolean;ignoreEnabled?:boolean;manualPreview?:boolean;rotation?:boolean;recoveryPlan?:PendingRecovery};
type PendingRecovery={scene:LightingSceneId;settings:LightingSettings;fingerprint:string;baseState:LightingSceneId;attempt:number;waitingForReadback:boolean;generation:number};

export class WledLightingController {
  private currentState: LightingSceneId = "idle";
  private completeTimer: NodeJS.Timeout | null = null;
  private completeEpoch=0;
  private previewTimer:NodeJS.Timeout|null=null;
  private previewActive=false;
  private previewGeneration=0;
  private workflowSettings:LightingSettings|null=null;
  private workflowFingerprint:string|null=null;
  private disposed=false;
  private recoveryTimer:NodeJS.Timeout|null=null;
  private recoveryGeneration=0;
  private recovery:PendingRecovery|null=null;
  private rotationTimer: NodeJS.Timeout | null = null;
  private rotationEpoch=0;
  private rotationStep=0;
  private rotationSettings:LightingSettings|null=null;
  private sleeping = false;
  private realAlarmActive=false;
  private replyText = "";
  private replyTone: LightingTone | null = null;
  private metadata: LightingMetadata | null = null;
  private metadataQueue:Promise<unknown>=Promise.resolve();
  private lastKey = "";
  private queue: Promise<unknown>=Promise.resolve();
  private visualEpoch=0;
  private visual: LightingVisualState = {color:"#8785f4",brightness:0,effect:"Solid",on:false,connection:"offline",scene:"idle",smart:false,label:null,holiday:null};
  public constructor(private readonly onVisual?: (state: LightingVisualState) => void,private readonly seed=Math.floor(Math.random()*0xffffffff)>>>0) {}
  public setReplyContext(text: string, tone?: unknown): void { this.replyText=text.slice(0,32000); this.replyTone=normalizeTone(tone); }
  public clearReplyContext(): void { this.replyText=""; this.replyTone=null; }
  public getVisualState(): LightingVisualState { return {...this.visual, ...(this.visual.colors?{colors:[...this.visual.colors]}:{})}; }
  private setVisual(state: LightingVisualState): void {
    ++this.visualEpoch;
    if (JSON.stringify(state)!==JSON.stringify(this.visual)) { this.visual=state; this.onVisual?.(this.getVisualState()); }
  }
  private enqueue<T>(operation:()=>Promise<T>):Promise<T>{
    const next=this.queue.then(operation,operation);
    this.queue=next.catch(()=>undefined);
    return next;
  }
  private getMetadata(endpoint:string,force=false,includePreviews=false):Promise<LightingMetadata>{
    // Scene switches (especially brief speech) need no fresh palette preview
    // catalog. A compatible confirmed catalog remains sufficient even while
    // a slower full UI refresh is pending; never queue behind its many pages.
    if(!force&&!includePreviews&&this.metadata?.endpoint===endpoint)return Promise.resolve(this.metadata);
    // UI reads and AI updates share one metadata pipeline. Avoid simultaneous
    // large /json and /json/fxdata responses on the embedded controller.
    const next=this.metadataQueue.then(()=>this.loadMetadata(endpoint,force,includePreviews));
    this.metadataQueue=next.catch(()=>undefined);
    return next;
  }
  private async loadMetadata(endpoint: string, force = false, includePreviews=false):Promise<LightingMetadata> {
    const cached=this.metadata?.endpoint===endpoint?this.metadata:null;
    const previewsDue=includePreviews&&cached&&(cached.previewAt===null||
      (Object.keys(cached.palettePreviews).length<cached.palettes.length&&Date.now()-cached.previewAt>=300_000)||
      (!cached.detailsComplete&&Date.now()-cached.detailsAt>=30_000));
    if(!force && cached && Date.now()-cached.at<60_000&&!previewsDue) return cached;
    const visualEpoch=this.visualEpoch;
    const info=await fetchDeviceJson(endpoint);
    const compatibleCache=this.metadata?.endpoint===endpoint && JSON.stringify(this.metadata.effects)===JSON.stringify(info.effects);
    let effectDetails=compatibleCache?this.metadata!.effectDetails:undefined;
    let detailsComplete=compatibleCache?this.metadata!.detailsComplete:false;
    let detailsAt=compatibleCache?this.metadata!.detailsAt:0;
    // Do not cache transient truncated responses forever. Retry only on a
    // device-info request every >=30 seconds until all entries are valid.
    if(!effectDetails||(includePreviews&&!detailsComplete&&Date.now()-detailsAt>=30_000)){
      const loaded=await fetchEffectDetails(endpoint,info.effects);
      if(!effectDetails||loaded.complete){
        effectDetails=loaded.details;
        detailsComplete=loaded.complete;
      }else{
        // Preserve earlier known controls beyond a shorter response.
        effectDetails=effectDetails.map((old,i)=>loaded.known.has(i)?loaded.details[i]:old);
      }
      detailsAt=Date.now();
    }
    const paletteCache=this.metadata?.endpoint===endpoint&&JSON.stringify(this.metadata.palettes)===JSON.stringify(info.palettes);
    let palettePreviews=paletteCache?this.metadata!.palettePreviews:{};
    let previewAt=paletteCache?this.metadata!.previewAt:null;
    // Catalog is static for this device/firmware. Retry incomplete old-firmware
    // previews at most once every five minutes; never fetch from the AI timer.
    if(includePreviews&&(previewAt===null||
      (Object.keys(palettePreviews).length<info.palettes.length&&Date.now()-previewAt>=300_000))){
      const previews=await fetchPalettePreviews(endpoint,info.palettes);
      palettePreviews={...palettePreviews,...previews};
      previewAt=Date.now();
    }
    this.metadata={endpoint,effects:info.effects,palettes:info.palettes,effectDetails,palettePreviews,previewAt,detailsComplete,detailsAt,
      deviceName:info.deviceName,at:Date.now()};
    const parsed=deviceVisual(info.state,info.effects,this.visual,info.palettes);
    if(parsed&&visualEpoch===this.visualEpoch){
      this.setVisual(parsed);
      if(!parsed.on && this.rotationTimer!==null)this.clearSmartRotation();
    }
    return this.metadata;
  }
  private async readback(endpoint: string, effects: string[], desired: LightingVisualState,palettes:string[]=DEFAULT_PALETTES): Promise<void> {
    this.setVisual(desired);
    try {
      const response=await fetch(`${endpoint}/json/state`,{method:"GET",signal:AbortSignal.timeout(1800)});
      if(response.ok) {
        const parsed=deviceVisual(await response.json(),effects,desired,palettes);
        if(parsed) this.setVisual(parsed);
      }
    } catch {/* Command succeeded; retain acknowledged rather than claim readback. */}
  }

  public getCurrentState(): LightingSceneId { return this.currentState; }

  public async getDeviceInfo(settings: Record<string, unknown>,options:{full?:boolean;force?:boolean}={}): Promise<LightingDeviceInfo> {
    const normalized = normalizeLightingSettings(settings);
    try {
      const cached=this.metadata?.endpoint===normalized.endpoint?this.metadata:null;
      const full=options.full!==false;
      const fullDue=full&&(!cached||Date.now()-cached.at>=60_000||cached.previewAt===null||
        (!cached.detailsComplete&&Date.now()-cached.detailsAt>=30_000)||
        (Object.keys(cached.palettePreviews).length<cached.palettes.length&&Date.now()-cached.previewAt>=300_000));
      let metadata:LightingMetadata;
      if(options.force||fullDue||!cached){
        metadata=await this.getMetadata(normalized.endpoint,options.force===true,full);
      }else{
        metadata=cached;
        // The 10s visible-window poll reads only current state, not the large
        // effects/palettes inventory. No writes, and no hidden polling.
        const visualEpoch=this.visualEpoch;
        const response=await fetch(`${normalized.endpoint}/json/state`,{method:"GET",signal:AbortSignal.timeout(1800)});
        if(!response.ok)throw new Error(`WLED responded with ${response.status}.`);
        const visual=deviceVisual(await response.json(),metadata.effects,this.visual,metadata.palettes);
        if(visual&&visualEpoch===this.visualEpoch){this.setVisual(visual);if(!visual.on)this.clearSmartRotation();}
      }
      this.resumeRecoveryFromReadback(normalized);
      return {
        available: true,enabled:normalized.enabled,endpoint:normalized.endpoint,deviceName:metadata.deviceName,
        effects:metadata.effects,palettes:metadata.palettes,palettePreviews:metadata.palettePreviews,effectDetails:metadata.effectDetails,
        currentState:this.currentState,visual:this.getVisualState()
      };
    } catch (error) {
      this.setVisual({...this.visual,connection:normalized.enabled?"offline":"disabled"});
      return {
        available:false,enabled:normalized.enabled,endpoint:normalized.endpoint,deviceName:null,
        effects:[...DEFAULT_EFFECTS],palettes:[...DEFAULT_PALETTES],palettePreviews:{},effectDetails:parseEffectDetails([...DEFAULT_EFFECTS],null),
        currentState:this.currentState,visual:this.getVisualState(),
        error:error instanceof Error?error.message:"Failed to reach the WLED device."
      };
    }
  }

  /** Stop the previous temporary preview. Returns whether the hardware may
   * still be showing a preview rather than its workflow scene. */
  private clearPreview():boolean{
    if(this.previewTimer)clearTimeout(this.previewTimer);
    this.previewTimer=null;
    const active=this.previewActive;
    this.previewActive=false;
    ++this.previewGeneration;
    return active;
  }

  private schedulePreviewReturn():void{
    if(this.disposed)return;
    this.previewActive=true;
    const generation=this.previewGeneration;
    this.previewTimer=setTimeout(()=>{
      this.previewTimer=null;
      void this.enqueue(async()=>{
        const latest=this.workflowSettings;
        if(this.disposed||generation!==this.previewGeneration||!this.previewActive||!latest?.enabled||this.realAlarmActive)return;
        this.previewActive=false;
        // The settings have been considered even if the physical strip is
        // off/unavailable. A later unrelated app save must not retry the
        // deferred restore and wake it; a genuine workflow event still can.
        this.workflowFingerprint=JSON.stringify(latest);
        // A user's hardware power-off always wins over an automatic return.
        // A read failure is also not permission to turn the strip back on.
        try{
          const response=await fetch(`${latest.endpoint}/json/state`,{method:"GET",signal:AbortSignal.timeout(1800)});
          if(!response.ok)return;
          const state:unknown=await response.json();
          const mirror=deviceVisual(state,this.metadata?.effects||[...DEFAULT_EFFECTS],this.visual,this.metadata?.palettes);
          if(mirror)this.setVisual(mirror);
          if(!isRecord(state)||state.on!==true||mirror?.on===false||generation!==this.previewGeneration||this.disposed)return;
          if(this.sleeping){
            // Preview of a sleeping strip was an explicit manual wake for
            // demonstration only; put it back to the previous sleep state.
            await postDevicePower(latest.endpoint,false);
            await this.readback(latest.endpoint,this.metadata?.effects||[...DEFAULT_EFFECTS],
              {...this.visual,on:false,scene:this.currentState,connection:"acknowledged"},this.metadata?.palettes);
            return;
          }
          const result=await this.applyScene(this.currentState,latest,{force:true,rotation:true});
          if(result.ok)this.workflowFingerprint=JSON.stringify(latest);
        }catch{/* Never restore over offline/unknown physical power state. */}
      });
    },MANUAL_PREVIEW_MS);
    this.previewTimer.unref?.();
  }

  public async previewScene(sceneId: LightingSceneId, settings: Record<string, unknown>): Promise<LightingActionResult> {
    const normalized = normalizeLightingSettings(settings);
    this.clearRecovery();
    return this.enqueue(async()=>{
      if(this.disposed||!normalized.enabled)return {ok:true,skipped:true};
      this.clearRecovery();
      // A real error/alarm remains visible until the host explicitly changes state.
      if(this.realAlarmActive)return {ok:true,skipped:true};
      const previousPreview=this.clearPreview();
      const previousRotation=this.rotationTimer!==null;
      this.workflowSettings=normalized;
      this.clearSmartRotation();
      const result=await this.applyScene(sceneId,normalized,{force:true,manualPreview:true});
      // Keep workflow state and completion hold separate; a real workflow
      // event cancels this return, and another preview resets only its 9s hold.
      if((result.ok&&!result.skipped)||previousPreview)this.schedulePreviewReturn();
      else if(previousRotation&&!this.sleeping)this.scheduleSmartRotation(normalized);
      return result;
    });
  }

  public async reapplyCurrentState(settings: Record<string, unknown>, editedScene?: LightingSceneId): Promise<LightingActionResult> {
    const normalized = normalizeLightingSettings(settings);
    if(this.recovery&&this.recovery.fingerprint!==JSON.stringify(normalized))this.clearRecovery();
    return this.enqueue(async()=>{
      if(this.disposed)return {ok:true,skipped:true};
      const previous=this.workflowSettings;
      const fingerprint=JSON.stringify(normalized);
      if(this.recovery&&this.recovery.fingerprint!==fingerprint)this.clearRecovery();
      this.workflowSettings=normalized;
      if(!normalized.enabled){
        this.clearPreview();
        this.clearSmartRotation();
        this.setVisual({...this.visual,connection:"disabled",scene:this.currentState});
        this.workflowFingerprint=fingerprint;
        return {ok:true,skipped:true};
      }
      const changedEndpoint=previous!==null&&previous.endpoint!==normalized.endpoint;
      const globalChanged=previous!==null&&(
        previous.smartEnabled!==normalized.smartEnabled||previous.smartHolidays!==normalized.smartHolidays||
        previous.smartBrightnessMin!==normalized.smartBrightnessMin||previous.smartBrightnessMax!==normalized.smartBrightnessMax);
      let interrupted=(changedEndpoint||globalChanged)&&this.clearPreview();
      // A saved scene edit is an explicit request for immediate hardware
      // feedback. Inactive or AI-overridden scenes are temporary previews;
      // active manual scenes stay applied. Never auto-wake an off/sleeping
      // strip or override an actual workflow alarm.
      const sceneChanged=editedScene&&(!previous||JSON.stringify(previous.scenes[editedScene])!==JSON.stringify(normalized.scenes[editedScene]));
      if(editedScene&&sceneChanged&&!this.sleeping&&!this.realAlarmActive&&normalized.scenes[editedScene].enabled){
        const temporary=editedScene!==this.currentState||normalized.smartEnabled||resolveSmartScene(editedScene,normalized).smart;
        try{
          const r=await fetch(`${normalized.endpoint}/json/state`,{signal:AbortSignal.timeout(1800)});
          if(!r.ok)throw new Error("WLED state unavailable");
          const state:unknown=await r.json();
          const mirror=deviceVisual(state,this.metadata?.effects||[...DEFAULT_EFFECTS],this.visual,this.metadata?.palettes);
          if(mirror)this.setVisual(mirror);
          if(!isRecord(state)||state.on!==true||mirror?.on===false){
            this.workflowFingerprint=fingerprint;this.clearPreview();this.clearSmartRotation();return {ok:true,skipped:true};
          }
        }catch{return {ok:false,error:"WLED state unavailable; settings saved."};}
        if(temporary){
          this.clearPreview();this.clearSmartRotation();
          const result=await this.applyScene(editedScene,normalized,{force:true,manualPreview:true});
          if(result.ok&&!result.skipped)this.schedulePreviewReturn();
          else if(normalized.smartEnabled)this.scheduleSmartRotation(normalized);
          return result;
        }
        // If editing the active manual scene, supersede an old preview.
        interrupted=this.clearPreview()||interrupted;
      }
      // Unrelated preference saves produce no hardware request.
      if(this.previewActive||this.sleeping||(!sceneChanged&&this.workflowFingerprint===fingerprint)||this.recovery?.fingerprint===fingerprint)return {ok:true,skipped:true};
      const result=await this.applyScene(this.currentState,normalized,{force:interrupted||previous?.enabled===false||this.workflowFingerprint===null||this.visual.connection==="disabled"||changedEndpoint});
      if(result.ok)this.workflowFingerprint=fingerprint;
      return result;
    });
  }

  /** Explicitly advance the same seeded AI sequence and restart its minute. */
  public async rotateSmartNow(settings:Record<string,unknown>):Promise<LightingActionResult>{
    const normalized=normalizeLightingSettings(settings);
    return this.enqueue(async()=>{
      const scene=this.currentState;
      if(this.disposed||!normalized.enabled||!normalized.smartEnabled||this.sleeping||this.realAlarmActive||scene==="error")
        return {ok:true,skipped:true};
      try{
        const r=await fetch(`${normalized.endpoint}/json/state`,{signal:AbortSignal.timeout(1800)});
        if(!r.ok)throw new Error("WLED state unavailable");
        const state:unknown=await r.json();
        const mirror=deviceVisual(state,this.metadata?.effects||[...DEFAULT_EFFECTS],this.visual,this.metadata?.palettes);
        if(mirror)this.setVisual(mirror);
        if(!isRecord(state)||state.on!==true||mirror?.on===false){this.clearSmartRotation();return {ok:true,skipped:true};}
        this.clearRecovery();this.clearPreview();this.clearSmartRotation();
        this.workflowSettings=normalized;
        ++this.rotationStep;
        const result=await this.applyScene(scene,normalized,{force:true,rotation:true});
        if(result.ok)this.workflowFingerprint=JSON.stringify(normalized);
        else this.scheduleSmartRotation(normalized);
        return result;
      }catch(error){return {ok:false,error:error instanceof Error?error.message:"WLED state unavailable"};}
    });
  }

  public isSleeping(): boolean { return this.sleeping; }

  public async sleep(settings: Record<string, unknown>): Promise<LightingActionResult> {
    const normalized = normalizeLightingSettings(settings);
    this.clearRecovery();
    return this.enqueue(async()=>{
      if(this.realAlarmActive||this.disposed)return {ok:true,skipped:true};
      this.clearRecovery();
      this.workflowSettings=normalized;
      const interrupted=this.clearPreview();
      this.clearCompleteTimer();this.clearSmartRotation();
      if(!normalized.enabled||(this.sleeping&&!interrupted))return {ok:true,skipped:true};
      try{
        await postDevicePower(normalized.endpoint,false);
        this.sleeping=true;
        await this.readback(normalized.endpoint,this.metadata?.effects||[...DEFAULT_EFFECTS],
          {...this.visual,on:false,connection:"acknowledged"},this.metadata?.palettes);
        return {ok:true};
      }catch(error){
        return {ok:false,error:error instanceof Error?error.message:"Failed to put WLED lighting to sleep."};
      }
    });
  }

  public async wake(settings: Record<string, unknown>): Promise<LightingActionResult> {
    const normalized = normalizeLightingSettings(settings);
    this.clearRecovery();
    return this.enqueue(async()=>{
      if(this.disposed)return {ok:true,skipped:true};
      this.clearRecovery();
      this.clearPreview();
      this.workflowSettings=normalized;
      const result=await this.applyScene(this.currentState,normalized,{force:true});
      if(result.ok)this.workflowFingerprint=JSON.stringify(normalized);
      return result;
    });
  }

  private async enter(sceneId:LightingSceneId,settings:Record<string,unknown>,force=false):Promise<LightingActionResult>{
    const normalized=normalizeLightingSettings(settings);
    this.clearRecovery();
    // Cancel the old completion delay immediately, before potentially slow
    // scene work enters the serialized queue. An in-flight previous complete
    // may not arm an idle timer after a newer speaking intention.
    this.clearCompleteTimer();
    const completionEpoch=this.completeEpoch;
    return this.enqueue(async()=>{
      if(this.disposed)return {ok:true,skipped:true};
      this.clearRecovery();
      const interrupted=this.clearPreview();
      this.workflowSettings=normalized;
      this.realAlarmActive=sceneId==="error";
      const result=await this.applyScene(sceneId,normalized,{force:force||interrupted});
      if(result.ok)this.workflowFingerprint=JSON.stringify(normalized);
      if(sceneId==="complete" && result.ok && !result.skipped && completionEpoch===this.completeEpoch){
        this.completeTimer=setTimeout(()=>{
          this.completeTimer=null;
          if(completionEpoch===this.completeEpoch&&this.currentState==="complete")void this.enterIdle({lighting:this.workflowSettings??normalized});
        },normalized.speechCompleteHoldMs);
        this.completeTimer.unref?.();
      }
      return result;
    });
  }
  public enterIdle(settings:Record<string,unknown>):Promise<LightingActionResult>{return this.enter("idle",settings);}
  public enterThinking(settings:Record<string,unknown>):Promise<LightingActionResult>{return this.enter("thinking",settings);}
  // Each actual read/replay is a genuine event, even when a prior read had
  // the same effect parameters or its complete write was superseded.
  public enterSpeaking(settings:Record<string,unknown>):Promise<LightingActionResult>{return this.enter("speaking",settings,true);}
  public enterComplete(settings:Record<string,unknown>):Promise<LightingActionResult>{return this.enter("complete",settings);}
  public enterError(settings:Record<string,unknown>):Promise<LightingActionResult>{return this.enter("error",settings,true);}

  public cancelCompletionHold():void { this.clearCompleteTimer(); }

  private clearCompleteTimer(): void {
    ++this.completeEpoch;
    if(this.completeTimer){clearTimeout(this.completeTimer);this.completeTimer=null;}
  }
  private clearSmartRotation():void{
    if(this.rotationTimer)clearTimeout(this.rotationTimer);
    this.rotationTimer=null;
    this.rotationSettings=null;
    ++this.rotationEpoch;
  }
  public dispose():void{this.disposed=true;this.clearRecovery();this.clearPreview();this.clearCompleteTimer();this.clearSmartRotation();this.replyText="";this.replyTone=null;this.workflowSettings=null;}

  private clearRecovery():void{
    if(this.recoveryTimer)clearTimeout(this.recoveryTimer);
    this.recoveryTimer=null;
    this.recovery=null;
    ++this.recoveryGeneration;
  }

  private validRecovery(plan:PendingRecovery):boolean{
    return this.recovery===plan&&plan.generation===this.recoveryGeneration&&!this.disposed&&
      !this.sleeping&&!this.previewActive&&!this.realAlarmActive&&this.currentState===plan.baseState&&
      this.workflowSettings!==null&&JSON.stringify(this.workflowSettings)===plan.fingerprint;
  }

  private abandonRecovery(plan:PendingRecovery):void{
    if(this.recovery!==plan)return;
    // Consider this config handled; unrelated preference saves can't resurrect
    // a failed recovery or turn a physically-off light back on.
    this.workflowFingerprint=plan.fingerprint;
    this.clearRecovery();
  }

  private startRecovery(scene:LightingSceneId,settings:LightingSettings):void{
    if(this.disposed||this.sleeping||this.previewActive||this.realAlarmActive||!settings.enabled)return;
    this.clearRecovery();
    const plan:PendingRecovery={scene,settings,fingerprint:JSON.stringify(settings),baseState:this.currentState,
      attempt:0,waitingForReadback:false,generation:this.recoveryGeneration};
    this.recovery=plan;
    this.scheduleRecoveryAttempt(plan);
  }

  private scheduleRecoveryAttempt(plan:PendingRecovery):void{
    if(!this.validRecovery(plan))return;
    if(plan.attempt>=RECOVERY_DELAYS_MS.length){
      // No more background reads after the finite retry budget. If the UI
      // later obtains a genuine on-state, it can perform one final recovery.
      plan.waitingForReadback=true;
      return;
    }
    this.recoveryTimer=setTimeout(()=>{
      this.recoveryTimer=null;
      void this.enqueue(()=>this.performRecoveryAttempt(plan,false));
    },RECOVERY_DELAYS_MS[plan.attempt++]);
    this.recoveryTimer.unref?.();
  }

  private async performRecoveryAttempt(plan:PendingRecovery,finalAttempt:boolean):Promise<void>{
    if(!this.validRecovery(plan))return;
    let recovered=false;
    try{
      // Every retry starts with a real read-only power-state probe. Unknown or
      // inaccessible state is never permission to issue a scene POST.
      const response=await fetch(`${plan.settings.endpoint}/json/state`,{method:"GET",signal:AbortSignal.timeout(1800)});
      if(!response.ok)throw new Error("WLED recovery state unavailable");
      const state:unknown=await response.json();
      if(!this.validRecovery(plan))return;
      const mirror=deviceVisual(state,this.metadata?.effects||[...DEFAULT_EFFECTS],this.visual,this.metadata?.palettes);
      if(mirror)this.setVisual(mirror);
      if(isRecord(state)&&state.on===false||mirror?.on===false){
        this.abandonRecovery(plan);
        return;
      }
      if(!isRecord(state)||state.on!==true||!mirror)throw new Error("WLED recovery power state unconfirmed");
      const result=await this.applyScene(plan.scene,plan.settings,{force:true,rotation:true,recoveryPlan:plan});
      if(this.recovery!==plan)return;
      if(result.ok){
        if(!result.skipped&&plan.scene==="complete"){
          this.clearCompleteTimer();
          const completionEpoch=this.completeEpoch;
          this.completeTimer=setTimeout(()=>{this.completeTimer=null;
            if(completionEpoch===this.completeEpoch&&this.currentState==="complete")void this.enterIdle({lighting:this.workflowSettings??plan.settings});
          },plan.settings.speechCompleteHoldMs);
          this.completeTimer.unref?.();
        }
        this.abandonRecovery(plan);
        recovered=true;
      }
    }catch{/* No writes until reachable and confirmed on. */}
    if(!recovered&&this.validRecovery(plan)){
      if(finalAttempt)this.abandonRecovery(plan);
      else this.scheduleRecoveryAttempt(plan);
    }
  }

  private resumeRecoveryFromReadback(settings:LightingSettings):void{
    const plan=this.recovery;
    if(!plan||!this.validRecovery(plan)||plan.fingerprint!==JSON.stringify(settings)||this.visual.connection!=="confirmed")return;
    if(!this.visual.on){this.abandonRecovery(plan);return;}
    if(!plan.waitingForReadback)return;
    plan.waitingForReadback=false;
    void this.enqueue(()=>this.performRecoveryAttempt(plan,true));
  }

  private scheduleSmartRotation(settings:LightingSettings):void{
    if(this.disposed||this.previewActive)return;
    this.rotationSettings=settings;
    if(this.rotationTimer)return; // repeated speaking/bridge refreshes must not defer the minute tick
    const epoch=++this.rotationEpoch;
    this.rotationTimer=setTimeout(()=>{
      this.rotationTimer=null;
      void this.enqueue(async()=>{
        const latest=this.rotationSettings;
        const activeScene=this.currentState;
        if(epoch!==this.rotationEpoch||!latest||this.sleeping||this.realAlarmActive||activeScene==="error")return;
        // Respect an external WLED power-off. No periodic command may wake a
        // light the user has explicitly turned off, even if main UI is hidden.
        try{
          const response=await fetch(`${latest.endpoint}/json/state`,{method:"GET",signal:AbortSignal.timeout(1800)});
          if(!response.ok)throw new Error("state unavailable");
          const state:unknown=await response.json();
          const mirror=deviceVisual(state,this.metadata?.effects||[...DEFAULT_EFFECTS],this.visual,this.metadata?.palettes);
          if(mirror)this.setVisual(mirror);
          if(!isRecord(state)||state.on!==true||mirror?.on===false){
            this.clearSmartRotation();return;
          }
          if(epoch!==this.rotationEpoch||this.sleeping||this.currentState!==activeScene)return;
          ++this.rotationStep;
          const result=await this.applyScene(activeScene,latest,{force:true,rotation:true});
          if(!result.ok&&epoch===this.rotationEpoch&&this.rotationSettings)this.scheduleSmartRotation(latest);
        }catch{
          // Device offline: remain read-only and retry no sooner than a full minute.
          if(epoch===this.rotationEpoch&&this.rotationSettings)this.scheduleSmartRotation(latest);
        }
      });
    },SMART_ROTATION_MS);
    this.rotationTimer.unref?.();
  }

  private async applyScene(
    sceneId: LightingSceneId,
    settings: LightingSettings,
    options:ApplyOptions={}
  ): Promise<LightingActionResult> {
    const previousState = this.currentState;
    const wasSleeping = this.sleeping;
    if(!options.manualPreview&&previousState!==sceneId){
      // Keep the existing minute deadline when both scenes retain smart mode.
      // Preserve variety across repeated short replies: a genuine scene
      // transition advances the same seeded sequence instead of resetting it.
      ++this.rotationStep;
    }
    if(!options.manualPreview)this.currentState = sceneId;

    if (!options.ignoreEnabled && !settings.enabled) {
      this.clearSmartRotation();
      this.setVisual({...this.visual,connection:"disabled",scene:sceneId});
      return { ok: true, skipped: true };
    }
    if(wasSleeping&&sceneId==="idle"&&!options.force&&!options.ignoreEnabled){
      this.clearSmartRotation();return {ok:true,skipped:true};
    }
    const resolved: SmartResolution=resolveSmartScene(sceneId,settings,new Date(),this.replyText,this.replyTone,options.manualPreview===true,
      {seed:this.seed,step:this.rotationStep});
    let scene=resolved.scene;
    const shouldRotate=resolved.smart&&!options.manualPreview&&settings.enabled&&scene.enabled&&scene.brightness>0&&sceneId!=="error";
    if(!shouldRotate)this.clearSmartRotation();
    if (!scene.enabled) return { ok: true, skipped: true };

    try {
      const metadata=await this.getMetadata(settings.endpoint);
      // Older firmware can lack a chosen effect; use another *safe* supported
      // gradient instead of a numeric index that might identify flashing effects.
      if(resolved.smart&&!metadata.effects.includes(scene.effect)){
        scene={...scene,effect:SMART_SAFE_EFFECTS.find(fx=>metadata.effects.includes(fx))||"Solid"};
      }
      const colors=sceneColors(scene);
      const fx=resolveEffectIndex(scene.effect,metadata.effects);
      const sceneKey=JSON.stringify([settings.endpoint,sceneId,colors,scene.palette,scene.effect,scene.brightness,
        sceneEffectParameters(scene,metadata.effectDetails[fx],resolved.smart)]);
      if (!options.force && previousState===sceneId && this.lastKey===sceneKey && sceneId!=="complete" && !wasSleeping) {
        if(shouldRotate&&this.visual.on)this.scheduleSmartRotation(settings);
        return {ok:true,skipped:true};
      }
      // Rotation never overrides external power-off, including a race during
      // metadata refresh. Real scene transitions and explicit wake keep existing
      // behavior.
      if(options.rotation&&!this.visual.on){this.clearSmartRotation();return {ok:true,skipped:true};}
      // An actual user/workflow action may have canceled recovery while
      // metadata was being retrieved. Stop before issuing any stale POST.
      if(options.recoveryPlan&&this.recovery!==options.recoveryPlan){
        this.currentState=previousState;
        return {ok:true,skipped:true};
      }
      // Nine-second AI fades are good for minute rotations, not for a brief
      // reply. Enter/leave active speech with the normal ~0.7-second fade.
      const speechTransition=!options.rotation&&!options.manualPreview&&
        (sceneId==="speaking"||sceneId==="complete"||previousState==="speaking"||previousState==="complete");
      await postSceneToDevice(settings.endpoint,scene,metadata.effects,metadata.palettes,metadata.effectDetails,resolved.smart,
        speechTransition?DEFAULT_TRANSITION:undefined);
      if(!options.manualPreview){
        this.sleeping=false;
        this.currentState=sceneId;
        this.lastKey=sceneKey;
      }
      const index=resolveEffectIndex(scene.effect,metadata.effects);
      const palette=metadata.palettes[resolvePaletteIndex(scene.palette,metadata.palettes)]||"Default";
      await this.readback(settings.endpoint,metadata.effects,{color:colors[0],colors,palette,brightness:scene.brightness,
        effect:metadata.effects[index]||"Solid",on:true,connection:"acknowledged",scene:sceneId,smart:resolved.smart,label:resolved.label,holiday:resolved.holiday},metadata.palettes);
      if(shouldRotate&&this.visual.on)this.scheduleSmartRotation(settings);
      return { ok: true };
    } catch (error) {
      this.currentState=previousState;
      this.sleeping=wasSleeping;
      this.setVisual({...this.visual,connection:"offline"});
      // Only a failed genuine AI workflow apply arms a bounded recovery.
      // Scheduled rotation already has its own timer; manual preview/alarm
      // never create an unattended write.
      if(shouldRotate&&!options.rotation&&!options.manualPreview&&!this.sleeping)this.startRecovery(sceneId,settings);
      return {ok:false,error:error instanceof Error?error.message:"Failed to apply WLED lighting scene."};
    }
  }
}
