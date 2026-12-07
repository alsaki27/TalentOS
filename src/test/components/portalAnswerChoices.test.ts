import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { isSelectablePortalChoice, PortalAnswerChoices, type ObservedPortalChoices } from "@/components/candidates/PortalAnswerChoices";

function render(observed: ObservedPortalChoices) {
  return renderToStaticMarkup(createElement(PortalAnswerChoices, { observed, value: "", disabled: false, onChange() {} }));
}

describe("Observed portal answers", () => {
  it("shows the exact distinct choices and disables only ambiguous labels", () => {
    const observed = { choices: ["Fixture City, CA", "Fixture City, NY"], ambiguousChoices: ["Fixture City, NY"] };
    const html = render(observed);
    expect(html).toContain("Choose an option from the job site");
    expect(html).toMatch(/<option[^>]*disabled=""[^>]*>Fixture City, NY<\/option>/);
    expect(html).toMatch(/<option value="Fixture City, CA">Fixture City, CA<\/option>/);
    expect(isSelectablePortalChoice(observed, "Fixture City, CA")).toBe(true);
    expect(isSelectablePortalChoice(observed, "Fixture City, NY")).toBe(false);
    expect(isSelectablePortalChoice(observed, "Fixture City")).toBe(false);
  });

  it("shows the label once and offers no editable field when all observed choices are indistinguishable", () => {
    const observed = { choices: ["Fixture City, CA", "Fixture City, CA"] };
    const html = render(observed);
    expect(html).toContain("Resolve this question on the job site.");
    expect(html.match(/Fixture City, CA/g)).toHaveLength(1);
    expect(html).not.toMatch(/<(select|textarea|input)\b/);
    expect(isSelectablePortalChoice(observed, "Fixture City, CA")).toBe(false);
  });

  it("renders observed labels as plain text", () => {
    const html = render({ choices: ["<img src=x>"] });
    expect(html).toContain("&lt;img src=x&gt;");
    expect(html).not.toContain("<img src=x>");
  });
});
