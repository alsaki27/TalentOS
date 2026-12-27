import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/neon", () => ({ query: vi.fn() }));
import { fieldsOf, placesOf, summarizeActiveFields } from "@/server/services/activeFieldsService";

const row = { id: "1", roles: "Senior Mechanical Engineer\nManufacturing", preferred_locations: "Austin, TX or remote",
  work_authorization: "US Citizen", visa_status: null, citizenship_status: null, security_clearance: "None" };

describe("active candidates' fields", () => {
  it("reads states, remote and relocation from free text", () => {
    expect(placesOf("Austin, TX or remote").sort()).toEqual(["TX", "remote"]);
    expect(placesOf("West Virginia")).toEqual(["WV"]);
    expect(placesOf("Open to relocation")).toEqual(["anywhere"]);
    expect(placesOf(null)).toEqual(["anywhere"]);
    expect(placesOf("in or near Ohio")).toEqual(["OH"]);
  });
  it("maps target roles onto the job pool's fields", () => {
    expect(fieldsOf("Mechanical Engineer II")).toContain("mechanical");
    expect(fieldsOf("")).toEqual([]);
  });
  it("returns totals without names or ids", () => {
    const summary = summarizeActiveFields([row, { ...row, id: "2", roles: null }]);
    expect(summary.candidates).toBe(2);
    expect(summary.unmatched).toBe(1);
    const mechanical = summary.fields.find((f) => f.field === "mechanical")!;
    expect(mechanical.places).toContainEqual({ state: "TX", candidates: 1, citizen: true, clearance: false });
    expect(JSON.stringify(summary)).not.toContain("Austin");
  });
});
