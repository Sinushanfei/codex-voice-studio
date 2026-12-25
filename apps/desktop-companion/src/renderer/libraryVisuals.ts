import { createElement, useEffect, useRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { createPortal } from "react-dom";
import { BorderBeam } from "border-beam";
import { DistortionWave, type DistortionWaveHandle } from "distortion-waves";
import { MetalFx } from "metal-fx";
import { Liquid } from "liquid-gooey";
import { VoiceBeam } from "voice-glow";
import { WledVoiceRing, createLiveWledPalette } from "./wledPixels";
import { renderReadingMarkdown } from "./readingMarkdown";
import type { WledPixelFrame } from "../shared/wledPixelTypes";

const reducedMotion=window.matchMedia("(prefers-reduced-motion: reduce)");
const visible=()=>!document.hidden && document.body.dataset.uiVisible!=="false";
const zh=()=>document.documentElement.lang.startsWith("zh");
const label=(cn:string,en:string)=>zh()?cn:en;
type Reading={id:string;text?:string;active:boolean;sessionKey?:string};

function ReadingWave({id,text,formatted=false}:{id:string;text:string;formatted?:boolean}) {
  const ref=useRef<DistortionWaveHandle>(null);
  const host=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(reducedMotion.matches)return;
    const timer=window.setTimeout(()=>{
      ref.current?.play();
      if(host.current)host.current.dataset.waveRun=id;
    },80);
    return()=>window.clearTimeout(timer);
  },[id]);
  return createElement("div",{ref:host,className:"reading-wave"},
    createElement(DistortionWave,{ref,type:"center",palette:"#9db3f3",cornerRadius:8,
      live:false,prewarm:true,resolution:1,reducedMotion:"system",style:{background:"var(--card)",width:"100%",overflow:"hidden"},
      children:formatted?createElement("div",{className:"reading-wave-text reading-markdown",dangerouslySetInnerHTML:{__html:renderReadingMarkdown(text)}}):createElement("div",{className:"reading-wave-text"},text)}));
}

function GooeyActions(){
  const [open,setOpen]=useState(false);
  const run=(action:()=>void)=>{setOpen(false);action()};
  useEffect(()=>{
    if(!open)return;
    const close=(e:KeyboardEvent)=>{if(e.key==="Escape")setOpen(false)};
    const outside=(e:PointerEvent)=>{if(!(e.target as Element)?.closest("#gooey-actions,#gooey-expanded-actions"))setOpen(false)};
    document.addEventListener("keydown",close);document.addEventListener("pointerdown",outside);
    return()=>{document.removeEventListener("keydown",close);document.removeEventListener("pointerdown",outside)};
  },[open]);
  return createElement("div",null,
    createElement("button",{className:"ghost gooey-toggle",type:"button","aria-expanded":open,"aria-label":label("更多操作","More actions"),onClick:()=>setOpen(!open)},"···"),
    open?createPortal(createElement(Liquid,{blur:5,contrast:18,fill:"#29384b",shadow:"0 3px 10px #0005",className:"gooey-menu"},
      createElement(Liquid.Item,{className:"gooey-item",transition:"snappy"},createElement("button",{className:"ghost",onClick:()=>run(()=>document.getElementById("speak-test")?.click())},label("测试","Test"))),
      createElement(Liquid.Item,{className:"gooey-item",transition:"snappy",delay:40},createElement("button",{className:"ghost",onClick:()=>run(()=>{const el=document.querySelector<HTMLDetailsElement>(".tools-disclosure");if(el){el.open=true;el.scrollIntoView({block:"nearest"})}})},label("诊断","Diagnostics"))),
      createElement(Liquid.Item,{className:"gooey-item",transition:"snappy",delay:70},createElement("button",{className:"ghost",onClick:()=>run(()=>{const el=document.querySelector<HTMLDetailsElement>(".settings-page.active details");if(el){el.open=true;el.scrollIntoView({block:"nearest"})}})},label("设置","Settings")))
    ),document.getElementById("gooey-expanded-actions")!):null);
}

