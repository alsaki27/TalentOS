import { describe, expect, it } from "vitest";
import { unwrapLinkedInRedirect } from "@/lib/linkedInRedirect";

const wrap = (url: string, rest = "&urlhash=AbC1&mt=xyz&isSdui=true") =>
  `https://www.linkedin.com/safety/go/?url=${encodeURIComponent(url)}${rest}`;

describe("unwrapLinkedInRedirect", () => {
  it.each([
    ["Workday", "https://acme.wd1.myworkdayjobs.com/en-US/Careers/job/Tampa/Engineer_R1?bid=370&source=LinkedIn", "https://acme.wd1.myworkdayjobs.com/en-US/Careers/job/Tampa/Engineer_R1"],
    ["Cornerstone, whose own field stays", "https://acme.csod.com/ux/ats/careersite/4/home/requisition/1786?c=acme&source=LinkedIn", "https://acme.csod.com/ux/ats/careersite/4/home/requisition/1786?c=acme"],
    ["an employer page that names its job in the query", "https://www.acme.com/jobs/?gh_jid=5015339101&gh_src=2f01", "https://www.acme.com/jobs/?gh_jid=5015339101"],
    ["an address without tracking", "https://acme.applytojob.com/apply/AbCdEf1234/CAD%20Technician", "https://acme.applytojob.com/apply/AbCdEf1234/CAD%20Technician"],
  ])("returns the employer address without LinkedIn's checksum and tracking: %s", (_name, url, expected) =>
    expect(unwrapLinkedInRedirect(wrap(url))).toBe(expected));
  it.each([
    ["an ordinary LinkedIn posting", "https://www.linkedin.com/jobs/view/123/"],
    ["a wrapped LinkedIn address", wrap("https://www.linkedin.com/jobs/view/123/")],
    ["a wrapped http address", wrap("http://acme.com/job")],
    ["two addresses", wrap("https://a.com/", "&url=https%3A%2F%2Fb.com%2F")],
    ["another site using the same path", "https://linkedin.com.evil.io/safety/go/?url=https%3A%2F%2Fa.com%2F"],
    ["nothing", null],
  ])("returns null for %s", (_name, value) => expect(unwrapLinkedInRedirect(value)).toBeNull());
});
