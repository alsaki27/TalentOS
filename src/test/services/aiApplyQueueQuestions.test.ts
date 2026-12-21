import { expect, it, vi } from "vitest";
import { withQueueQuestions } from "@/server/services/aiApplyQueueQuestions";

const read=vi.hoisted(()=>vi.fn());
vi.mock("@/server/services/aiApplyTicketAnswers",()=>({getAiTicketQuestionsForApplications:read}));
const make=(id:string)=>({id,candidates:{id:"candidate"},ai_apply:{requestId:"run"+id, status:"needs_human",
  reason:"missing_required_answers",missingQuestions:["Approved","Pending"]}});

it("batches the current page, filters to the assigned AE, preserves history and excludes stored answers",async()=>{
  const rows = [make("a"),make("b"),make("c"),{...make("d"),current:false},make("e")];
  read.mockResolvedValueOnce(new Map([
    ["a",{candidateId:"candidate",runId:"runa",questions:["Pending"],reusableAnswers:["private"]}],
    ["b",{candidateId:"candidate",runId:"runb",questions:[]}],
    ["c",{candidateId:"candidate",runId:"new",questions:["Pending"]}],
    ["e",{candidateId:"other",runId:"rune",questions:["Pending"]}],
  ]));
  const result=await withQueueQuestions(rows,"staff");
  expect(read).toHaveBeenCalledExactlyOnceWith(["a","b","c","e"],"staff",{questionsOnly:true,includeResolved:true});
  expect(result.map(({ai_apply})=>ai_apply && "pendingQuestions" in ai_apply ? ai_apply.pendingQuestions : undefined)).toEqual([["Pending"],[],null,undefined,null]);
  expect(result[0].ai_apply?.missingQuestions).toEqual(["Approved","Pending"]);
  expect(JSON.stringify(result)).not.toContain("private");
});
