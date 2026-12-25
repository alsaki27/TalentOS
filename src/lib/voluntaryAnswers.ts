// Voluntary self-identification answers kept on the candidate profile. The
// wording follows the U.S. federal forms, which the worker matches on every site.
const decline = "Decline to self-identify";
const notHispanic = (race: string) => `${race} (Not Hispanic or Latino)`;

export const VOLUNTARY_ANSWERS = [
  { field: "eeo_gender", label: "Sex", options: ["Male", "Female", "Non-binary", decline] },
  { field: "eeo_race", label: "Race or ethnicity", options: ["Hispanic or Latino",
    ...["White", "Black or African American", "Asian", "American Indian or Alaska Native",
      "Native Hawaiian or Other Pacific Islander", "Two or More Races"].map(notHispanic), decline] },
  { field: "eeo_veteran", label: "Veteran status", options: ["I am not a protected veteran",
    "I identify as one or more of the classifications of a protected veteran", decline] },
  { field: "eeo_disability", label: "Disability status", options: [
    "No, I do not have a disability and have not had one in the past",
    "Yes, I have a disability, or have had one in the past", "I do not want to answer"] },
] as const;

export type VoluntaryField = typeof VOLUNTARY_ANSWERS[number]["field"];
export type VoluntaryAnswersNeeded = { candidateId: string; candidateName: string; missing: VoluntaryField[]; openTickets: number };
