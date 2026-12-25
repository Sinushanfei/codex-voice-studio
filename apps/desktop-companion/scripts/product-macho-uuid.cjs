// Apply a product-specific Mach-O UUID to our OWN packaged macOS executable
// BEFORE signing. Apple TN3179/TN3178 note that reskinned stock executables
// sharing a UUID may have Local Network privacy attributed to the wrong app.
// This never edits a signed installed app or grants a privacy permission.
const fs = require("node:fs");
const crypto = require("node:crypto");
const path = require("node:path");
const PRODUCT = "com.codex.voice.studio";
function patchThin(buf, base=0, end=buf.length) {
  if(buf.readUInt32LE(base)!==0xfeedfacf)throw new Error("Unexpected Mach-O header (expected 64-bit little-endian)");
  const ncmds=buf.readUInt32LE(base+16),commandsBytes=buf.readUInt32LE(base+20);
  let cursor=base+32;
  if(cursor+commandsBytes>end||ncmds>10000)throw new Error("Invalid Mach-O load commands");
  for(let i=0;i<ncmds;i++){
    const cmd=buf.readUInt32LE(cursor),len=buf.readUInt32LE(cursor+4);
    if(len<8||cursor+len>base+32+commandsBytes)throw new Error("Invalid load command");
    if(cmd===0x1b&&len>=24){
      const old=Buffer.from(buf.subarray(cursor+8,cursor+24));
      const next=crypto.createHash("sha256").update(PRODUCT+"\0mach-o-uuid-v1\0").update(old).digest().subarray(0,16);
      next[6]=(next[6]&0x0f)|0x50;next[8]=(next[8]&0x3f)|0x80;
      next.copy(buf,cursor+8);
      return {old:old.toString("hex"),next:next.toString("hex")};
    }
    cursor+=len;
  }
  throw new Error("LC_UUID missing");
}
function patchProductUuid(file) {
  const buf=fs.readFileSync(file);const magic=buf.readUInt32BE(0);const records=[];
  if(magic===0xcafebabe||magic===0xcafebabf){
    const n=buf.readUInt32BE(4),size=magic===0xcafebabf?32:20;
    if(n<1||n>16||8+n*size>buf.length)throw new Error("Invalid universal Mach-O");
    for(let i=0;i<n;i++){
      const p=8+i*size;
      const offset=size===32?Number(buf.readBigUInt64BE(p+8)):buf.readUInt32BE(p+8);
      const count=size===32?Number(buf.readBigUInt64BE(p+16)):buf.readUInt32BE(p+12);
      if(offset<0||offset+count>buf.length)throw new Error("Invalid Mach-O slice");
      records.push(patchThin(buf,offset,offset+count));
    }
  }else records.push(patchThin(buf));
  fs.writeFileSync(file,buf);
  return records;
}
async function afterPack(context){
  if(context.electronPlatformName!=="darwin")return;
  const product=context.packager.appInfo.productFilename;
  const executable=path.join(context.appOutDir,product+".app","Contents","MacOS",product);
  const records=patchProductUuid(executable);
  console.log("Product-specific Mach-O UUID(s) set before signing:",records);
}
module.exports={afterPack,patchProductUuid,patchThin};
