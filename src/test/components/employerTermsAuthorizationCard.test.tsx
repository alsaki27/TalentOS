import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EmployerTermsAuthorizationCard, EmployerTermsAuthorizationView, describeEmployerTerms,
  type EmployerTermsState, type EmployerTermsViewProps } from "@/components/candidates/EmployerTermsAuthorizationCard";

const noop = () => undefined;
const none: EmployerTermsState = { authorized: false, authorizationVersion: null, authorizedBy: null, authorizedAt: null, revokedAt: null, note: null, botAcceptanceEnabled: true };
const yes: EmployerTermsState = { authorized: true, authorizationVersion: "employer-terms-v1", authorizedBy: { id: "u1", name: "Maya Manager" },
  authorizedAt: "2026-12-17T10:00:00.000Z", revokedAt: null, note: null, botAcceptanceEnabled: true };
const base: EmployerTermsViewProps = { state: none, loading: false, busy: false, error: "", notice: "", confirmed: false,
  onConfirmedChange: noop, onAuthorize: noop, onRevoke: noop };
const render = (props: Partial<EmployerTermsViewProps>) => renderToStaticMarkup(createElement(EmployerTermsAuthorizationView, { ...base, ...props }));

describe("EmployerTermsAuthorizationCard", () => {
  it("shows Not authorized with a required confirmation and a disabled Authorize button", () => {
    const html = render({});
    expect(html).toContain("Employer portal terms");
    expect(html).toContain("Not authorized");
    expect(html).toContain("I confirm the candidate agreed");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Authorize<\/button>/);
    expect(html).not.toContain("Revoke");
  });
  it("enables Authorize once the candidate agreement is confirmed", () => {
    const html = render({ confirmed: true });
    expect(html).toMatch(/<input type="checkbox" checked=""/);
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Authorize<\/button>/);
  });
  it("shows version, person and date when authorized, with a Revoke button and no confirmation box", () => {
    const html = render({ state: yes });
    expect(html).toContain("Authorized (employer-terms-v1, by Maya Manager, 2026-12-17)");
    expect(html).toContain(">Revoke<");
    expect(html).not.toContain('type="checkbox"');
  });
  it("describes the states as plain text", () => {
    expect(describeEmployerTerms(null)).toBe("Not authorized");
    expect(describeEmployerTerms({ ...yes, authorized: false })).toBe("Not authorized");
    expect(describeEmployerTerms({ ...yes, authorizedBy: null })).toContain("by unknown");
  });
  it("warns when the server switch is off and surfaces errors accessibly", () => {
    expect(render({ state: { ...none, botAcceptanceEnabled: false } })).toContain("server switch is off");
    expect(render({ state: yes })).not.toContain("server switch is off");
    expect(render({ error: "Permission denied" })).toContain('role="alert"');
  });
  it("renders a loading shell without an authorize button before the status loads", () => {
    const html = renderToStaticMarkup(createElement(EmployerTermsAuthorizationCard, { candidateId: "c1" }));
    expect(html).toContain("Loading");
    expect(html).not.toContain(">Authorize<");
  });
});
