/** Keep contact information, tokens and links out of untrusted question text. */
export function redactAnswerText(value: string): string {
  return value
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted email]")
    .replace(/https?:\/\/\S+/gi, "[redacted URL]")
    .replace(/\+?\d[\d ().-]{7,}\d\b/g, "[redacted number]")
    .replace(/\b(?:password|passcode|verification code|one.time code|token|secret|credential)\s*[:=]\s*\S+/gi, "[redacted secret]");
}
