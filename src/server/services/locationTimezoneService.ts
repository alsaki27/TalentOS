import { isIanaTimezone, type LocationTimezoneResult } from "@/lib/locationTimezone";
import { deriveTimezoneFromLocation } from "@/lib/usTimezoneFromLocation";

interface GeographicIndex {
  index: string;
  regions: [string, string, string, string[]][];
  zones: string[];
  countries: Record<string, [string, string]>;
}

let indexPromise: Promise<GeographicIndex> | undefined;
async function geographicIndex(): Promise<GeographicIndex> {
  if (!indexPromise) indexPromise = (async () => {
    const { locationTimezoneGzip } = await import("@/server/data/locationTimezonesData");
    const compressed = atob(locationTimezoneGzip);
    const bytes = new Uint8Array(compressed.length);
    for (let index = 0; index < compressed.length; index++) bytes[index] = compressed.charCodeAt(index);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    return await new Response(stream).json() as GeographicIndex;
  })().catch((error) => { indexPromise = undefined; throw error; });
  return indexPromise;
}

function key(value: string): string {
  return value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/ß/g, "ss").replace(/ς/g, "σ").replace(/[^\p{L}\p{N}_]+/gu, " ").trim();
}

const unknown = (): LocationTimezoneResult => ({ status: "unknown", timezone: null, options: [] });

/** Resolve against attributed worldwide place data, never population-based guesses. */
export async function resolveLocationTimezone(location: unknown): Promise<LocationTimezoneResult> {
  if (typeof location !== "string" || !location.trim() || location.length > 300) return unknown();
  const parts = location.split(",").map(key).filter(Boolean);
  if (!parts.length) return unknown();
  const data = await geographicIndex();
  const marker = "\n" + parts[0] + "\t";
  const start = data.index.indexOf(marker);
  const tokens = start < 0 ? [] : data.index.slice(start + marker.length, data.index.indexOf("\n", start + marker.length)).split(",");
  const qualifiers = parts.slice(1);
  const options = tokens.flatMap((token) => {
    const [regionIndex, zoneIndex] = token.split(":").map(Number);
    const [country, name, ascii, aliases] = data.regions[regionIndex];
    const countryInfo = data.countries[country] ?? [country, country];
    const names = [country, ...countryInfo, name, ascii, ...aliases, ...(country === "GB" ? ["UK"] : [])].map(key);
    if (!qualifiers.every((part) => names.includes(part))) return [];
    const timezone = data.zones[zoneIndex];
    if (!isIanaTimezone(timezone)) return [];
    return [{ timezone, label: [name, countryInfo[0], timezone].filter(Boolean).join(" · ") }];
  });
  const unique = [...new Map(options.map((option) => [option.timezone, option])).values()]
    .sort((a, b) => a.label.localeCompare(b.label));
  if (unique.length === 1) return { status: "resolved", timezone: unique[0].timezone, options: unique };
  if (unique.length > 1) return { status: "ambiguous", timezone: null, options: unique };

  // Retain the existing state-only US behavior for places absent from the city
  // extract, but never interpret an explicit foreign country as a US state.
  const foreignCountry = qualifiers.some((part) => Object.entries(data.countries).some(([code, info]) =>
    code !== "US" && [code, ...info].map(key).includes(part)));
  if (!tokens.length && !foreignCountry) {
    const legacy = deriveTimezoneFromLocation(location);
    if (legacy.timezone && isIanaTimezone(legacy.timezone)) return {
      status: "resolved", timezone: legacy.timezone, options: [{ timezone: legacy.timezone, label: legacy.timezone }],
    };
  }
  return unknown();
}

/** Server validation shared by create, edit and the location picker. */
export async function candidateTimezoneForSave(location: unknown, choice?: unknown): Promise<string | null> {
  const result = await resolveLocationTimezone(location);
  if (choice !== undefined && choice !== null && choice !== "") {
    if (!isIanaTimezone(choice)) throw new Error("Select a valid timezone.");
    if (result.status !== "unknown" && !result.options.some((option) => option.timezone === choice)) {
      throw new Error("The selected timezone does not match this location. Check the city and country.");
    }
    return choice;
  }
  if (result.status === "ambiguous") throw new Error("Several places match this location. Add the country or select the candidate's timezone.");
  return result.timezone;
}
