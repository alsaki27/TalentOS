import { describe, expect, it } from "vitest";
import { aiApplyAnswerHref } from "@/lib/aiApplyQueueDisplay";
import { rememberAnswerAtLogin, selectPendingTicketQuestion, takeAnswerAfterLogin } from "@/lib/candidateAnswerNavigation";

const candidate = "11111111-1111-4111-8111-111111111111";
const ticket = "22222222-2222-4222-8222-222222222222";
const other = "33333333-3333-4333-8333-333333333333";
const question = "Which days / evenings? A&B + #3 (বাংলা)";
const link = new URL(aiApplyAnswerHref(candidate,ticket,question),"https://talentos.test");
const next = link.pathname+link.search;
function storage() {
  const items = new Map<string,string>();
  return {getItem:(k:string)=>items.get(k)??null,setItem:(k:string,v:string)=>items.set(k,v),
    removeItem:(k:string)=>items.delete(k)} as Storage;
}
describe("AI answer navigation", () => {
  it("restores the precise private fragment once on the candidate and ticket the login redirected to", () => {
    const tab = storage();
    expect(link.searchParams.has("question")).toBe(false);
    rememberAnswerAtLogin(tab,next,link.hash,100);
    const restored = takeAnswerAfterLogin(tab,next,200);
    expect(restored).toBe(link.hash);
    expect(selectPendingTicketQuestion(["Availability?",question],new URLSearchParams(restored.slice(1)).get("question"))).toBe(question);
    expect(takeAnswerAfterLogin(tab,next,201)).toBe("");
  });
  it.each([next.replace(candidate,other),next.replace(ticket,other),"/candidates/"+candidate])("never carries a question to a different destination",path=>{
    const tab = storage();
    rememberAnswerAtLogin(tab,next,link.hash);
    expect(takeAnswerAfterLogin(tab,path)).toBe("");
  });
  it("discards an expired login handoff and keeps a resolved question from selecting a different answer",()=>{
    const tab = storage();
    rememberAnswerAtLogin(tab,next,link.hash,0);
    expect(takeAnswerAfterLogin(tab,next,16*60*1000)).toBe("");
    expect(selectPendingTicketQuestion(["Availability?"],question)).toBe("");
    expect(selectPendingTicketQuestion(["Availability?"],null)).toBe("Availability?");
  });
  it("restores the readiness section for a run that did not report a literal question",()=>{
    const tab = storage(), path = "/candidates/"+candidate+"?tab=Profile+Overview";
    rememberAnswerAtLogin(tab,path,"#application-readiness");
    expect(takeAnswerAfterLogin(tab,path)).toBe("#application-readiness");
  });
});
