import {createRequire} from "node:module";
import {describe,it,expect} from "vitest";
const require=createRequire(import.meta.url);
const {patchThin}=require("../scripts/product-macho-uuid.cjs");
function header(){
 const b=Buffer.alloc(56);
 b.writeUInt32LE(0xfeedfacf,0);b.writeUInt32LE(1,16);b.writeUInt32LE(24,20);
 b.writeUInt32LE(0x1b,32);b.writeUInt32LE(24,36);Buffer.from("4c4c440755553144a1ea103d836e365b","hex").copy(b,40);return b;
}
describe("product-specific unsigned Mach-O UUID",()=>{
 it("keeps load command size and changes UUID deterministically",()=>{
  const a=header(),b=header(),old=Buffer.from(a);
  const first=patchThin(a),second=patchThin(b);
  expect(first.next).toBe(second.next);expect(first.old).not.toBe(first.next);
  expect(a.subarray(0,40)).toEqual(old.subarray(0,40));expect(a[46]>>4).toBe(5);
 });
 it("fails safely on invalid binary",()=>expect(()=>patchThin(Buffer.alloc(56))).toThrow());
});
