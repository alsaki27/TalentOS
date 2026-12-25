import { describe, expect, it } from "vitest";
import { describeEmailLinks, describeEmailWording, extractEmailVerificationCodeCandidates, extractRecoveryLinkCandidates } from "@/server/services/accountRecoveryEmailContent";

describe("account recovery message extraction", () => {
  it("keeps only unique HTTPS portal reset links and excludes unrelated actions", () => {
    const links = extractRecoveryLinkCandidates({
      portalOrigin: "https://boards.greenhouse.io",
      receivedAt: "2026-12-12T12:00:00.000Z",
      now: Date.parse("2026-12-12T12:01:00.000Z"),
      html: '<a href="https://boards.greenhouse.io/reset?token=fixtureA&amp;sig=x">Reset your password</a>' +
        '<a href="https://boards.greenhouse.io/unsubscribe?token=no">Unsubscribe</a>' +
        '<a href="https://evil.example.test/reset?token=no">Reset</a>' +
        '<a href="http://boards.greenhouse.io/reset?token=no">Reset</a>',
      text: "https://boards.greenhouse.io/reset?token=fixtureA&sig=x",
    });
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ anchorText: "Reset your password", approvedHostBinding: true });
    expect(links[0]).not.toHaveProperty("singleUseVerified");
    expect(links[0].url).toContain("token=fixtureA");
    expect(links[0].expiresAt).toBe("2026-12-12T12:10:00.000Z");
  });

  it("extracts labeled email verification codes only and tolerates invalid HTML entities", () => {
    expect(extractEmailVerificationCodeCandidates("Verification code: 123456. Your login code 999999", "<b>&#99999999; Confirmation code 456789</b>"))
      .toEqual(["123456", "456789"]);
    expect(extractEmailVerificationCodeCandidates("Your security code is 123456", "Authenticator code 654321"))
      .toEqual(["123456"]);
  });
  it("extracts one HTTPS verification link on the portal host and drops marketing, help, reset and foreign links", () => {
    const links = extractRecoveryLinkCandidates({
      portalOrigin: "https://boards.greenhouse.io",
      receivedAt: "2026-12-12T12:00:00.000Z",
      now: Date.parse("2026-12-12T12:01:00.000Z"),
      subjectKind: "email_verification",
      html: '<a href="https://boards.greenhouse.io/verify?token=fixtureV&amp;sig=x">Verify your email</a>' +
        '<a href="https://boards.greenhouse.io/help/verification">Help center</a>' +
        '<a href="https://boards.greenhouse.io/forgot-password?token=no">Forgot password</a>' +
        '<a href="https://evil.example.test/verify?token=no">Verify</a>' +
        '<a href="http://boards.greenhouse.io/verify?token=no">Verify</a>',
      text: "Verify your email: https://boards.greenhouse.io/verify?token=fixtureV&sig=x",
    });
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ anchorText: "Verify your email", approvedHostBinding: true });
    expect(links[0].url).toBe("https://boards.greenhouse.io/verify?token=fixtureV&sig=x");
    expect(links[0].expiresAt).toBe("2026-12-12T12:10:00.000Z");
  });

  it("keeps a reset-style path for password_reset callers but drops it for email_verification", () => {
    const base = { portalOrigin: "https://boards.greenhouse.io", receivedAt: "2026-12-12T12:00:00.000Z",
      now: Date.parse("2026-12-12T12:01:00.000Z"), html: "", text: "https://boards.greenhouse.io/reset-password?token=fixtureR" };
    expect(extractRecoveryLinkCandidates(base)).toHaveLength(1);
    expect(extractRecoveryLinkCandidates({ ...base, subjectKind: "email_verification" })).toHaveLength(0);
  });

  it("returns two candidates for two distinct verification links and none for a LinkedIn or Indeed portal origin", () => {
    const two = extractRecoveryLinkCandidates({
      portalOrigin: "https://jobs.lever.co", receivedAt: "2026-12-12T12:00:00.000Z", now: Date.parse("2026-12-12T12:01:00.000Z"),
      subjectKind: "email_verification", html: "",
      text: "https://jobs.lever.co/verify?t=a https://auth.lever.co/confirm?t=b",
    });
    expect(two).toHaveLength(2);
    expect(extractRecoveryLinkCandidates({
      portalOrigin: "https://www.indeed.com", receivedAt: "2026-12-12T12:00:00.000Z", now: Date.parse("2026-12-12T12:01:00.000Z"),
      html: "", text: "https://www.indeed.com/verify?t=a",
    })).toHaveLength(0);
    expect(extractRecoveryLinkCandidates({
      portalOrigin: "https://www.linkedin.com", receivedAt: "2026-12-12T12:00:00.000Z", now: Date.parse("2026-12-12T12:01:00.000Z"),
      subjectKind: "email_verification", html: "", text: "https://www.linkedin.com/verify?t=a",
    })).toHaveLength(0);
  });

  it("describes links by host and path shape without tokens, addresses or query values", () => {
    const shapes = describeEmailLinks(
      '<a href="https://acme.wd1.myworkdayjobs.com/en-US/External/activate/a1B2c3D4e5?redirect=%2Fsecret">Verify</a>',
      "http://click.example.test/u/person@example.test/abc123");
    expect(shapes).toEqual(["https://acme.wd1.myworkdayjobs.com/en-US/External/activate/*?*", "http://click.example.test/u/*/*"]);
  });

  it("describes an email's wording without names, codes, addresses or tokens", () => {
    const wording = describeEmailWording("<style>p{color:red}</style><p>Hi Synthetic&nbsp;Person,</p><p>Your one-time passcode is <b>482913</b>.</p>" +
      "<p>AB12-cd34 person@example.test https://acme.example.test/t/Zz9</p>", "");
    expect(wording).toContain("Your one-time passcode is 999999");
    expect(wording).not.toMatch(/synthetic|person|482913|AB12|cd34|example|acme|Zz9|color/i);
  });

  // Shape of Workday's real message: HTML only, with the address as plain text and no anchor.
  const workdayMessage = (address: string) => "<html><head><style>a{color:blue}</style></head><body><div>Click this link to confirm your email address " +
    `and complete setup for your candidate account<br><br>${address}<br><br>The link will expire after 24 hours.</div></body></html>`;
  const workday = { portalOrigin: "https://acme.wd1.myworkdayjobs.com", receivedAt: "2026-12-12T12:00:00.000Z",
    now: Date.parse("2026-12-12T12:01:00.000Z"), text: "", subjectKind: "email_verification" as const };

  it("reads a verification address written as plain text in an HTML email", () => {
    const url = "https://acme.wd1.myworkdayjobs.com/External/activate/fixtureToken1/?redirect=%2FExternal&x=1";
    for (const address of [url.replace("&", "&amp;"), `${url.replace("&", "&amp;")}&nbsp;`, `&lt;${url.replace("&", "&amp;")}&gt;`,
      url.replace("&", "&amp;").replace("activate/", "activate/<wbr>")]) {
      expect(extractRecoveryLinkCandidates({ ...workday, html: workdayMessage(address) }).map(link => link.url)).toEqual([url]);
    }
    expect(describeEmailLinks(workdayMessage(url), "")).toEqual(["https://acme.wd1.myworkdayjobs.com/External/activate/*/?*"]);
  });

  it("still refuses plain-text addresses on other hosts, over http, in hidden markup or shown as another link's label", () => {
    for (const address of ["https://acme.wd1.myworkdayjobs.com.evil.test/activate/a", "http://acme.wd1.myworkdayjobs.com/activate/a",
      "<!-- https://acme.wd1.myworkdayjobs.com/activate/a -->",
      '<a href="https://evil.test/a">https://acme.wd1.myworkdayjobs.com/activate/a</a>']) {
      expect(extractRecoveryLinkCandidates({ ...workday, html: workdayMessage(address) })).toHaveLength(0);
    }
  });
});
