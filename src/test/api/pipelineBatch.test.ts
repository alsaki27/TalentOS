import { afterEach, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {parseBatch, requestBatch, type Outcome} from "@/lib/pipelineBatch";

const groups=[3,2,2,3,5].map(size=>[randomUUID(),randomUUID(),...Array.from({length:size},()=>randomUUID())]);
const batch=groups.map(g=>g.join(".")).join("~");
afterEach(()=>{vi.unstubAllGlobals()});
it("preserves 15 job and resume mappings and rejects invalid, duplicate or excessive selections",()=>{
 const rows=parseBatch(batch);
 expect(rows).toHaveLength(15);
 expect(rows[14]).toEqual({candidate:groups[4][0],resume:groups[4][1],job:groups[4][6]});
 expect(parseBatch(batch+"~"+[groups[0][0],randomUUID(),groups[0][2]].join("."))).toEqual([]);
 expect(parseBatch(batch+"~bad")).toEqual([]);
 expect(parseBatch(Array.from({length:23},()=>randomUUID()).join("."))).toEqual([]);
});
it("only requests assigned tickets, skipping existing and ineligible rows, and reports partial failures",async()=>{
 const rows=parseBatch(batch).map((r,i)=>({...r,eligible:i!==0,existing:i===1?"existing":null,enrolled:true,name:"Example",title:"Job",company:"Co",number:i,resumeName:"Resume"}));
 const send=vi.fn(async (_url:string,init:RequestInit)=>{
  const body=JSON.parse(String(init.body));
  if(body.job_id===rows[2].job)return new Response(null,{status:409});
  if(body.job_id===rows[3].job)throw Error();
  return Response.json({created:[{id:randomUUID()}]});
 });
 vi.stubGlobal("fetch",send);
 const results:Record<number,Outcome>={};
 await requestBatch(rows,"Owner","owner",(i,r)=>{results[i]=r});
 expect(send).toHaveBeenCalledTimes(13);
 for(const [url,init] of send.mock.calls){
  expect(url).toBe("/api/applications");
  const body=JSON.parse(String(init.body));
  const item=rows.find(i=>i.job===body.job_id)!;
  expect(body).toMatchObject({candidate_id:item.candidate,base_resume_id:item.resume,status:"assigned",pipeline_batch:true});
 }
 expect(Object.values(results).filter(r=>r.id)).toHaveLength(11);
 expect(results[2].message).toMatch(/changed/);
 expect(results[3].message).toMatch(/unverified/);
});
