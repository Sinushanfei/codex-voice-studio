import { describe,it,expect } from "vitest";
import { paletteGradient } from "../src/renderer/lightingPalette";
describe("device palette previews",()=>{
 it("preserves exact firmware offsets and RGB",()=>{
   expect(paletteGradient([[0,255,0,0],[128,12,34,56],[255,0,0,255]],[],"Device")).toBe("linear-gradient(90deg,rgb(255,0,0) 0.00%,rgb(12,34,56) 50.20%,rgb(0,0,255) 100.00%)");
 });
 it("resolves WLED configured colors and two-color midpoint",()=>{
   expect(paletteGradient(["c3","c2","c1"],["#ff0000","#0000ff"],"* Color Gradient")).toContain("#800080 0%");
   expect(paletteGradient(["c1"],["#112233"],"* Color 1")).toContain("#112233");
 });
 it("does not invent absent device palette previews",()=>expect(paletteGradient(undefined,["#ff0000"],"Cloud")).toBe("#354152"));
});
