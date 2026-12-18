import { describe, expect, it } from "vitest";
import { sanitizeUnmanagedRouteScope, validatePortalTenantScope } from "@/server/services/portalRouteScope";

describe("unmanaged portal route scope",()=>{
  it("requires a tenant on both regional and original shared Greenhouse hosts",()=>{
    for(const host of ["job-boards.greenhouse.io","job-boards.eu.greenhouse.io","boards.greenhouse.io","boards.eu.greenhouse.io"]){
      expect(validatePortalTenantScope("https://"+host,"/")).toBe(false);
      expect(validatePortalTenantScope("https://"+host,"/jobs")).toBe(false);
      expect(validatePortalTenantScope("https://"+host,"/acme/jobs")).toBe(true);
    }
  });
  it("collapses dynamic posting IDs while retaining tenant and route segments",()=>{
    expect(sanitizeUnmanagedRouteScope("/acme/jobs/12345")).toBe("/acme/jobs/~");
    expect(sanitizeUnmanagedRouteScope("/acme/jobs/67890")).toBe("/acme/jobs/~");
    expect(sanitizeUnmanagedRouteScope("/other/jobs/12345")).toBe("/other/jobs/~");
  });
  it("replaces UUID and encoded path segments without merging tenant names",()=>{
    expect(sanitizeUnmanagedRouteScope("/tenant-a/apply/2f1c2d9a-1202-4c8c-a37b-71f69c3a5b11")).toBe("/tenant-a/apply/~");
    expect(sanitizeUnmanagedRouteScope("/tenant-a/apply/a%2Fb")).toBe("/tenant-a/apply/~");
  });
});
