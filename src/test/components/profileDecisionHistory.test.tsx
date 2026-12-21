import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ProfileDecisionHistory } from "@/components/candidates/CandidateApplicationFactsPanel";

it("keeps the previous profile view when no scoped history is available",()=>{
  expect(renderToStaticMarkup(createElement(ProfileDecisionHistory,{history:undefined}))).toBe("");
});

it("separates earlier ticket approvals from questions requiring staff action",()=>{
  const common={question:"Preferred shift",source:"staff" as const,expires:"2027-02-02"};
  const view=renderToStaticMarkup(createElement(ProfileDecisionHistory,{history:{
    approved:[{...common,affected:[9100,9101],choices:["Day","Night"],approved:"2026-12-19",revision:1}],
    pending:[{...common,affected:[9102],choices:["Day","Weekend"],separate:[9104]}],
  }}));
  for(const label of ["A#9100, A#9101","Revision 1","Day / Night","Day / Weekend","A#9102","Review separately · A#9104",
    "Expires 2027-02-02","Staff entry","/ae-assist"]) expect(view).toContain(label);
  expect(view).not.toMatch(/<form|<button|mailto:/);
});
