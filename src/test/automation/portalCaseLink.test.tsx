import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import PortalCasePage from "@/app/automation/portal-cases/[caseId]/page";

const viewer = vi.hoisted(()=>vi.fn());
vi.mock("@/lib/auth",()=>({getCurrentUserContext:viewer}));
vi.mock("next/navigation",()=>({
  notFound(){throw new Error("missing");},
  redirect(){throw new Error("login");},
}));
const params={caseId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"};
it("requires a signed-in manager or admin and one valid case",async()=>{
  viewer.mockResolvedValueOnce(null);
  await expect(PortalCasePage({params})).rejects.toThrow("login");
  viewer.mockResolvedValueOnce({profile:{role:"application_engineer"}});
  await expect(PortalCasePage({params})).rejects.toThrow("missing");
  for(const role of ["manager","admin"]){
    viewer.mockResolvedValue({profile:{role}});
    await expect(PortalCasePage({params:{caseId:"bad"}})).rejects.toThrow("missing");
    expect(renderToStaticMarkup(await PortalCasePage({params}))).toContain("Loading portal case");
  }
});
