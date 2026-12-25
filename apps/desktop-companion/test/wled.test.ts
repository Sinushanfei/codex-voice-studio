import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { normalizeLightingSettings, WledLightingController,parseEffectDetails,parsePalettePreviewPage,sceneEffectParameters,parseFxdataText } from "../src/main/wled";

describe("WLED lighting settings", () => {
  it("normalizes endpoints, colors, and numeric bounds", () => {
    const settings = normalizeLightingSettings({
      lighting: {
        endpoint: "  192.0.2.20/  ",
        scenes: {
          thinking: {
            color: "AABBCC",
            brightness: 300,
            speed: -10,
            intensity: "bad"
          }
        }
      }
    });

    expect(settings.endpoint).toBe("http://192.0.2.20");
    expect(settings.scenes.thinking).toMatchObject({
      color: "#aabbcc",
      brightness: 255,
      speed: 0,
      intensity: 134
    });
  });
});

describe("WledLightingController", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/json")) {
        return new Response(JSON.stringify({ info: { name: "Mock WLED" }, effects: ["Solid", "Breathe"] }), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      return new Response(JSON.stringify(body ?? {}), { status: url.includes("fail-state") ? 500 : 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("reads device info and posts a resolved scene payload", async () => {
    const controller = new WledLightingController();
    const info = await controller.getDeviceInfo({ lighting: { endpoint: "http://mock-wled" } });
    expect(info).toMatchObject({ available: true, deviceName: "Mock WLED", effects: ["Solid", "Breathe"] });

    const result = await controller.previewScene("thinking", {
      lighting: {
        endpoint: "http://mock-wled",
        scenes: {
          thinking: {
            color: "#aabbcc",
            effect: "Breathe",
            brightness: 200,
            speed: 30,
            intensity: 40
          }
        }
      }
    });

    expect(result).toEqual({ ok: true });
    const sceneRequest = fetchMock.mock.calls.find(([url, init]) =>
      String(url).endsWith("/json/state") && init?.method === "POST"
    );
    expect(sceneRequest).toBeDefined();
    const scenePayload = JSON.parse(String(sceneRequest?.[1]?.body));
    expect(scenePayload).toMatchObject({ on: true, bri: 200 });
    expect(scenePayload.seg[0]).toMatchObject({ col: [[170, 187, 204], [0, 0, 0], [0, 0, 0]], fx: 1, sx: 30, ix: 40 });
    expect(controller.getCurrentState()).toBe("idle");
    expect(controller.getVisualState().scene).toBe("thinking");
    controller.dispose();
  });

  it("preserves the last confirmed state when a device rejects a scene", async () => {
    const controller = new WledLightingController();
    const result = await controller.previewScene("error", { lighting: { endpoint: "http://mock-wled/fail-state" } });

    expect(result.ok).toBe(false);
    expect(controller.getCurrentState()).toBe("idle");
  });

  it("keeps the device marked as sleeping when a wake scene is rejected", async () => {
    const controller = new WledLightingController();
    const settings = { lighting: { endpoint: "http://mock-wled",smartEnabled:false } };

    expect(await controller.sleep(settings)).toEqual({ ok: true });
    expect(controller.isSleeping()).toBe(true);

    fetchMock.mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/json/state") && init?.body) {
        const payload = JSON.parse(String(init.body)) as { on?: boolean };
        return new Response(JSON.stringify(payload), { status: payload.on ? 500 : 200 });
      }
      if (url.endsWith("/json")) {
        return new Response(JSON.stringify({ info: { name: "Mock WLED" }, effects: ["Solid"] }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    });

    const result = await controller.wake(settings);
    expect(result.ok).toBe(false);
    expect(controller.isSleeping()).toBe(true);
    expect(controller.getCurrentState()).toBe("idle");
  });

  it("sleeps, wakes, and returns to idle after the completion hold", async () => {
    vi.useFakeTimers();
    const controller = new WledLightingController();
    const settings = {
      lighting: {
        endpoint: "http://mock-wled",
        speechCompleteHoldMs: 5,smartEnabled:false,
        scenes: {
          complete: { enabled: true, color: "#d5b277", effect: "Solid", brightness: 120, speed: 20, intensity: 30 },
          idle: { enabled: true, color: "#163b45", effect: "Solid", brightness: 36, speed: 64, intensity: 92 }
        }
      }
    };

    expect(await controller.enterComplete(settings)).toEqual({ ok: true });
    expect(controller.getCurrentState()).toBe("complete");
    await vi.advanceTimersByTimeAsync(6);
    expect(controller.getCurrentState()).toBe("idle");

    expect(await controller.sleep(settings)).toEqual({ ok: true });
    expect(controller.isSleeping()).toBe(true);
    expect(await controller.wake(settings)).toEqual({ ok: true });
    expect(controller.isSleeping()).toBe(false);
  });
});

describe("WLED confirmed lighting mirror",()=>{
  it("updates the screen from physical WLED reported primary RGB, effect and brightness",async()=>{
    const states:any[]=[];
    const controller=new WledLightingController(s=>states.push(s));
    let on=true,bri=13,col=[135,133,244],fx=1;
    vi.stubGlobal("fetch",vi.fn(async (url:string,init?:RequestInit)=>{
      if(init?.method==="POST"){
        const body=JSON.parse(String(init.body));on=body.on;bri=body.bri??bri;
        if(body.seg){col=body.seg[0].col[0];fx=body.seg[0].fx}
        return new Response(JSON.stringify({success:true}));
      }
      const state={on,bri,seg:[{id:0,on:true,col:[col],fx}]};
      return new Response(JSON.stringify(String(url).endsWith("/json/state")?state:{effects:["Solid","Breathe","RSVD"],state,info:{name:"Mock"}}));
    }));
    try{
      const info=await controller.getDeviceInfo({lighting:{enabled:true,endpoint:"http://mock"}});
      expect(info.visual).toMatchObject({color:"#8785f4",brightness:13,effect:"Breathe",connection:"confirmed"});
      controller.setReplyContext("已完成","success");
      const settings={lighting:{endpoint:"http://mock",smartEnabled:true,smartHolidays:false,scenes:{speaking:{brightness:21}}}};
      expect((await controller.enterSpeaking(settings)).ok).toBe(true);
      const first=controller.getVisualState();expect(first).toMatchObject({connection:"confirmed",smart:true,label:"完成与成功"});
      expect(first.brightness).toBeGreaterThanOrEqual(20);
      expect(first.brightness).toBeLessThanOrEqual(96);
      controller.setReplyContext("需要确认风险","caution");
      await controller.enterSpeaking(settings);
      expect(controller.getVisualState()).toMatchObject({connection:"confirmed",smart:true,label:"提醒与待确认"});
      expect(controller.getVisualState().color).not.toBe(first.color);
      expect(states.some(s=>s.connection==="confirmed")).toBe(true);
    }finally{controller.dispose();vi.unstubAllGlobals();}
  });
});


describe("WLED multicolor gradient control",()=>{
  let controller:WledLightingController;
  let posts:any[];
  const effects=["Solid","Palette","Colorwaves","Flow","Blends","Aurora","Plasma","Phased","Blink"];
  const palettes=["Default","* Random Cycle","* Color 1","* Colors 1&2","* Color Gradient","* Colors Only","Aurora 2"];
  let state:any;
  beforeEach(()=>{
    vi.useFakeTimers();
    posts=[];controller=new WledLightingController(undefined,471);
    state={on:true,bri:25,seg:[{id:0,on:true,col:[[1,2,3],[4,5,6],[7,8,9]],fx:0,pal:0}]};
    vi.stubGlobal("fetch",vi.fn(async(url:string,init?:RequestInit)=>{
      if(init?.method==="POST"){
        const payload=JSON.parse(String(init.body));posts.push(payload);
        state={...state,on:payload.on??state.on,bri:payload.bri??state.bri,
          seg:payload.seg?[{...state.seg[0],...payload.seg[0]}]:state.seg};
        return new Response(JSON.stringify({success:true}));
      }
      if(String(url).endsWith("/json/fxdata"))return new Response(JSON.stringify(["","Shift,Size;;!","!,Hue;!;!","!,Zones;;!","!;;!","!,!;1,2,3;!","!,!;!;!","!,!;!,!;!","!;!,!;!"]));
      if(String(url).endsWith("/json/state"))return new Response(JSON.stringify(state));
      return new Response(JSON.stringify({info:{name:"mock"},effects,palettes,state}));
    }));
  });
  afterEach(()=>{controller.dispose();vi.useRealTimers();vi.unstubAllGlobals();});
  const smart={lighting:{endpoint:"http://mock",smartEnabled:true,smartHolidays:false,scenes:{idle:{brightness:255},speaking:{brightness:255}}}};
  it("normalizes legacy colors and selects a validated multi-color group without modifying other groups",()=>{
    const raw={lighting:{scenes:{idle:{color:"bad",colorGroups:[["AABBCC","bad"],["#123456","#234567","#345678","#456789"]],colorGroupIndex:1}}}};
    expect(normalizeLightingSettings(raw).scenes.idle).toMatchObject({
      color:"#123456",colorGroups:[["#aabbcc"],["#123456","#234567","#345678"]],colorGroupIndex:1,palette:"* Color Gradient"
    });
    expect(normalizeLightingSettings({lighting:{scenes:{idle:{color:"AABBCC"}}}}).scenes.idle).toMatchObject({
      color:"#aabbcc",colorGroups:[["#aabbcc"]],colorGroupIndex:0,palette:"Default"
    });
  });
  it("uses firmware metadata and exact selected colors/palette, with midpoint for 2-color custom gradients",async()=>{
    expect(parseEffectDetails(["Solid","Palette","Tri Fade"],["","Shift,Size;;!","!;1,2,3;!"]))
      .toMatchObject([{id:0,name:"Solid",colors:1,palette:false},{id:1,name:"Palette",colors:0,palette:true},{id:2,name:"Tri Fade",colors:3,palette:true}]);
    const info=await controller.getDeviceInfo({lighting:{endpoint:"http://mock"}});
    expect(info.palettes).toEqual(palettes);expect(info.effectDetails[1]).toMatchObject({palette:true,colors:0});
    const settings={lighting:{endpoint:"http://mock",scenes:{thinking:{effect:"Palette",colorGroups:[["#112233"],["#100000","#300020"]],colorGroupIndex:1,palette:"* Color Gradient"}}}};
    await controller.previewScene("thinking",settings);
    expect(posts[0].seg[0]).toMatchObject({col:[[16,0,0],[48,0,32],[32,0,16]],pal:4,fx:1});
    expect(controller.getVisualState()).toMatchObject({palette:"* Color Gradient",colors:["#100000","#300020","#200010"]});
    await controller.previewScene("thinking",{lighting:{endpoint:"http://mock",scenes:{thinking:{effect:"Flow",colorGroups:[["#100000","#300020","#40ff11"]],palette:"Aurora 2"}}}});
    expect(posts[1].seg[0]).toMatchObject({col:[[16,0,0],[48,0,32],[64,255,17]],pal:6,fx:3});
  });
  it("rotates once about every minute, with gradual hardware transition, no overlapping requests, bounded brightness",async()=>{
    expect(await controller.enterIdle(smart)).toEqual({ok:true});
    const first=posts[0];expect(first.bri).toBeGreaterThan(0);expect(first.bri).toBeLessThanOrEqual(112);
    expect(first.tt).toBe(90);expect(first.seg[0].col).toHaveLength(3);expect(first.seg[0].pal).toBe(4);
    await vi.advanceTimersByTimeAsync(30_000);
    await controller.enterIdle(smart); // repeated event should not postpone the rotation
    expect(posts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(29_999);expect(posts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);expect(posts).toHaveLength(2);
    expect(posts[1].seg[0].fx).not.toBe(first.seg[0].fx);
    expect(posts[1].seg[0].col).not.toEqual(first.seg[0].col);
    expect(posts[1].bri).not.toBe(first.bri);
    expect(posts[1].bri).toBeLessThanOrEqual(112);
    await vi.advanceTimersByTimeAsync(60_000);expect(posts).toHaveLength(3);
  });
  it("rotates immediately on manual AI request and restarts the minute from that moment",async()=>{
    await controller.enterIdle(smart);
    const first=posts[0];
    await vi.advanceTimersByTimeAsync(25_000);
    expect(await controller.rotateSmartNow(smart)).toEqual({ok:true});
    expect(posts).toHaveLength(2);
    expect(posts[1].seg[0].col).not.toEqual(first.seg[0].col);
    expect(posts[1].tt).toBe(90);
    await vi.advanceTimersByTimeAsync(59_999);expect(posts).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);expect(posts).toHaveLength(3);
    state.on=false;
    expect(await controller.rotateSmartNow(smart)).toEqual({ok:true,skipped:true});
    expect(posts).toHaveLength(3);
  });
  it("automatically previews a changed saved inactive scene, then resumes the same AI workflow",async()=>{
    await controller.enterIdle(smart);
    const edited={lighting:{...smart.lighting,scenes:{...smart.lighting.scenes,thinking:{effect:"Solid",color:"#abcdef",brightness:41}}}};
    expect(await controller.reapplyCurrentState(edited,"thinking")).toEqual({ok:true});
    expect(posts).toHaveLength(2);
    expect(posts[1]).toMatchObject({bri:41,seg:[{fx:0,col:[[171,205,239],[0,0,0],[0,0,0]]}]});
    expect(controller.getCurrentState()).toBe("idle");
    await controller.reapplyCurrentState(edited,"thinking");expect(posts).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(9_000);expect(posts).toHaveLength(3);
    expect(controller.getVisualState().smart).toBe(true);
  });
  it("applies a changed active manual scene permanently, but saves without waking an externally-off strip",async()=>{
    const before={lighting:{endpoint:"http://mock",smartEnabled:false,scenes:{idle:{effect:"Solid",color:"#112233",brightness:25}}}};
    await controller.enterIdle(before);
    const edited={lighting:{...before.lighting,scenes:{idle:{effect:"Solid",color:"#abcdef",brightness:42}}}};
    expect(await controller.reapplyCurrentState(edited,"idle")).toEqual({ok:true});
    expect(posts).toHaveLength(2);expect(posts[1].bri).toBe(42);
    await vi.advanceTimersByTimeAsync(9_000);expect(posts).toHaveLength(2);
    state.on=false;
    const offEdit={lighting:{...edited.lighting,scenes:{idle:{effect:"Solid",color:"#123456",brightness:55}}}};
    expect(await controller.reapplyCurrentState(offEdit,"idle")).toEqual({ok:true,skipped:true});
    expect(posts).toHaveLength(2);
    await controller.reapplyCurrentState({...offEdit,locale:"zh-CN"});expect(posts).toHaveLength(2);
  });
  it("does not override actual alarm or sleeping light on manual AI request",async()=>{
    await controller.enterIdle(smart);await controller.enterError(smart);
    const count=posts.length;expect(await controller.rotateSmartNow(smart)).toMatchObject({skipped:true});
    expect(posts).toHaveLength(count);
    await controller.enterIdle(smart);await controller.sleep(smart);
    expect(await controller.rotateSmartNow(smart)).toMatchObject({skipped:true});
    expect(posts.at(-1).on).toBe(false);
  });
  it("stops periodic lighting in manual mode and keeps error alarm priorities",async()=>{
    await controller.enterIdle(smart);
    await controller.previewScene("thinking",smart);
    expect(controller.getCurrentState()).toBe("idle");
    await vi.advanceTimersByTimeAsync(8_999);expect(posts).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);expect(posts).toHaveLength(3);
    expect(controller.getVisualState().smart).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);expect(posts).toHaveLength(4);
    await controller.enterThinking(smart);expect(posts).toHaveLength(5);
    await controller.enterError(smart);
    expect(posts.at(-1).seg[0].fx).toBe(effects.indexOf("Blink"));
    await vi.advanceTimersByTimeAsync(120_000);expect(posts).toHaveLength(6);
    expect(await controller.previewScene("idle",smart)).toMatchObject({skipped:true});
    expect(await controller.sleep(smart)).toMatchObject({skipped:true});
    expect(posts).toHaveLength(6);
  });
  it("keeps a manual preview of the error scene distinct from an actual alarm",async()=>{
    expect(await controller.previewScene("error",smart)).toEqual({ok:true});
    expect(await controller.previewScene("idle",smart)).toEqual({ok:true});
    expect(posts).toHaveLength(2);
  });
  it("returns preview to the latest actual workflow and applies new settings only on return",async()=>{
    const before={lighting:{endpoint:"http://mock",smartEnabled:false,scenes:{idle:{effect:"Solid",color:"#112233",brightness:25}}}};
    await controller.enterIdle(before);expect(posts).toHaveLength(1);
    await controller.reapplyCurrentState({...before,locale:"zh-CN"});expect(posts).toHaveLength(1);
    await controller.previewScene("thinking",before);expect(posts).toHaveLength(2);
    expect(controller.getCurrentState()).toBe("idle");
    const edited={lighting:{...before.lighting,scenes:{idle:{effect:"Solid",color:"#ABCDEF",brightness:42}}}};
    await controller.reapplyCurrentState(edited);expect(posts).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(9_000);expect(posts).toHaveLength(3);
    expect(posts.at(-1)).toMatchObject({bri:42,seg:[{fx:0,col:[[171,205,239],[0,0,0],[0,0,0]]}]});
    await controller.reapplyCurrentState({...edited,unrelatedSetting:true});expect(posts).toHaveLength(3);
  });
  it("never restores an expired preview after the device was externally powered off",async()=>{
    await controller.enterIdle(smart);
    await controller.previewScene("thinking",smart);state.on=false;
    await vi.advanceTimersByTimeAsync(120_000);expect(posts).toHaveLength(2);
    expect(controller.getVisualState().on).toBe(false);
    expect(controller.getCurrentState()).toBe("idle");
    await controller.reapplyCurrentState(smart);expect(posts).toHaveLength(2);
  });
  it("actual workflow transition cancels preview and restores even on same scene",async()=>{
    await controller.enterIdle(smart);
    await controller.previewScene("thinking",smart);
    await controller.enterIdle(smart);expect(posts).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(9_000);expect(posts).toHaveLength(3);
  });
  it("cancels preview on disable, sleep, and dispose without delayed automatic writes",async()=>{
    await controller.enterIdle(smart);
    await controller.previewScene("thinking",smart);
    const disabled={lighting:{...smart.lighting,enabled:false}};
    await controller.reapplyCurrentState(disabled);
    await vi.advanceTimersByTimeAsync(120_000);expect(posts).toHaveLength(2);
    await controller.wake(smart);expect(posts).toHaveLength(3);
    await controller.previewScene("thinking",smart);expect(posts).toHaveLength(4);
    await controller.sleep(smart);expect(posts).toHaveLength(5);
    await vi.advanceTimersByTimeAsync(120_000);expect(posts).toHaveLength(5);
    await controller.wake(smart);
    await controller.previewScene("thinking",smart);
    const count=posts.length;
    controller.dispose();
    await vi.advanceTimersByTimeAsync(120_000);expect(posts).toHaveLength(count);
  });
  it("never wakes a physically switched-off or sleeping light on the rotation tick",async()=>{
    await controller.enterIdle(smart);state.on=false;
    await vi.advanceTimersByTimeAsync(60_000);expect(posts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(120_000);expect(posts).toHaveLength(1);
    expect(await controller.wake(smart)).toEqual({ok:true});
    await controller.sleep(smart);expect(posts.at(-1)).toMatchObject({on:false});
    await vi.advanceTimersByTimeAsync(120_000);expect(posts).toHaveLength(3);
    expect(controller.isSleeping()).toBe(true);
  });
});

describe("WLED real palette catalogs and effect controls",()=>{
  afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
  it("reads positional controls, actual defaults and checkbox labels without fabricating absent slots",()=>{
    const detail=parseEffectDetails(["Solid","Scanner","Palette","Custom","Glitter"],[
      "","!,Trail,Delay,,,Dual,Bi-delay;!,!,!;!;;m12=0,c1=0","Shift,Size,Rotation,,,Animate Shift,Animate Rotation,Anamorphic;;!;12;ix=112,c1=0,o1=1,o2=0,o3=1",
      "!,!,,,Size,,,Blur;,,!;!;;c3=20,o3=1,pal=26","!;,,Glitter color;!"
    ]);
    expect(detail[0].sliders).toEqual([]);
    expect(detail[1].sliders).toEqual([
      {key:"speed",label:"Speed",min:0,max:255},
      {key:"intensity",label:"Trail",min:0,max:255},
      {key:"custom1",label:"Delay",min:0,max:255,defaultValue:0}
    ]);
    expect(detail[2].toggles).toEqual([
      {key:"check1",label:"Animate Shift",defaultValue:true},
      {key:"check2",label:"Animate Rotation",defaultValue:false},
      {key:"check3",label:"Anamorphic",defaultValue:true}
    ]);
    expect(detail[2].sliders[1].defaultValue).toBe(112);
    expect(detail[3].sliders.at(-1)).toEqual({key:"custom3",label:"Size",min:0,max:31,defaultValue:20});
    expect(detail[3].defaultPalette).toBe(26);
    expect(detail[4].colorSlots).toEqual([{index:2,label:"Glitter color"}]);
  });
  it("retains complete leading fxdata strings in a truncated device response without shifting indexes",()=>{
    expect(parseFxdataText('["","!,!;!;!","Repeat speed,Dissolve')).toEqual(["","!,!;!;!"]);
    const quoted=["","!;!;!",'Color "special"'];expect(parseFxdataText(JSON.stringify(quoted).slice(0,-1))).toEqual(quoted);
    expect(parseFxdataText('{"error":"busy"}')).toEqual([]);
  });
  it("preserves actual palette stops and special color/random tokens, rejecting malformed data",()=>{
    const palettes=["Rainbow","* Color Gradient","* Random Cycle"];
    expect(parsePalettePreviewPage({m:1,p:{
      0:[[0,10,20,30],[255,40,50,60],[-1,0,0,0]],
      1:["c3","c2","c1","garbage"],
      2:["r","r","r","r"],
      99:[[0,0,0,0]]
    }},palettes)).toEqual({
      Rainbow:[[0,10,20,30],[255,40,50,60]],
      "* Color Gradient":["c3","c2","c1"],"* Random Cycle":["r","r","r","r"]
    });
  });
  it("sends only supported configured effect-specific controls and preserves omitted defaults",()=>{
    const details=parseEffectDetails(["Solid","Custom"],["","!,!,,,Width,,,Overlay;!;!;;c3=20,o3=1"]);
    const scene=normalizeLightingSettings({lighting:{smartEnabled:false,scenes:{thinking:{
      effect:"Custom",speed:77,intensity:12,custom1:199,custom2:11,custom3:100,check1:true,check2:true,check3:false}}}}).scenes.thinking;
    expect(sceneEffectParameters(scene,details[1])).toEqual({sx:77,ix:12,c3:31,o3:false});
    expect(sceneEffectParameters(scene,details[1],true)).toEqual({sx:77,ix:12});
    expect(sceneEffectParameters(scene,details[0])).toEqual({});
    const omitted=normalizeLightingSettings({lighting:{scenes:{thinking:{effect:"Custom"}}}}).scenes.thinking;
    expect(sceneEffectParameters(omitted,details[1])).not.toHaveProperty("c3");
    expect(sceneEffectParameters(omitted,details[1])).not.toHaveProperty("o3");
  });
  it("uses defaults true and independently normalizes smart brightness 20–96 (hard cap112)",()=>{
    expect(normalizeLightingSettings({})).toMatchObject({smartEnabled:true,smartHolidays:true,smartBrightnessMin:20,smartBrightnessMax:96});
    expect(normalizeLightingSettings({lighting:{smartEnabled:false,smartHolidays:false,smartBrightnessMin:200,smartBrightnessMax:255}})).toMatchObject({smartEnabled:false,smartHolidays:false,smartBrightnessMin:112,smartBrightnessMax:112});
    expect(normalizeLightingSettings({lighting:{smartBrightnessMin:40,smartBrightnessMax:0}})).toMatchObject({smartBrightnessMin:0,smartBrightnessMax:0});
  });
  it("loads indexed preview pages once per compatible palette inventory, not on each refresh",async()=>{
    const palettes=Array.from({length:10},(_,i)=>"Palette "+i);
    const preview=(page:number)=>({m:2,p:Object.fromEntries(palettes.slice(page*8,page*8+8).map((_,i)=>[
      String(page*8+i),[[0,1,2,3],[255,4,5,6]]
    ]))});
    const calls:string[]=[];
    const fetchMock=vi.fn(async(u:string)=>{
      calls.push(u);
      if(u.includes("/json/palx?page="))return new Response(JSON.stringify(preview(Number(u.split("=").at(-1)))));
      if(u.endsWith("/json/fxdata"))return new Response(JSON.stringify(["","!;!;!"]));
      return new Response(JSON.stringify({effects:["Solid","Breathe"],palettes,info:{name:"Test"}}));
    });
    vi.stubGlobal("fetch",fetchMock);
    const controller=new WledLightingController();
    try{
      const settings={lighting:{endpoint:"http://mock",smartEnabled:false}};
      const info=await controller.getDeviceInfo(settings);
      expect(Object.keys(info.palettePreviews)).toHaveLength(10);
      expect(info.palettePreviews["Palette 9"]).toEqual([[0,1,2,3],[255,4,5,6]]);
      await controller.getDeviceInfo(settings);
      expect(calls.filter(u=>u.includes("/json/palx?page="))).toHaveLength(2);
      expect(calls.filter(u=>u.endsWith("/json"))).toHaveLength(1);
      await controller.getDeviceInfo(settings,{full:false});
      expect(calls.at(-1)).toBe("http://mock/json/state");
      expect(calls.filter(u=>u.endsWith("/json"))).toHaveLength(1);
      await controller.getDeviceInfo(settings,{full:true,force:true});
      expect(calls.filter(u=>u.endsWith("/json"))).toHaveLength(2);
      expect(calls.filter(u=>u.includes("/json/palx?page="))).toHaveLength(2);
    } finally {controller.dispose();}
  });
  it("continues the minute rotation across speaking→idle without postponing it",async()=>{
    vi.useFakeTimers();
    const posts:any[]=[];
    let state={on:true,bri:20,seg:[{id:0,on:true,col:[[1,2,3],[4,5,6],[7,8,9]],fx:0,pal:4}]};
    vi.stubGlobal("fetch",vi.fn(async(u:string,init?:RequestInit)=>{
      if(init?.method==="POST"){
        const payload=JSON.parse(String(init.body));posts.push(payload);
        state={...state,on:payload.on,bri:payload.bri,seg:[{...state.seg[0],...payload.seg[0]}]};
        return new Response("{}");
      }
      if(u.endsWith("/json/state"))return new Response(JSON.stringify(state));
      return new Response(JSON.stringify({effects:["Solid","Palette","Colorwaves","Flow","Blends","Aurora","Plasma","Phased"],palettes:["Default","* Random Cycle","* Color 1","* Colors 1&2","* Color Gradient"],state,info:{name:"Mock"}}));
    }));
    const controller=new WledLightingController(undefined,471);
    try{
      const cfg={lighting:{endpoint:"http://mock",smartEnabled:true,smartHolidays:false}};
      await controller.enterIdle(cfg);expect(posts).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(20_000);
      await controller.enterSpeaking(cfg);expect(posts).toHaveLength(2);
      await vi.advanceTimersByTimeAsync(20_000);
      await controller.enterIdle(cfg);expect(posts).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(19_999);expect(posts).toHaveLength(3);
      await vi.advanceTimersByTimeAsync(1);expect(posts).toHaveLength(4);
    }finally{controller.dispose();}
  });
});

describe("bounded recovery of an unavailable WLED at startup",()=>{
  let controller:WledLightingController;
  let online:boolean;
  let state:any;
  let calls:string[];
  let posts:any[];
  const effects=["Solid","Colorwaves","Flow","Blends","Aurora","Plasma","Phased","Blink"];
  const palettes=["Default","* Random Cycle","* Color 1","* Colors 1&2","* Color Gradient"];
  const cfg={lighting:{enabled:true,endpoint:"http://mock",smartEnabled:true,smartHolidays:false}};
  beforeEach(()=>{
    vi.useFakeTimers();controller=new WledLightingController(undefined,471);online=false;
    calls=[];posts=[];state={on:true,bri:25,seg:[{id:0,on:true,col:[[1,2,3],[4,5,6],[7,8,9]],fx:0,pal:0}]};
    vi.stubGlobal("fetch",vi.fn(async(u:string,init?:RequestInit)=>{
      calls.push(String(u));
      if(!online)throw new TypeError("fetch failed");
      if(init?.method==="POST"){
        const payload=JSON.parse(String(init.body));posts.push(payload);
        state={...state,on:payload.on??state.on,bri:payload.bri??state.bri,
          seg:payload.seg?[{...state.seg[0],...payload.seg[0]}]:state.seg};
        return new Response("{}");
      }
      if(String(u).endsWith("/json/state"))return new Response(JSON.stringify(state));
      return new Response(JSON.stringify({info:{name:"mock"},effects,palettes,state}));
    }));
  });
  afterEach(()=>{controller.dispose();vi.useRealTimers();vi.unstubAllGlobals();});
  it("uses a bounded delayed GET probe, restores the genuine AI scene and resumes minute rotation",async()=>{
    expect((await controller.enterIdle(cfg)).ok).toBe(false);
    expect(posts).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(2999);
    expect(calls.filter(x=>x.endsWith("/json/state"))).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls.filter(x=>x.endsWith("/json/state"))).toHaveLength(1);
    expect(posts).toHaveLength(0);
    online=true;
    const count=calls.length;
    await controller.reapplyCurrentState({...cfg,locale:"en"});
    expect(calls).toHaveLength(count);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(posts).toHaveLength(1);
    expect(controller.getVisualState()).toMatchObject({connection:"confirmed",smart:true});
    await vi.advanceTimersByTimeAsync(60_000);expect(posts).toHaveLength(2);
  });
  it("aborts recovery without waking a reachable but physically-off device",async()=>{
    await controller.enterIdle(cfg);
    online=true;state.on=false;
    await vi.advanceTimersByTimeAsync(3_000);
    expect(posts).toHaveLength(0);
    const count=calls.length;
    await vi.advanceTimersByTimeAsync(600_000);
    expect(calls).toHaveLength(count);
    await controller.reapplyCurrentState({...cfg,unrelated:true});
    expect(posts).toHaveLength(0);
    expect(calls).toHaveLength(count);
  });
  it("stops background reads after three probes and accepts one later confirmed-on visible state",async()=>{
    await controller.enterIdle(cfg);
    await vi.advanceTimersByTimeAsync(31_000);
    expect(calls.filter(x=>x.endsWith("/json/state"))).toHaveLength(3);
    const count=calls.length;
    await vi.advanceTimersByTimeAsync(600_000);expect(calls).toHaveLength(count);
    online=true;
    await controller.getDeviceInfo(cfg,{full:false});
    await vi.advanceTimersByTimeAsync(1);
    expect(posts).toHaveLength(1);
    expect(controller.getVisualState()).toMatchObject({smart:true,connection:"confirmed"});
  });
  it("clears the startup recovery when lighting is disabled, or a real workflow replaces it",async()=>{
    await controller.enterIdle(cfg);
    await controller.reapplyCurrentState({lighting:{...cfg.lighting,enabled:false}});
    online=true;
    await vi.advanceTimersByTimeAsync(31_000);expect(posts).toHaveLength(0);
    online=false;
    await controller.enterIdle(cfg);
    online=true;
    await controller.enterSpeaking(cfg);expect(posts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(31_000);expect(posts).toHaveLength(1);
  });
});

describe("speech scene lifecycle",()=>{
  let controller:WledLightingController;
  let posts:any[];
  let deferComplete: ((value:Response)=>void)|undefined;
  let deferCatalog: ((value:Response)=>void)|undefined;
  let slowComplete=false,slowCatalog=false;
  const effects=["Solid","Palette","Colorwaves","Flow","Blends","Aurora","Plasma","Phased","Sweep"];
  const palettes=["Default","* Random Cycle","* Color 1","* Colors 1&2","* Color Gradient"];
  let state:any;
  function fixtureJson(){return new Response(JSON.stringify({effects,palettes,state,info:{name:"Test WLED"}}));}
  beforeEach(()=>{
    vi.useFakeTimers();
    posts=[];deferComplete=undefined;deferCatalog=undefined;slowComplete=false;slowCatalog=false;
    state={on:true,bri:36,seg:[{id:0,on:true,col:[[1,2,3],[4,5,6],[7,8,9]],fx:0,pal:4}]};
    controller=new WledLightingController(undefined,123);
    vi.stubGlobal("fetch",vi.fn(async (u:string,init?:RequestInit)=>{
      if(init?.method==="POST"){
        const p=JSON.parse(String(init.body));posts.push(p);
        state={...state,on:p.on,bri:p.bri??state.bri,seg:p.seg?[{...state.seg[0],...p.seg[0]}]:state.seg};
        if(slowComplete&&p.seg?.[0]?.fx===8)return new Promise<Response>(resolve=>deferComplete=resolve);
        return new Response("{}");
      }
      if(u.endsWith("/json/state"))return new Response(JSON.stringify(state));
      if(u.endsWith("/json")&&slowCatalog){slowCatalog=false;return new Promise<Response>(resolve=>deferCatalog=resolve);}
      return fixtureJson();
    }));
  });
  afterEach(()=>{controller.dispose();vi.useRealTimers();vi.unstubAllGlobals();});
  function settings(smartEnabled=false){
    return {lighting:{endpoint:"http://mock",smartEnabled,smartHolidays:false,speechCompleteHoldMs:500,
      scenes:{speaking:{effect:"Flow",brightness:33},complete:{effect:"Sweep",brightness:50},idle:{effect:"Solid",brightness:15}}}};
  }
  it("re-enters speaking on immediate same reply replay then restores idle after the latest complete only",async()=>{
    const cfg=settings();
    await controller.enterSpeaking(cfg);await controller.enterComplete(cfg);
    await vi.advanceTimersByTimeAsync(200);
    await controller.enterSpeaking(cfg);
    await vi.advanceTimersByTimeAsync(600);
    expect(controller.getCurrentState()).toBe("speaking");
    expect(posts.map(p=>p.seg[0].fx)).toEqual([3,8,3]);
    await controller.enterSpeaking(cfg); // same actual speaking effect/key
    expect(posts.map(p=>p.seg[0].fx)).toEqual([3,8,3,3]);
    await controller.enterComplete(cfg);await vi.advanceTimersByTimeAsync(501);
    expect(controller.getCurrentState()).toBe("idle");
    expect(posts.map(p=>p.seg[0].fx)).toEqual([3,8,3,3,8,0]);
  });
  it("cancels a completion already in-flight before it can arm a stale idle timer",async()=>{
    const cfg=settings();
    await controller.enterSpeaking(cfg);
    slowComplete=true;
    const complete=controller.enterComplete(cfg);
    for(let i=0;i<50&&!deferComplete;i++)await Promise.resolve();
    expect(typeof deferComplete).toBe("function");
    const replay=controller.enterSpeaking(cfg);
    deferComplete!(new Response("{}"));await complete;await replay;
    await vi.advanceTimersByTimeAsync(1000);
    expect(controller.getCurrentState()).toBe("speaking");
    expect(posts.map(p=>p.seg[0].fx)).toEqual([3,8,3]);
  });
  it("keeps AI rotation's gradual 9s, but actual short speaking and completion use 0.7s",async()=>{
    const cfg=settings(true);
    await controller.enterIdle(cfg);
    expect(posts.at(-1).tt).toBe(90);
    await controller.enterSpeaking(cfg);
    expect(posts.at(-1).tt).toBe(7);
    await controller.enterComplete(cfg);
    expect(posts.at(-1).tt).toBe(7);
    await vi.advanceTimersByTimeAsync(501);
    expect(controller.getCurrentState()).toBe("idle");
  });
  it("does not block real speaking behind a pending full catalog refresh",async()=>{
    const cfg=settings();
    await controller.enterIdle(cfg);
    slowCatalog=true;
    const refresh=controller.getDeviceInfo(cfg,{full:true,force:true});
    for(let i=0;i<50&&!deferCatalog;i++)await Promise.resolve();
    expect(typeof deferCatalog).toBe("function");
    await controller.enterSpeaking(cfg);
    expect(posts.at(-1).seg[0].fx).toBe(3);
    // Catalog still blocked; real speaking has already posted.
    deferCatalog!(fixtureJson());
    await refresh;
    expect(controller.getCurrentState()).toBe("speaking");
  });
});
