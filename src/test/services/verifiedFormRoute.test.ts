import { expect, it } from "vitest";
import { verifiedFormRoute } from "@/server/services/verifiedFormRoute";

const boards="https://boards.greenhouse.io", hosted="https://job-boards.greenhouse.io", lever="https://jobs.lever.co";
const origins=[boards,hosted,lever];
const gh=boards+"/tenant/jobs/624?gh_jid=624";
const job=lever+"/tenant/d47d17b2-9553-484b-853f-f584ce761f55";
it("offers an exact alias only when both sites are registered",()=>{
  expect(verifiedFormRoute(gh,"greenhouse",origins)).toEqual(gh.replace(boards,hosted));
  expect(verifiedFormRoute(gh,"greenhouse",[boards])).toBeUndefined();
  expect(verifiedFormRoute(job,"lever",origins)).toEqual(job+"/apply");
  expect(verifiedFormRoute(job,"lever",[])).toBeUndefined();
});
it("rejects different jobs, ambiguous parameters and malformed tenants",()=>{
  for(const url of [gh+"1",gh+"&x=1",gh+"#next",gh.replace("tenant","a%2Fb"),gh.replace(boards,hosted)])
    expect(verifiedFormRoute(url,"greenhouse",origins)).toBeUndefined();
  for(const url of [job+"/apply",job+"?other=1",job.replace("/tenant/","/a/../tenant/")])
    expect(verifiedFormRoute(url,"lever",origins)).toBeUndefined();
  expect(verifiedFormRoute(job,"public",origins)).toBeUndefined();
});
