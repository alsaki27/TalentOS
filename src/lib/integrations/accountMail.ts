import type { GmailMessage } from "./gmailApi";

export type AccountMailCategory = "signup" | "verification" | "password_reset";

/** Classify in memory; the caller persists metadata only. */
export function classifyAccountMail(message: Pick<GmailMessage, "direction" | "subject" | "bodyText">): AccountMailCategory | null {
  if (message.direction !== "inbound") return null;
  const text = `${message.subject || ""}\n${(message.bodyText || "").slice(0, 2000)}`.toLowerCase();
  if (/reset (?:your |the )?password|password reset|forgot (?:your )?password|recover (?:your )?account/.test(text))
    return "password_reset";
  if (/verify (?:your )?(?:email|account)|confirm (?:your )?email|verification code|one[- ]time (?:password|code)|activate (?:your )?account/.test(text))
    return "verification";
  if (/account (?:has been )?created|created (?:your )?account|complete (?:your )?(?:candidate )?profile|finish (?:setting up|creating) (?:your )?account/.test(text))
    return "signup";
  return null;
}
