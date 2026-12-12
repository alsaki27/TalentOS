import { describe, expect, it } from "vitest";
import { classifyAccountMail } from "@/lib/integrations/accountMail";

const mail = (subject: string, bodyText = "", direction: "inbound" | "outbound" = "inbound") =>
  ({ subject, bodyText, direction });

describe("account mail classification", () => {
  it("separates reset, verification, and signup mail from ordinary application receipts", () => {
    expect(classifyAccountMail(mail("Reset your password", "Use code 123456"))).toBe("password_reset");
    expect(classifyAccountMail(mail("Verify your email", "Open the link"))).toBe("verification");
    expect(classifyAccountMail(mail("Your account has been created"))).toBe("signup");
    expect(classifyAccountMail(mail("Application received", "Thank you for applying"))).toBeNull();
  });
  it("never indexes sent mail as a received recovery message", () => {
    expect(classifyAccountMail(mail("Reset your password", "", "outbound"))).toBeNull();
  });
});
