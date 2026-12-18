import { sha256Hex } from "@/lib/sha256";

// P29 used json.dumps(content, sort_keys=True, ensure_ascii=True) with
// Python's default separator spaces. Its key ordering compares Unicode
// code points, while JavaScript's default sort compares UTF-16 code units.
function compareKeys(left: string, right: string): number {
  for (let i = 0; i < left.length && i < right.length;) {
    const a = left.codePointAt(i)!;
    const b = right.codePointAt(i)!;
    if (a !== b) return a - b;
    i += a > 0xffff ? 2 : 1;
  }
  return left.length - right.length;
}

function quote(value: string): string {
  // Escape each UTF-16 unit separately, including both halves of a pair.
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, unit =>
    "\\u" + unit.charCodeAt(0).toString(16).padStart(4, "0"));
}

function numberText(value: number): string {
  if (!Number.isFinite(value) || Object.is(value, -0) ||
      (Number.isInteger(value) && !Number.isSafeInteger(value))) {
    throw new TypeError("Unsupported JSON number");
  }
  // Never try alternate spellings for a lost integer/float distinction.
  if (value === 0 || Math.abs(value) >= 1e-4) return String(value);
  return value.toExponential().replace(/e-(\d)$/, "e-0$1");
}

function encode(value: unknown, ancestors: Set<object>): string {
  if (value === null || typeof value === "boolean") return String(value);
  if (typeof value === "string") return quote(value);
  if (typeof value === "number") return numberText(value);
  if (typeof value !== "object" || ancestors.has(value)) throw new TypeError("Expected acyclic JSON");

  const array = Array.isArray(value);
  const proto = Object.getPrototypeOf(value);
  if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) {
    throw new TypeError("Expected a plain JSON object or array");
  }
  const keys = Object.keys(value);
  if (Reflect.ownKeys(value).length !== keys.length + (array ? 1 : 0) ||
      (array && (keys.length !== value.length || keys.some((key, index) => key !== String(index))))) {
    throw new TypeError("Unsupported JSON properties");
  }

  ancestors.add(value);
  if (!array) keys.sort(compareKeys);
  const fields = keys.map(key => {
    const entry = Object.getOwnPropertyDescriptor(value, key);
    if (!entry || !("value" in entry)) throw new TypeError("Expected JSON data properties");
    const text = encode(entry.value, ancestors);
    return array ? text : quote(key) + ": " + text;
  });
  ancestors.delete(value);
  return array ? "[" + fields.join(", ") + "]" : "{" + fields.join(", ") + "}";
}

/** Compute one legacy document checksum. It is not an approval or a PDF digest. */
export async function p29ContentHash(content: unknown): Promise<string | null> {
  try {
    return await sha256Hex(encode(content, new Set()));
  } catch {
    return null;
  }
}