const ringHost=document.getElementById("libraries-voice-ring")!;
const metalHost=document.getElementById("libraries-metal-button")!;
const gooeyHost=document.getElementById("gooey-actions")!;
const promptHost=document.getElementById("libraries-prompt-glow")!;
const promptField=document.getElementById("prompt") as HTMLTextAreaElement;
const toolsPanel=document.querySelector<HTMLDetailsElement>(".tools-disclosure")!;
const promptRoot=createRoot(promptHost);
let promptPulse=false,promptTimer:number|undefined,lastPrompt="";
function renderPrompt(){
  const sending=document.body.dataset.stream==="streaming";
  const active=promptHost.isConnected&&!promptHost.closest("[hidden]")&&visible()&&toolsPanel.open&&!reducedMotion.matches&&(promptPulse||sending);
  const key=[active,sending].join(":");if(key===lastPrompt)return;lastPrompt=key;
  promptHost.dataset.active=String(active);
  promptRoot.render(active?createElement(VoiceBeam,{type:"default",theme:"dark",colorVariant:"colorful",active:true,level:sending?.26:.17,scale:.52,brightness:.74,glowSize:.7,borderRadius:9,style:{width:"100%",height:"100%"},children:createElement("span",{className:"prompt-glow-surface"})}):null);
}
function pulsePrompt(){if(!visible()||!toolsPanel.open)return;promptPulse=true;renderPrompt();window.clearTimeout(promptTimer);promptTimer=window.setTimeout(()=>{promptPulse=false;renderPrompt()},1000);}
promptField.addEventListener("input",pulsePrompt);promptField.addEventListener("focus",pulsePrompt);toolsPanel.addEventListener("toggle",renderPrompt);
const readingPanel=document.getElementById("current-reading-panel")!;
const readingText=document.getElementById("current-reading-text")!;
const api=(window as unknown as {voiceStudio:{onLightingPixels:(listener:(frame:WledPixelFrame)=>void)=>()=>void;syncLightingPixels?:()=>Promise<{ok:boolean}>}}).voiceStudio;
const livePalette=createLiveWledPalette();
let receivedPixelStatus:WledPixelFrame["status"]="disabled",receivedPixelCount=0;
function updatePixelLabel(){
  const status=document.getElementById("pixel-live-label");
  if(!status)return;
  const painted=ringHost.querySelector<HTMLCanvasElement>("canvas")?.dataset.wledPaintedRevision;
  const isLive=receivedPixelStatus==="live"&&!!painted;
  const text=isLive?(label("实时灯珠","Live LEDs")+" · "+receivedPixelCount):
    receivedPixelStatus==="live"||receivedPixelStatus==="connecting"?label("灯珠同步中","Syncing LEDs"):
    receivedPixelStatus==="offline"?label("灯珠实时预览不可用","Live LEDs unavailable"):"";
  if(status.textContent!==text)status.textContent=text;
  if(status.dataset.live!==String(isLive))status.dataset.live=String(isLive);
}
const paintObserver=new MutationObserver(updatePixelLabel);
paintObserver.observe(ringHost,{subtree:true,childList:true,attributes:true,attributeFilter:["data-wled-painted-revision"]});
const unmountPixels=api.onLightingPixels(frame=>{
  livePalette.update(frame);
  receivedPixelStatus=frame.status;receivedPixelCount=frame.count;
  ringHost.dataset.pixelStatus=frame.status;
  ringHost.dataset.pixelCount=String(frame.count);
  ringHost.dataset.pixelReceivedRevision=String(livePalette.revision);
  updatePixelLabel();
});
const ringRoot=createRoot(ringHost),metalRoot=createRoot(metalHost),gooeyRoot=createRoot(gooeyHost);
let lastRing="", lastMetal="", lastGooey="", metalHover=false, previouslyVisible=false;
let hovered:HTMLElement|null=null,beamRoot:Root|null=null,beamLayer:HTMLElement|null=null;
let reading:Reading|null=null,requestedSource:HTMLElement|null=null,requestedAt=0,readingSource:HTMLElement|null=null,waveRoot:Root|null=null,waveHost:HTMLElement|null=null,waveTimer:number|undefined;
let lastReadingId="";
let readingLifecycleKnown=false;

function clearBeam(){
  beamRoot?.unmount();beamRoot=null;beamLayer?.remove();beamLayer=null;hovered=null;
}
function hoverBeam(target:Element|null){
  const card=target?.closest<HTMLElement>(".app-header,.hero,.session-panel,.pending-panel,.current-reading-panel,.session-monitor-card,.pending-item,.tools-disclosure,.settings-page-tabs,.lighting-scene-card,.checkbox,.field")||null;
  if(card===hovered)return;
  clearBeam();
  if(!card||!visible()||reducedMotion.matches)return;
  hovered=card;
  const radius=parseFloat(getComputedStyle(card).borderTopLeftRadius)||12;
  if(getComputedStyle(card).position==="static")card.classList.add("beam-anchor");
  beamLayer=document.createElement("div");beamLayer.className="hover-beam-layer";beamLayer.setAttribute("aria-hidden","true");card.appendChild(beamLayer);
  beamRoot=createRoot(beamLayer);
  beamRoot.render(createElement(BorderBeam,{theme:"dark",size:"md",colorVariant:"colorful",strength:.62,duration:3.4,
    glowSize:.7,borderRadius:radius,active:true,style:{width:"100%",height:"100%",borderRadius:radius},children:createElement("span",null)}));
}
function removeWave(){
  window.clearTimeout(waveTimer);waveRoot?.unmount();waveRoot=null;waveHost?.remove();waveHost=null;
  readingSource?.classList.remove("reading-source");readingSource=null;
}
function clearReading(){
  removeWave();readingPanel.hidden=true;readingText.textContent="";reading=null;lastReadingId="";
}
function presentReading(animate:boolean){
  if(!reading?.active||!reading.text||!visible()){removeWave();readingPanel.hidden=true;return;}
  readingPanel.hidden=false;readingText.classList.add("reading-markdown");
  readingText.innerHTML=renderReadingMarkdown(reading.text);
  if(!animate||lastReadingId===reading.id||reducedMotion.matches)return;
  lastReadingId=reading.id;
  removeWave();
  // A monitored reply has its own exact-text box. A user-selected transcript
  // or session preview gets the wave on that specific box instead.
  const chosen=requestedSource?.isConnected&&Date.now()-requestedAt<4000?requestedSource:null;
  requestedSource=null;
  readingSource=chosen;
  waveHost=document.createElement("div");
  if(chosen){chosen.classList.add("reading-source");chosen.appendChild(waveHost)}
  else {readingText.textContent="";readingText.appendChild(waveHost)}
  waveRoot=createRoot(waveHost);
  waveRoot.render(createElement(ReadingWave,{id:reading.id,text:chosen?chosen.textContent||reading.text:reading.text,formatted:!chosen}));
  waveTimer=window.setTimeout(()=>{
    const scroll=readingText.querySelector(".reading-wave-text")?.scrollTop??readingText.scrollTop;
    removeWave();
    if(reading){readingText.innerHTML=renderReadingMarkdown(reading.text||"");readingText.scrollTop=scroll;}
  },2800);
}
window.addEventListener("voice-studio:read-source",event=>{const el=(event as CustomEvent<HTMLElement>).detail;if(el instanceof HTMLElement){requestedSource=el;requestedAt=Date.now()}});
window.addEventListener("voice-studio:reading",event=>{
  const next=(event as CustomEvent<Reading>).detail;
  if(!next?.id)return;
  if(!next.active){if(reading?.id===next.id){readingLifecycleKnown=true;clearReading();render();}return;}
  if(!next.text)return;
  if(reading?.id===next.id)return;
  readingLifecycleKnown=true;clearReading();reading=next;presentReading(true);render();
});

