type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : undefined;
}

function document(value: unknown): JsonObject | undefined {
  if (typeof value !== "string") return object(value);
  try {
    return object(JSON.parse(value));
  } catch {
    return undefined;
  }
}

/** Studio contact fields are authoritative, including intentionally empty values. */
export function readResumeContact(content: unknown): JsonObject | undefined {
  const resume = document(content);
  return object(resume?.personalInfo) ?? object(resume?.header);
}

/** Use the same contact shape as the Studio editor. An empty email on a saved header stays empty. */
export function readResumeEmail(content: unknown): string | undefined {
  const contact = readResumeContact(content);
  if (!contact) return undefined;
  return typeof contact.email === "string" ? contact.email : "";
}

export function withResumeEmail(content: unknown, email: string | undefined): unknown {
  if (email === undefined) return content;
  const resume = document(content);
  if (!resume) return content;
  const field = object(resume.personalInfo) ? "personalInfo" : "header";
  const contact = object(resume[field]);
  if (contact?.email === email) return content;
  return { ...resume, [field]: { ...contact, email } };
}
