import { describe,it,expect } from "vitest";
import { chinaHoliday,classifyLightingTone,resolveSmartScene,SMART_EFFECT,SMART_BRIGHTNESS_MAX,SMART_GRADIENT_PALETTE,SMART_SAFE_EFFECTS,normalizeSmartBrightnessRange } from "../src/main/smartLighting";
import { normalizeLightingSettings } from "../src/main/wled";
import { localizedEffect,isSelectableEffect,WLED_EFFECTS_ZH } from "../src/shared/lightingLabels";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
describe("Smart lighting calendar and tone",()=>{
  const d=(text:string)=>new Date(text+"T12:00:00+08:00");
  const settings=normalizeLightingSettings({lighting:{smartEnabled:true,smartHolidays:true}});
  it("recognizes published holiday ranges in China timezone, recurring lunar festivals and special observances",()=>{
    expect(chinaHoliday(d("2027-02-05"))?.name).toBe("春节");
    expect(chinaHoliday(d("2027-04-04"))?.name).toBe("清明节");
    expect(chinaHoliday(d("2027-09-15"))?.name).toBe("中秋节");
    expect(chinaHoliday(d("2026-12-13"))?.kind).toBe("solemn");
    expect(chinaHoliday(d("2027-09-18"))?.kind).toBe("solemn");
    expect(chinaHoliday(d("2028-10-01"))?.name).toBe("国庆节");
    expect(chinaHoliday(d("2026-12-26"))).toBeNull();
    expect(chinaHoliday(new Date("2026-12-31T16:01:00Z"))?.name).toBe("元旦");
  });
  it("distinguishes success, caution and creative, and negative words cannot be hidden by success",()=>{
    expect(classifyLightingTone("全部测试已通过")).toBe("success");
    expect(classifyLightingTone("尚未通过测试，需要注意风险")).toBe("caution");
    expect(classifyLightingTone("重新设计界面视觉和配色")).toBe("creative");
    expect(classifyLightingTone("分析 PLC 数据接口和日志")).toBe("technical");
  });
  it("uses AI tag first, never flashes, respects brightness, and preserves explicit error",()=>{
    const success=resolveSmartScene("speaking",settings,d("2026-12-26"),"普通回复","success");
    expect(success.scene.palette).toBe(SMART_GRADIENT_PALETTE);
    expect(success.scene.colorGroups?.[0].length).toBe(3);
    expect(SMART_SAFE_EFFECTS).toContain(success.scene.effect);
    expect(success.scene.brightness).toBeGreaterThanOrEqual(20);expect(success.scene.brightness).toBeLessThanOrEqual(96);
    const solemn=resolveSmartScene("speaking",settings,d("2026-12-13"),"恭喜", "success");
    expect(["Flow","Blends","Colorwaves"]).toContain(solemn.scene.effect);expect(solemn.scene.brightness).toBeLessThanOrEqual(48);expect(solemn.holiday).toBe("国家公祭日");
    expect(resolveSmartScene("error",settings,d("2027-02-05"),"庆祝").scene).toEqual(settings.scenes.error);
    expect(resolveSmartScene("speaking",settings,d("2027-02-06"),"完成").holiday).toBe("春节");
  });
  it("creates reproducible varied palettes and bounded brightness with no consecutive effect repeat",()=>{
    const options={seed:471,step:0};
    const choices=Array.from({length:25},(_,step)=>resolveSmartScene("thinking",settings,d("2026-12-26"),"",null,false,{...options,step}).scene);
    const other=Array.from({length:25},(_,step)=>resolveSmartScene("thinking",settings,d("2026-12-26"),"",null,false,{...options,step}).scene);
    expect(choices).toEqual(other);
    expect(new Set(choices.map(c=>JSON.stringify(c.colorGroups))).size).toBeGreaterThan(22);
    expect(new Set(choices.map(c=>c.brightness)).size).toBeGreaterThan(3);
    expect(new Set(choices.map(c=>c.effect)).size).toBeGreaterThan(3);
    expect(choices.every(c=>c.brightness>=20&&c.brightness<=96&&c.speed>=42&&c.speed<=72&&c.palette===SMART_GRADIENT_PALETTE)).toBe(true);
    expect(choices.every((c,i)=>i===0||c.effect!==choices[i-1].effect)).toBe(true);
    expect(choices.every(c=>!(/blink|strobe|flash/i.test(c.effect)))).toBe(true);
  });
  it("migrates old dim manual settings into an independent visible AI range while preserving manual values",()=>{
    const input=normalizeLightingSettings({lighting:{smartEnabled:true,smartHolidays:false,scenes:{idle:{brightness:13,speed:9,intensity:9},speaking:{brightness:21,speed:9}}}});
    const frames=Array.from({length:16},(_,step)=>resolveSmartScene("idle",input,d("2026-12-26"),"",null,false,{seed:934,step}).scene);
    expect(Math.min(...frames.map(s=>s.brightness))).toBeGreaterThanOrEqual(20);
    expect(Math.max(...frames.map(s=>s.brightness))).toBeGreaterThanOrEqual(90);
    expect(Math.max(...frames.map(s=>s.brightness))).toBeLessThanOrEqual(96);
    expect(frames.every((s,i)=>i===0||Math.abs(s.brightness-frames[i-1].brightness)>=20)).toBe(true);
    expect(frames.every(s=>s.speed>=42&&s.speed<=72&&s.intensity>=115)).toBe(true);
    expect(frames.every(s=>["Colorwaves","Flow","Blends","Aurora","Plasma"].includes(s.effect))).toBe(true);
    expect(input.scenes.idle).toMatchObject({brightness:13,speed:9,intensity:9});
    expect(resolveSmartScene("idle",input,d("2026-12-26"),"",null,true).scene).toMatchObject({brightness:13,speed:9,intensity:9});
  });
  it("respects custom AI bounds, explicit darkness, solemn limits and immutable alarm settings",()=>{
    expect(normalizeSmartBrightnessRange(-5,255)).toEqual({min:0,max:112});
    expect(normalizeSmartBrightnessRange(undefined,0)).toEqual({min:0,max:0});
    expect(normalizeSmartBrightnessRange(90,39)).toEqual({min:39,max:39});
    const settings=normalizeLightingSettings({lighting:{smartEnabled:true,smartHolidays:false,smartBrightnessMin:32,smartBrightnessMax:56,scenes:{idle:{brightness:13},thinking:{brightness:0}}}});
    const choices=Array.from({length:12},(_,step)=>resolveSmartScene("idle",settings,d("2026-12-26"),"",null,false,{seed:765,step}).scene);
    expect(choices.every(c=>c.brightness>=32&&c.brightness<=56)).toBe(true);
    expect(resolveSmartScene("thinking",settings,d("2026-12-26")).scene.brightness).toBe(0);
    expect(resolveSmartScene("error",settings,d("2026-12-26")).scene).toEqual(settings.scenes.error);
    const darkness=normalizeLightingSettings({lighting:{smartEnabled:true,smartBrightnessMax:0}});
    expect(resolveSmartScene("idle",darkness,d("2026-12-26")).scene.brightness).toBe(0);
  });
  it("uses the global AI brightness range for a scene explicitly set to AI even if its stale manual brightness is zero",()=>{
    const settings=normalizeLightingSettings({lighting:{smartEnabled:true,smartBrightnessMin:3,smartBrightnessMax:25,scenes:{idle:{effect:SMART_EFFECT,brightness:0}}}});
    for(let step=0;step<8;step++){
      const scene=resolveSmartScene("idle",settings,d("2026-12-26"),"",null,false,{seed:471,step}).scene;
      expect(scene.brightness).toBeGreaterThanOrEqual(3);expect(scene.brightness).toBeLessThanOrEqual(25);
    }
    expect(settings.scenes.idle.brightness).toBe(0);
  });
  it("generates many reproducible tonal colors, rather than replaying three prebuilt palettes",()=>{
    const date=d("2026-12-26");
    const samples=Array.from({length:48},(_,step)=>resolveSmartScene("speaking",settings,date,"接口测试已完成","technical",false,{seed:42,step}).scene);
    expect(new Set(samples.map(s=>s.colorGroups?.[0].join(","))).size).toBeGreaterThan(45);
    expect(samples.every(s=>s.colorGroups?.[0].length===3&&new Set(s.colorGroups?.[0]).size===3)).toBe(true);
    const other=Array.from({length:48},(_,step)=>resolveSmartScene("speaking",settings,date,"", "technical",false,{seed:43,step}).scene);
    expect(other.some((s,i)=>s.color!==samples[i].color)).toBe(true);
    const names=JSON.parse(readFileSync(resolve(process.cwd(),"test/fixtures/wled-effects.json"),"utf8")) as string[];
    expect(samples.every(s=>names.includes(s.effect)&&!(/blink|strobe|flash/i.test(s.effect)))).toBe(true);
  });
  it("global toggle preserves manual scenes, independent selector turns smart on",()=>{
    const manual=normalizeLightingSettings({lighting:{smartEnabled:false}});
    expect(resolveSmartScene("speaking",manual,d("2027-02-05"),"已完成").scene).toEqual(manual.scenes.speaking);
    const selected=normalizeLightingSettings({lighting:{smartEnabled:false,smartHolidays:false,scenes:{speaking:{effect:SMART_EFFECT,brightness:21}}}});
    const result=resolveSmartScene("speaking",selected,d("2027-02-05"),"已完成");
    expect(result.smart).toBe(true);expect(result.holiday).toBeNull();expect(result.scene.brightness).toBeGreaterThan(21);expect(result.scene.brightness).toBeLessThanOrEqual(96);
    expect(resolveSmartScene("speaking",settings,d("2027-02-05"),"已完成",null,true).smart).toBe(false);
  });
});
describe("Device-specific Chinese labels",()=>{
  it("provides Chinese labels for all 220 exact firmware names; 216 selectable, reserve entries hidden",()=>{
    const names=JSON.parse(readFileSync(resolve(process.cwd(),"test/fixtures/wled-effects.json"),"utf8")) as string[];
    expect(names.length).toBe(220);expect(new Set(names.filter(isSelectableEffect)).size).toBe(216);
    expect(names.every(n=>Boolean(WLED_EFFECTS_ZH[n]))).toBe(true);
    expect(localizedEffect("Tri Fade","zh-CN")).toBe("三色渐变");
    expect(localizedEffect("Flow","en-US")).toBe("Flow");
    expect(localizedEffect("RSVD","zh-CN")).toContain("不可用");
  });
});
