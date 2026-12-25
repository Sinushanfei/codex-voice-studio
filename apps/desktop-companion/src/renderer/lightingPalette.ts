// Device palette gradient representation from the WLED /json/palx endpoint.
// Numeric stops are actual 0..255 offsets/RGB, c1-c3 are configurable colors.
export type PaletteStop = string | [number,number,number,number];
export type PalettePreviews = Record<string,PaletteStop[]>;
export function paletteGradient(stops:PaletteStop[]|undefined, colors:string[], name:string):string{
  const valid=(s:unknown):s is string=>typeof s==="string"&&/^#[0-9a-f]{6}$/i.test(s);
  const base=colors.filter(valid), c1=base[0]||"#000000",c2=base[1]||"#000000";
  const midpoint=(a:string,b:string)=>"#"+[1,3,5].map(i=>Math.round((parseInt(a.slice(i,i+2),16)+parseInt(b.slice(i,i+2),16))/2).toString(16).padStart(2,"0")).join("");
  const c3=base[2]||(name==="* Color Gradient"&&base.length===2?midpoint(c1,c2):"#000000");
  const slots=[c1,c2,c3];
  const entries=(stops||[]).flatMap((stop,i,arr)=>{
    if(typeof stop==="string"){
      const index=/^c[123]$/i.test(stop)?Number(stop[1])-1:-1;
      // Random tokens are not known until device execution; show current configured
      // group colors as a labeled illustration, not a fabricated measured palette.
      const color=index>=0?slots[index]:stop.toLowerCase()==="r"?(base[i%Math.max(1,base.length)]||"#657184"):"#354152";
      return [color+" "+Math.round(i/Math.max(1,arr.length-1)*100)+"%"];
    }
    if(Array.isArray(stop)&&stop.length===4&&stop.every(n=>Number.isFinite(n)&&n>=0&&n<=255)){
      return ["rgb("+stop.slice(1).map(Math.round).join(",")+") "+(stop[0]/255*100).toFixed(2)+"%"];
    }
    return [];
  });
  if(entries.length===1)return "linear-gradient(90deg,"+entries[0].split(" ")[0]+","+entries[0].split(" ")[0]+")";
  if(entries.length>1)return "linear-gradient(90deg,"+entries.join(",")+")";
  if(name.startsWith("* Color"))return "linear-gradient(90deg,"+(base.length>1?base.join(","):c1+","+c1)+")";
  return "#354152"; // no palette bytes yet; never invent device colors.
}
