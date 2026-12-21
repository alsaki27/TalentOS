import { describe, expect, it } from "vitest";
import { permitsPortalPreparation } from "@/server/services/portalProfileResolver";

describe("managed preparation authority",()=>{
  it.each(["generic","public","ashby","linkedin","unknown","constructor"])(
    "never treats an inspection ID as preparation permission on %s",portal=>{
      expect(permitsPortalPreparation(portal,["generic_form_inspect_v1"])).toBe(false);
    });
  it.each(["ashby","paycom","paylocity","lever","greenhouse","workday"])(
    "keeps an existing %s adapter scoped to its behavior",portal=>{
      expect(permitsPortalPreparation(portal,[portal+"_apply_v1"])).toBe(true);
      expect(permitsPortalPreparation(portal,["other_apply_v1"])).toBe(false);
      expect(permitsPortalPreparation(portal,[])).toBe(false);
    });
  it("refuses unscoped generic and public writes even when a new identifier is present",()=>{
    expect(permitsPortalPreparation("generic",["generic_form_apply_v1"])).toBe(false);
    expect(permitsPortalPreparation("public",["generic_form_apply_v1"])).toBe(false);
  });
});
