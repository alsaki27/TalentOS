/**
 * Employers too large to apply to. Staff edit the live list at /very-large-companies (table
 * very_large_companies). This is the starting list, used only if that table cannot be read.
 * Cutoff: about 50,000 or more employees worldwide, plus the ones Skarion named or skipped.
 */
export const STARTING_VERY_LARGE_COMPANIES = [
  // Named or skipped by Skarion, and the other names already held back from Muse
  "SpaceX", "Nidec", "Schneider Electric", "LG", "LG Electronics", "LG Energy Solution", "Evolution", "Amazon", "Amazon.com",
  "Amazon.com Services", "Amazon Web Services", "AWS", "Google", "Meta", "GE Vernova", "Ford", "Ford Motor Company",
  "Hewlett Packard Enterprise", "HPE", "Apple", "Netflix", "Microsoft", "GitHub", "Lenovo", "GSK",
  // Technology
  "Alphabet", "Nvidia", "Intel", "IBM", "Oracle", "Salesforce", "Cisco", "Dell", "Dell Technologies", "HP", "Samsung",
  "Samsung Electronics", "Sony", "Panasonic", "Tesla",
  // Industrial, energy, aerospace and automotive
  "Siemens", "Siemens Energy", "ABB", "GE", "General Electric", "GE Aerospace", "GE HealthCare", "Honeywell", "Hitachi",
  "Hitachi Energy", "Bosch", "Eaton", "Emerson", "Boeing", "Lockheed Martin", "RTX", "Raytheon", "Northrop Grumman",
  "General Dynamics", "General Motors", "Toyota",
  // Consulting and IT services
  "Accenture", "Deloitte", "PwC", "EY", "KPMG", "Infosys", "Tata Consultancy Services", "TCS", "Cognizant", "Capgemini",
  // Finance
  "JPMorgan Chase", "JPMorganChase", "JP Morgan", "Bank of America", "Wells Fargo", "Citi", "Citigroup", "Goldman Sachs",
  "Morgan Stanley",
  // Retail, health, telecom, media and delivery
  "Walmart", "Target", "Costco", "The Home Depot", "Home Depot", "UnitedHealth Group", "CVS Health", "Johnson & Johnson",
  "Pfizer", "Verizon", "AT&T", "T-Mobile", "Comcast", "Disney", "The Walt Disney Company", "FedEx", "UPS",
];

const SUFFIXES = /( (inc|incorporated|llc|ltd|limited|corp|corporation|co|company|plc|lp|llp|gmbh|usa|us))+$/;

/** A company's name without case, punctuation, a bracketed note, a leading "the" or a legal ending. */
export function companyMatchName(name: string | null | undefined): string {
  return (name ?? "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9&]+/g, " ").trim()
    .replace(/^the /, "").replace(SUFFIXES, "").trim();
}

/** Whole names only, so "Meta Fabrication" is not Meta and "Ford Audio-Video" is not Ford. */
export function isOnCompanyList(company: string | null | undefined, list: readonly string[]): boolean {
  const name = companyMatchName(company);
  return name !== "" && list.some((entry) => companyMatchName(entry) === name);
}
