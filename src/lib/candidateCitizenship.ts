import { countryName } from "./countryNames";

export interface CandidateCitizenship {
  citizenship_country: string | null;
  is_citizen: boolean | null;
  is_us_green_card_holder: boolean | null;
}

export const CANDIDATE_CITIZENSHIP_FIELDS = ["citizenship_country", "is_citizen", "is_us_green_card_holder"] as const;

const citizenshipRules: Partial<Record<string, { greenCard: boolean }>> = {
  US: { greenCard: true },
};

export function supportsGreenCardStatus(country: string | null | undefined): boolean {
  return !!country && citizenshipRules[country]?.greenCard === true;
}

export function readCitizenship(candidate?: Partial<CandidateCitizenship>): CandidateCitizenship {
  return {
    citizenship_country: candidate?.citizenship_country ?? null,
    is_citizen: candidate?.is_citizen ?? null,
    is_us_green_card_holder: candidate?.is_us_green_card_holder ?? null,
  };
}

export function parseCandidateCitizenship(body: Record<string, unknown>):
  { ok: true; value: CandidateCitizenship | undefined } | { ok: false; error: string } {
  if (!CANDIDATE_CITIZENSHIP_FIELDS.some((field) => field in body)) return { ok: true, value: undefined };

  const country = body.citizenship_country ?? null;
  const citizen = body.is_citizen ?? null;
  const greenCard = body.is_us_green_card_holder ?? null;
  if (country !== null && (typeof country !== "string" || !countryName(country))) {
    return { ok: false, error: "Choose a valid citizenship country." };
  }
  if ((citizen !== null && typeof citizen !== "boolean") || (greenCard !== null && typeof greenCard !== "boolean")) {
    return { ok: false, error: "Select Yes, No, or Not recorded for the citizenship fields." };
  }
  if (!country && (citizen !== null || greenCard !== null)) {
    return { ok: false, error: "Choose the country before recording citizenship status." };
  }
  if (!supportsGreenCardStatus(country) && greenCard !== null) {
    return { ok: false, error: "Green Card Holder is only available for the United States." };
  }
  return { ok: true, value: { citizenship_country: country, is_citizen: citizen, is_us_green_card_holder: greenCard } };
}

export function optTrackingEnabled(isCitizen: boolean | null | undefined): boolean {
  return isCitizen !== true;
}

export function citizenshipLabel(candidate: Partial<CandidateCitizenship>): string {
  const country = countryName(candidate.citizenship_country);
  if (!country) return "Citizenship unrecorded";
  const status = candidate.is_citizen === true ? "Citizen" : candidate.is_citizen === false ? "Non-citizen" : "Citizenship unrecorded";
  return `${country} · ${status}`;
}
