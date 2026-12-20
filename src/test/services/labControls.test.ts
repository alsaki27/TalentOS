import { describe, it, expect } from "vitest";
import { parseLabChange } from "@/server/services/labControls";

const candidateId = "10000000-0000-4000-8000-000000000001";
describe("worker controls", () => {
  it("scopes color, pause and removal to one advertised profile", () => {
    for (const state of ["active","paused","removed"]) {
      const input = { revision: 2, candidateId, state, color:"#0044cc" };
      expect(parseLabChange(input)).toEqual(input);
    }
  });
  it("accepts a bounded PC ceiling and trims its name", () => {
    expect(parseLabChange({revision:0,label:" Lab ",paused:true,limit:3})).toEqual({revision:0,label:"Lab",paused:true,limit:3});
  });
  it("rejects arbitrary commands, submission flags, invalid colors and stale input shapes", () => {
    const pc = {revision:0,label:"Lab",paused:false,limit:3};
    const slot = {revision:1,candidateId,state:"paused",color:"#123abc"};
    for(const item of [{...pc,limit:6},{...pc,limit:0},{...pc,paused:"yes"},{...pc,submit:true},{...pc,label:" "},
      {...pc,revision:-1},{...slot,state:"execute"},{...slot,color:"url(x)"},{...slot,candidateId:"*"},
      {...slot,command:"exec"},{...slot,limit:2},null]) expect(()=>parseLabChange(item)).toThrow();
  });
});
