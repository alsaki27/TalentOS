import { describe, expect, it } from "vitest";
import { candidateTimezoneForSave, resolveLocationTimezone } from "@/server/services/locationTimezoneService";
import { locationTimezoneMetadata } from "@/server/data/locationTimezonesData";

describe("worldwide location timezone resolution", () => {
  it.each([
    ["Montreal, QC, Canada", "America/Toronto"],
    ["Montréal, Quebec, CAN", "America/Toronto"],
    ["Vancouver, BC, Canada", "America/Vancouver"],
    ["London, UK", "Europe/London"],
    ["Paris, France", "Europe/Paris"],
    ["Berlin, Germany", "Europe/Berlin"],
    ["Sydney, NSW, Australia", "Australia/Sydney"],
    ["Tokyo, Japan", "Asia/Tokyo"],
    ["Dhaka, Bangladesh", "Asia/Dhaka"],
    ["Kolkata, India", "Asia/Kolkata"],
    ["Kathmandu, Nepal", "Asia/Kathmandu"],
    ["Dubai, United Arab Emirates", "Asia/Dubai"],
    ["Sao Paulo, SP, Brazil", "America/Sao_Paulo"],
    ["Nairobi, Kenya", "Africa/Nairobi"],
    ["Cape Town, South Africa", "Africa/Johannesburg"],
    ["Auckland, New Zealand", "Pacific/Auckland"],
    ["Dallas, TX", "America/Chicago"],
    ["El Paso, TX, USA", "America/Denver"],
    ["Pensacola, FL", "America/Chicago"],
    ["Phoenix, AZ", "America/Phoenix"],
  ])("resolves %s to its IANA timezone", async (location, timezone) => {
    expect(await resolveLocationTimezone(location)).toMatchObject({ status: "resolved", timezone });
  });

  it("requires an explicit choice when a city exists in different timezones", async () => {
    const result = await resolveLocationTimezone("London");
    expect(result.status).toBe("ambiguous");
    expect(result.timezone).toBeNull();
    expect(result.options.map((option) => option.timezone)).toEqual(expect.arrayContaining(["Europe/London", "America/Toronto"]));
    await expect(candidateTimezoneForSave("London")).rejects.toThrow("Several places");
    expect(await candidateTimezoneForSave("London", "Europe/London")).toBe("Europe/London");
  });

  it("does not guess for unsupported locations or contradictory countries", async () => {
    for (const location of ["Remote", "NoSuchCity-938521", "Montreal, TX, Canada", "Dallas, TX, Canada", null, "", "x".repeat(301)]) {
      expect(await resolveLocationTimezone(location)).toMatchObject({ status: "unknown", timezone: null });
    }
    expect(await candidateTimezoneForSave("Remote", "Asia/Dhaka")).toBe("Asia/Dhaka");
    await expect(candidateTimezoneForSave("Montreal, QC, Canada", "Asia/Dhaka")).rejects.toThrow("does not match");
    await expect(candidateTimezoneForSave("Remote", "Not/AZone")).rejects.toThrow("valid timezone");
  });

  it("uses an attributed world dataset and daylight-saving aware timezone IDs", async () => {
    expect(locationTimezoneMetadata.placeCount).toBeGreaterThan(100_000);
    expect(locationTimezoneMetadata.timezoneCount).toBeGreaterThan(300);
    const { timezone } = await resolveLocationTimezone("Montreal, QC, Canada");
    const hour = (date: string) => new Intl.DateTimeFormat("en", { timeZone: timezone!, hour: "2-digit", hourCycle: "h23" }).format(new Date(date));
    expect(hour("2026-01-15T12:00:00Z")).toBe("07");
    expect(hour("2026-07-15T12:00:00Z")).toBe("08");
  });
});