function render(){
  renderPrompt();
  const d=document.body.dataset,isVisible=visible(),
    // The native utterance lifecycle, including replay, is authoritative once
    // seen. A stale/coalesced bridge state cannot keep the ring in idle or
    // speaking after the actual speech event.
    speaking=d.playback!=="paused"&&(readingLifecycleKnown?Boolean(reading?.active):d.playback==="speaking"),
    thinking=d.stream==="streaming",reduced=reducedMotion.matches;
  const state=speaking?"speaking":thinking?"processing":"idle";
  if(isVisible&&!previouslyVisible) void api.syncLightingPixels?.().catch(()=>undefined);
  previouslyVisible=isVisible;
  const ringKey=[isVisible,state,reduced].join(":");
  if(lastRing!==ringKey){
    lastRing=ringKey;
    // One original flowing aura; its angular palette is driven by the real 96 LEDs.
    ringRoot.render(isVisible?createElement(WledVoiceRing,{palette:livePalette,size:242,state,level:speaking?.35:0,
      paused:reduced,theme:"dark",speed:.65}):null);
    ringHost.dataset.libraryState=state;
  }
  const metalKey=[isVisible,metalHover,reduced].join(":");
  if(lastMetal!==metalKey){
    lastMetal=metalKey;
    metalRoot.render(isVisible?createElement(MetalFx,{variant:"button",preset:"silver",theme:"dark",strength:.68,disableGlow:true,borderRadius:10,
      paused:!metalHover||reduced,normalizeHostStyles:false,children:createElement("span",{className:"metal-rim"})}):null);
  }
  const gooeyKey=[isVisible,document.documentElement.lang].join(":");
  if(lastGooey!==gooeyKey){lastGooey=gooeyKey;gooeyRoot.render(isVisible?createElement(GooeyActions):null);}
  if(!isVisible){
    // Discard a stale pre-hide frame instead of showing it on reopen before
    // the next physical live snapshot has arrived.
    if(receivedPixelStatus!=="disabled"){
      livePalette.update({status:"disabled",count:0,pixels:[]});
      receivedPixelStatus="disabled";receivedPixelCount=0;
      ringHost.dataset.pixelStatus="disabled";ringHost.dataset.pixelCount="0";
      updatePixelLabel();
    }
    clearBeam();removeWave();readingPanel.hidden=true;
  }
  else if(reading&&readingPanel.hidden)presentReading(false);
}
document.addEventListener("mouseover",event=>hoverBeam(event.target as Element));
document.documentElement.addEventListener("mouseleave",clearBeam);
metalHost.parentElement?.addEventListener("pointerenter",()=>{metalHover=true;render()});
metalHost.parentElement?.addEventListener("pointerleave",()=>{metalHover=false;render()});
const observer=new MutationObserver(render);
observer.observe(document.body,{attributes:true,attributeFilter:["data-playback","data-stream","data-light-on","data-light-color","data-ui-visible"]});
observer.observe(document.documentElement,{attributes:true,attributeFilter:["lang"]});
document.addEventListener("visibilitychange",render);reducedMotion.addEventListener("change",render);
render();
window.addEventListener("pagehide",()=>{observer.disconnect();paintObserver.disconnect();window.clearTimeout(promptTimer);promptRoot.unmount();unmountPixels();clearBeam();removeWave();ringRoot.unmount();metalRoot.unmount();gooeyRoot.unmount();},{once:true});
