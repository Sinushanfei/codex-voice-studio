// Local loopback-only WLED regression fixture. No physical WLED target exists.
import {createServer} from "node:http";
import {createHash} from "node:crypto";
import {spawn} from "node:child_process";
import {createRequire} from "node:module";
import {dirname,resolve} from "node:path";
import {fileURLToPath} from "node:url";
const require=createRequire(import.meta.url);
const appDir=resolve(dirname(fileURLToPath(import.meta.url)),"..");
const effects=["Solid","Flow","Sweep"],palettes=["Default","* Color Gradient"];
const initial={on:true,bri:20,seg:[{id:0,start:0,stop:96,on:true,col:[[70,120,210],[10,20,30],[15,30,50]],fx:0,pal:0}]};
let state=initial,posts=[],connections=0,stalledOnce=false,halt=false;
const clients=new Set();
const info=()=>({name:"Loopback WLED speech fixture",leds:{count:96},ws:clients.size});
const json=(res,data)=>{res.writeHead(200,{"content-type":"application/json"});res.end(JSON.stringify(data))};
const wsFrame=(payload,opcode=2)=>Buffer.concat([Buffer.from([0x80|opcode,126,payload.length>>8,payload.length&255]),payload]);
const sendState=socket=>{const payload=Buffer.from(JSON.stringify({state,info:info()}));if(!socket.destroyed)socket.write(wsFrame(payload,1))};
const server=createServer(async(req,res)=>{
  if(req.url==="/json/state"&&req.method==="POST"){
    let s="";for await(const c of req)s+=c;const p=JSON.parse(s);
    posts.push({fx:p.seg?.[0]?.fx,bri:p.bri,tt:p.tt});
    state={...state,on:p.on??state.on,bri:p.bri??state.bri,seg:p.seg?[{...state.seg[0],...p.seg[0]}]:state.seg};
    for(const s of clients)sendState(s);
    if(p.seg?.[0]?.fx===2&&!stalledOnce){halt=true;stalledOnce=true;}
    json(res,{success:true});return;
  }
  if(req.url==="/json/state")return json(res,state);
  if(req.url==="/json/info"){console.log("recovery probe",JSON.stringify(info()));return json(res,info());}
  if(req.url==="/json")return json(res,{state,info:info(),effects,palettes});
  if(req.url==="/json/fxdata")return json(res,["","!;a,b,c;!","!;a,b,c;!"]);
  if(req.url.startsWith("/json/palx"))return json(res,{m:0,p:{}});
  if(req.url==="/test/status")return json(res,{connections,stalledOnce,posts,state});
  json(res,{});
});
server.on("upgrade",(req,socket)=>{
  if(req.url!=="/ws"){socket.destroy();return;}
  const accept=createHash("sha1").update(req.headers["sec-websocket-key"]+"258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: "+accept+"\r\n\r\n");
  clients.add(socket);connections++;
  if(connections>1)halt=false; // recovery once previous firmware subscriber closes
  sendState(socket);
  socket.on("data",data=>{console.log("ws client opcode",data[0]&0x0f);if((data[0]&0x0f)===8){clients.delete(socket);socket.end(Buffer.from([0x88,0x00]));}});
  socket.on("error",()=>{clients.delete(socket);});
  socket.on("close",()=>clients.delete(socket));
  socket.on("end",()=>clients.delete(socket));
});
let frame=0;
const timer=setInterval(()=>{
  if(halt)return;
  const b=Buffer.alloc(290);b[0]=76;b[1]=1;for(let i=0;i<96;i++){b[2+i*3]=(i*7+frame++)%256;b[3+i*3]=(i*3+frame)%256;b[4+i*3]=(180+i*5)%256}
  for(const s of clients)if(!s.destroyed)s.write(wsFrame(b));
},75);
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const endpoint="http://127.0.0.1:"+server.address().port;
const child=spawn(require("electron"),["."],{cwd:appDir,env:{...process.env,
  VOICE_STUDIO_TEST_ISOLATION:"1",VOICE_STUDIO_TEST_SPEECH_BACKEND:"1",VOICE_STUDIO_WLED_LIFECYCLE_SMOKE:"1",
  VOICE_STUDIO_TEST_WLED_ENDPOINT:endpoint,VOICE_STUDIO_RELAY_PORT:"0",VOICE_STUDIO_REMOTE_LOG_PORT:"0"},stdio:"inherit"});
const kill=setTimeout(()=>child.kill(),40000);
const code=await new Promise(resolve=>child.on("close",resolve));clearTimeout(kill);clearInterval(timer);
for(const s of clients)s.destroy();server.close();
console.log("fixture final status",JSON.stringify({connections,stalledOnce,halt,posts,clients:clients.size}));
process.exitCode=code??1;
