import type { LightingSceneId, LightingSceneSettings, LightingSettings } from "./wled";

export const SMART_EFFECT = "__smart__";
export type LightingTone = "success" | "caution" | "technical" | "creative" | "comfort" | "neutral";

type HolidayKind = "festive" | "spring" | "moon" | "nature" | "national" | "solemn" | "community";
export interface ChinaHoliday { name: string; kind: HolidayKind; color: string; secondary: string; }
type LunarLike = { getMonth(): number; getDay(): number; getJieQi(): string; getFestivals(): string[] };
const { Solar } = require("lunar-javascript") as { Solar: { fromYmd(y: number,m: number,d: number): {getLunar(): LunarLike} } };
const fixed: Record<string, ChinaHoliday> = {};
const holiday = (name: string,kind: HolidayKind,color: string,secondary: string): ChinaHoliday => ({ name,kind,color,secondary });
const holidays = {
  newYear: holiday("元旦", "festive", "#ffe1a1", "#ff716b"),
  spring: holiday("春节", "spring", "#ef323b", "#ffc34f"),
  lantern: holiday("元宵节", "festive", "#e94b4b", "#ffd279"),
  qingming: holiday("清明节", "solemn", "#9aafa8", "#d0d5cb"),
  labor: holiday("劳动节", "community", "#d74f47", "#e6b56f"),
  dragon: holiday("端午节", "nature", "#3e9a70", "#d8bc69"),
  moon: holiday("中秋节", "moon", "#c6a164", "#8b83b7"),
  national: holiday("国庆节", "national", "#e24342", "#f4ba48"),
};
Object.assign(fixed, {
  "01-01": holidays.newYear, "03-08": holiday("妇女节", "community", "#b889c7", "#e8b7cc"),
  "03-12": holiday("植树节", "nature", "#60a878", "#a6c879"),
  "05-01": holidays.labor, "05-04": holiday("青年节", "community", "#55a8d8", "#7ddbc5"),
  "06-01": holiday("儿童节", "festive", "#efb276", "#78b9df"),
  "07-01": holiday("建党纪念日", "national", "#cb413c", "#e1b65f"),
  "08-01": holiday("建军节", "national", "#bd4b43", "#d7ad76"),
  "09-03": holiday("抗战胜利纪念日", "solemn", "#a59c8f", "#c2b99e"),
  "09-10": holiday("教师节", "community", "#78b7aa", "#e3cf9a"),
  "09-18": holiday("九一八纪念日", "solemn", "#8c96a6", "#bcbdb9"),
  "09-30": holiday("烈士纪念日", "solemn", "#9099aa", "#b8bdc7"),
  "10-01": holidays.national,
  "12-13": holiday("国家公祭日", "solemn", "#a3acbc", "#c2c7cf")
});
// Official State Council holiday notices: 2026 (国办发明电〔2025〕7号) and
// 2027 (国办发明电〔2026〕10号). Future years use actual festival dates, not
// guessed vacation periods. ISO dates are interpreted in mainland China time.
const officialRanges: Array<[string,string,ChinaHoliday]> = [
  ["2026-01-01","2026-01-03",holidays.newYear], ["2026-02-15","2026-02-23",holidays.spring],
  ["2026-04-04","2026-04-06",holidays.qingming], ["2026-05-01","2026-05-05",holidays.labor],
  ["2026-06-19","2026-06-21",holidays.dragon], ["2026-09-25","2026-09-27",holidays.moon],
  ["2026-10-01","2026-10-07",holidays.national], ["2027-01-01","2027-01-03",holidays.newYear],
  ["2027-02-05","2027-02-13",holidays.spring], ["2027-04-03","2027-04-05",holidays.qingming],
  ["2027-05-01","2027-05-05",holidays.labor], ["2027-06-09","2027-06-09",holidays.dragon],
  ["2027-09-15","2027-09-15",holidays.moon], ["2027-10-01","2027-10-07",holidays.national],
];
export function chinaHoliday(date = new Date()): ChinaHoliday | null {
  const f = new Intl.DateTimeFormat("en-CA",{ timeZone:"Asia/Shanghai",year:"numeric",month:"2-digit",day:"2-digit" });
  const parts=Object.fromEntries(f.formatToParts(date).map(v=>[v.type,v.value]));
  const key=parts.month+"-"+parts.day;
  const iso=parts.year+"-"+key;
  if (fixed[key]) return fixed[key];
  for (const [start,end,event] of officialRanges) if(iso>=start && iso<=end) return event;
  // Library uses the Chinese lunisolar calendar, including leap months and solar terms.
  try {
    const lunar=Solar.fromYmd(Number(parts.year),Number(parts.month),Number(parts.day)).getLunar();
    if(lunar.getJieQi()==="清明") return holidays.qingming;
    if(lunar.getJieQi()==="冬至") return holiday("冬至","community","#c2b18c","#a3a5c7");
    if(lunar.getFestivals().includes("除夕")) return holidays.spring;
    const lookup: Record<string,ChinaHoliday> = {
      "1-1": holidays.spring, "1-15":holidays.lantern, "5-5":holidays.dragon,
      "7-7":holiday("七夕节","community","#b977b8","#f2b4a5"),
      "8-15":holidays.moon, "12-8":holiday("腊八节","community","#b88b63","#d2bd8d"), "9-9":holiday("重阳节","nature","#d7a15f","#a69a6b")
    };
    return lookup[lunar.getMonth()+"-"+lunar.getDay()] || null;
  } catch { return null; }
}
export function normalizeTone(value: unknown): LightingTone | null {
  return typeof value==="string" && ["success","caution","technical","creative","comfort","neutral"].includes(value) ? value as LightingTone : null;
}
export function classifyLightingTone(text: string): LightingTone {
  const s=text.toLowerCase();
  // Negative/conditional evidence precedes positive keywords. No message leaves this device.
  if (/(?:未|没(?:有)?|尚未|不能|无法|不一定|不保证).{0,8}(?:成功|完成|通过|连接|验证)|失败|报错|异常|风险|谨慎|注意|不可用|warning|failed|error|risk|timeout|not (?:completed|verified|successful)/i.test(s)) return "caution";
  if (/抱歉|遗憾|难过|慰问|安慰|休息|sorry|comfort|condolence/i.test(s)) return "comfort";
  if (/已完成|已成功|已通过|验证通过|测试通过|修复成功|上线成功|全部通过|恭喜|completed successfully|passed|successfully|congratulations/i.test(s)) return "success";
  if (/设计|配色|视觉|创意|审美|艺术|界面|creative|design|visual/i.test(s)) return "creative";
  if (/代码|接口|日志|数据库|配置|分析|测试|开发|服务器|数据|程序|api|code|debug|server|database|analysis/i.test(s)) return "technical";
  return "neutral";
}
// Local semantic light composition. Manual scene brightness/speed are independent
// and never silently cap AI animation (except zero for a manual scene = darkness).
export const SMART_ROTATION_MS=60_000;
export const SMART_BRIGHTNESS_MAX=112; // hard cap, 44% of the 0..255 device range
export const SMART_DEFAULT_BRIGHTNESS_MIN=20;
export const SMART_DEFAULT_BRIGHTNESS_MAX=96;
export const SMART_TRANSITION_DS=90; // one-shot nine-second hardware fade
export const SMART_GRADIENT_PALETTE="* Color Gradient";
// Put continuously animated effects first. Palette has optional movement
// checkboxes and can appear static; it is only a late compatibility fallback.
export const SMART_SAFE_EFFECTS=["Colorwaves","Flow","Blends","Aurora","Plasma","Phased","Gradient","Tri Fade","Palette","Breathe","Solid"] as const;
export function normalizeSmartBrightnessRange(min: unknown,max: unknown):{min:number;max:number}{
  const byte=(v:unknown,fallback:number)=>{
    if(v===null||v===undefined||v==="")return fallback;
    const n=Number(v);
    return Number.isFinite(n)?Math.max(0,Math.min(SMART_BRIGHTNESS_MAX,Math.round(n))):fallback;
  };
  const ceiling=byte(max,SMART_DEFAULT_BRIGHTNESS_MAX);
  return {min:Math.min(byte(min,SMART_DEFAULT_BRIGHTNESS_MIN),ceiling),max:ceiling};
}
type ToneStyle={
  label:string;
  hue:[number,number];
  harmonies:Array<[number,number,number]>;
  saturation:[number,number];
  lightness:[number,number];
  effects:string[];
};
// Complementary or analogous anchor hues are generated anew for every step,
// rather than cycling a handful of pre-recorded hex triplets. The semantic tone
// constrains hue/saturation; seeded noise creates reproducible variation.
const tones: Record<LightingTone,ToneStyle> = {
  success:{label:"完成与成功",hue:[125,174],harmonies:[[0,32,80],[0,-29,48],[0,42,104]],saturation:[.72,.94],lightness:[.48,.66],
    effects:["Colorwaves","Flow","Aurora","Blends"]},
  caution:{label:"提醒与待确认",hue:[22,47],harmonies:[[0,-21,28],[0,15,43],[0,-35,19]],saturation:[.65,.90],lightness:[.50,.67],
    effects:["Blends","Colorwaves","Flow"]},
  technical:{label:"分析与技术",hue:[182,252],harmonies:[[0,-38,60],[0,-63,32],[0,48,101]],saturation:[.74,.96],lightness:[.47,.64],
    effects:["Colorwaves","Flow","Plasma","Phased","Blends"]},
  creative:{label:"设计与创意",hue:[252,335],harmonies:[[0,60,135],[0,-75,50],[0,114,-116]],saturation:[.78,.96],lightness:[.5,.68],
    effects:["Blends","Colorwaves","Aurora","Flow","Plasma"]},
  comfort:{label:"舒缓与关怀",hue:[145,218],harmonies:[[0,27,53],[0,-30,40],[0,48,86]],saturation:[.49,.72],lightness:[.56,.70],
    effects:["Colorwaves","Blends","Flow","Aurora"]},
  neutral:{label:"日常回复",hue:[0,360],harmonies:[[0,48,124],[0,-45,72],[0,120,-104],[0,36,82]],saturation:[.71,.94],lightness:[.49,.66],
    effects:["Colorwaves","Flow","Blends","Aurora","Plasma"]},
};
const idleStyle: ToneStyle={label:"智能待机",hue:[0,360],harmonies:[[0,52,126],[0,-62,68],[0,116,-108],[0,34,88]],saturation:[.68,.92],lightness:[.50,.68],
  effects:["Colorwaves","Flow","Blends","Aurora","Plasma"]};

function hash32(s: string): number { let h=2166136261; for(let i=0;i<s.length;i++){ h=Math.imul(h^s.charCodeAt(i),16777619); } return h>>>0; }
function fraction(value:number):number{return value-Math.floor(value);}
function range([low,high]:[number,number],t:number):number{return low+(high-low)*t;}
function prng(seed:number):()=>number{
  let state=(seed>>>0)||0x9e3779b9;
  return ()=>{state^=state<<13;state^=state>>>17;state^=state<<5;return (state>>>0)/0x100000000;};
}
function hslToHex(hue:number,sat:number,light:number):string{
  const h=fraction(hue/360)*3;
  // CSS HSL conversion, with RGB constrained to byte range.
  const chroma=(1-Math.abs(2*light-1))*sat;
  const hh=h*2;
  const x=chroma*(1-Math.abs(hh%2-1));
  const channels=hh<1?[chroma,x,0]:hh<2?[x,chroma,0]:hh<3?[0,chroma,x]:hh<4?[0,x,chroma]:hh<5?[x,0,chroma]:[chroma,0,x];
  const m=light-chroma/2;
  return "#"+channels.map(n=>Math.max(0,Math.min(255,Math.round((n+m)*255))).toString(16).padStart(2,"0")).join("");
}
function rgbToHsl(hex:string):[number,number,number]{
  const [r,g,b]=[1,3,5].map(i=>Number.parseInt(hex.slice(i,i+2),16)/255);
  const max=Math.max(r,g,b),min=Math.min(r,g,b),delta=max-min,light=(max+min)/2;
  if(delta===0)return [0,0,light];
  const hue=max===r?((g-b)/delta)%6:max===g?(b-r)/delta+2:(r-g)/delta+4;
  return [fraction(hue/6)*360,delta/(1-Math.abs(2*light-1)),light];
}
function generateColors(style:ToneStyle,seed:number,step:number):string[]{
  const rand=prng((seed^hash32(String(step)))>>>0);
  const angle=fraction((seed>>>0)/0x100000000+step*.61803398875+rand()*.08);
  const hue=range(style.hue,angle);
  const harmony=style.harmonies[(step+(seed>>>0)%style.harmonies.length)%style.harmonies.length];
  // Three separated hue anchors and subtly different saturation/lightness
  // produce rich spatial gradients, visibly distinct even at 8–38% brightness.
  return harmony.map(offset=>hslToHex(hue+offset+(rand()-.5)*12,range(style.saturation,rand()),range(style.lightness,rand())));
}
function generateHolidayColors(event:ChinaHoliday,seed:number,step:number):string[]{
  const rand=prng((seed^hash32(event.name+":"+step))>>>0);
  const first=rgbToHsl(event.color),second=rgbToHsl(event.secondary);
  // Circular interpolation along the shortest hue path preserves recognizable
  // red/gold festivals and muted solemn tones instead of generating neon colors.
  const hueDelta=((second[0]-first[0]+540)%360)-180;
  const solemn=event.kind==="solemn";
  const drift=solemn?5:12;
  const amounts=[0,.43+rand()*.14,1];
  const result=amounts.map(t=>{
    const hue=first[0]+hueDelta*t+(rand()-.5)*drift;
    const saturation=first[1]+(second[1]-first[1])*t;
    const light=first[2]+(second[2]-first[2])*t;
    return hslToHex(hue,solemn?Math.min(.26,saturation+.02):Math.max(.52,Math.min(.96,saturation+(rand()-.5)*.14)),
      Math.max(.43,Math.min(.76,light+(rand()-.5)*.10)));
  });
  // Rotate anchor positions without changing ceremonial hue family.
  const rotation=step%result.length;
  return [...result.slice(rotation),...result.slice(0,rotation)];
}
function shuffled<T>(values:T[],seed:number):T[]{
  const result=[...values];const random=prng(seed);
  for(let i=result.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[result[i],result[j]]=[result[j],result[i]];}
  return result;
}
export interface SmartRotation { seed:number; step:number; }
export interface SmartResolution { scene: LightingSceneSettings; label: string | null; holiday: string | null; tone: LightingTone | null; smart: boolean; }
export function resolveSmartScene(
  sceneId: LightingSceneId, settings: LightingSettings, date = new Date(),
  replyText = "", modelTone?: LightingTone | null, manualPreview = false,
  rotation?:SmartRotation
): SmartResolution {
  const base=settings.scenes[sceneId];
  const smart=sceneId !== "error" && (base.effect===SMART_EFFECT || (!manualPreview && settings.smartEnabled));
  if(!smart) return {scene:{...base,effect:base.effect===SMART_EFFECT?"Solid":base.effect},label:null,holiday:null,tone:null,smart:false};
  const event=settings.smartHolidays ? chinaHoliday(date) : null;
  const tone=sceneId==="speaking" || sceneId==="complete" ? (modelTone || classifyLightingTone(replyText)) : null;
  const eventWins=event && (event.kind==="solemn" || !tone || (tone!=="caution" && tone!=="comfort"));
  let style:ToneStyle = tone?tones[tone]:sceneId==="thinking"?{...tones.technical,label:"思考中"}:idleStyle;
  if(eventWins && event){
    style={...style,label:event.name,effects:event.kind==="solemn"?["Blends","Colorwaves","Flow"]:["Colorwaves","Flow","Aurora","Blends"]};
  }
  const step=Math.max(0,rotation?.step??Math.floor(date.getTime()/SMART_ROTATION_MS));
  const seed=((rotation?.seed??0)^hash32(sceneId+":"+style.label))>>>0;
  const effects=shuffled(style.effects,(seed^0x7280b5d1)>>>0);
  const colors=eventWins&&event?generateHolidayColors(event,seed,step):generateColors(style,seed,step);
  const configured=normalizeSmartBrightnessRange(settings.smartBrightnessMin,settings.smartBrightnessMax);
  const solemn=Boolean(eventWins&&event?.kind==="solemn");
  const ceiling=base.effect!==SMART_EFFECT && base.brightness===0?0:Math.min(configured.max,solemn?48:SMART_BRIGHTNESS_MAX);
  const floor=Math.min(ceiling,configured.min);
  // Alternate across low/middle rungs so successive minute changes are visible.
  // Distinct settings for manual effects remain untouched.
  const levels=[.08,.86,.28,.98,.18,.70,.36,.92];
  const phase=(hash32(String(seed))%levels.length+step)%levels.length;
  const position=levels[phase];
  const sceneOffset=sceneId==="complete"?.20:sceneId==="speaking"?.12:sceneId==="thinking"?.08:0;
  const brightness=ceiling===0?0:Math.round(floor+(ceiling-floor)*(sceneOffset+(1-sceneOffset)*position));
  // Legacy manual speed can be as low as 9/255: the actual animation then
  // reads as frozen. AI uses deliberately slow-to-medium independent native
  // motion, with no flashing effects or rapid device/network updates.
  const speed=solemn?18+(step%3)*4:42+(hash32(String(seed)+":speed:"+step)%31);
  const intensity=solemn?72:115+(hash32(String(seed)+":strength:"+step)%44);
  return {scene:{...base,color:colors[0],colorGroups:[colors],colorGroupIndex:0,palette:SMART_GRADIENT_PALETTE,
    effect:effects[step%effects.length],brightness,speed,intensity},label:style.label,holiday:event?.name || null,tone,smart:true};
}
