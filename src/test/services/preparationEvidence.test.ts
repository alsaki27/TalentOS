import { describe, expect, it } from "vitest";
import { withPreparationEvidence, type PreparationEvidence } from "@/server/services/preparationEvidence";
import type { ApprovedApplicationAnswers } from "@/lib/candidateApplicationFacts";

const identity = { candidateId: "candidate-a", applicationId: "ticket-a", jobId: "job-a" };
const empty: ApprovedApplicationAnswers = { answers: {}, evidence: {}, blocked: [] };
const profile = {
  name: "Unverified Contact", email: "candidate@example.invalid", phone: "555-010-0909",
  current_location: "Chicago, IL", timezone: "America/Chicago", verified_skills: ["CAD", "OpenRoads"],
  target_roles: "Designer", target_industries: ["Engineering", "Transport"], preferred_locations: "Seattle",
  location_preference: "Local", work_mode_preference: "Hybrid",
  salary_expectation: "USD 90000", available_start_date: "2027-01-01", citizenship_country: "Sensitive",
  work_authorization: "Sensitive", visa_status: "Sensitive", notes: "Sensitive", password: "Sensitive",
};
const school = { school: "Example College", degree: "BSc", field: "Civil Engineering", gpa: "3.9", graduationDate: "2024-05" };
const current = { company: "Example Engineering", title: "Engineer", isCurrent: true, bullets: [{ text: "Sensitive" }] };
const resume = {
  header: { fullName: "Sensitive", birthDate: "Sensitive", profileImage: "Sensitive" },
  summary: { text: "Sensitive" }, experience: [{ title: "Earlier role", endDate: "2025" }, current],
  education: [school], skills: [{ skills: ["CAD", "BIM", "cad"] }], certifications: [{ name: "LEED" }],
  certificationEntries: [{ title: "PMP", description: "Sensitive" }], other: "Sensitive",
};
const source: PreparationEvidence = {
  resumeVersionId: "version-a", pdfHash: "a".repeat(64), profile, resume,
};
const approved = (question: string, answer: string, sourceRef = "candidate_attested:record"): ApprovedApplicationAnswers => ({
  answers: { [question]: answer },
  evidence: { [question]: { factId: "saved", revision: 2, sourceRef, expiresAt: "2027-01-01T00:00:00Z" } },
  blocked: [],
});
const read = (partial: Partial<PreparationEvidence> = {}, facts = empty) =>
  withPreparationEvidence(facts, { ...source, ...partial }, identity);

function savedAnswers(values: Record<string,string>): ApprovedApplicationAnswers {
  return { answers:values, blocked:[], evidence:Object.fromEntries(Object.entries(values).map(([label,value]) =>
    [label,{...approved(label,value).evidence[label],factId:crypto.randomUUID()}])) };
}

describe("candidate-bound preparation evidence", () => {
  it("marks only the current staff-approved revision for this application without changing the saved bank", () => {
    const question = "How did you learn about this position?";
    const origin = "document:staff-entry:11111111-1111-1111-1111-111111111111:worker-request:22222222-2222-2222-2222-222222222222";
    const bank = approved(question, "Job board", origin);
    const source = { sameJobRevisions: { saved: 2 }, resume: {}, profile: {} };
    expect(read(source, bank).evidence[question]).toMatchObject({ sameJob: true, revision: 2 });
    expect(bank.evidence[question]).not.toHaveProperty("sameJob");
    expect(read({ ...source, sameJobRevisions: { saved: 1 } }, bank)).toEqual(bank);
    expect(read(source, approved(question, "Job board", "global_application_answer")).evidence[question])
      .not.toHaveProperty("sameJob");
    expect(read(source, approved(question, "Job board")).evidence[question]).not.toHaveProperty("sameJob");
  });

  it("uses only matching public profile links from the overview and selected résumé, including native format", () => {
    const linkedin = "https://www.linkedin.com/in/fixture-user";
    const github = "https://github.com/fixture-user";
    const portfolio = "https://portfolio.example.org/work";
    const profile = { linkedin_url: linkedin, github_url: github, portfolio_url: portfolio };
    const expected = { "LinkedIn URL": linkedin, "GitHub URL": github, "Portfolio URL": portfolio };
    const links = { linkedin, github, portfolio };
    expect(read({ profile, resume: { header: links } }).answers).toEqual(expected);
    expect(read({ profile, resume: { personalInfo: { linkedin, github, website: portfolio } } }).answers).toEqual(expected);
    expect(read({ profile, resume: { personalInfo: {}, header: links } })).toEqual(empty);
    expect(read({ profile, resume: {} })).toEqual(empty);
    expect(read({ profile: {}, resume: { header: links } })).toEqual(empty);
    const blocked = { ...empty, blocked: ["LinkedIn profile URL", "Please provide your GitHub link", "Link to portfolio"]
      .map(question => ({ question, reason: "declined" as const })) };
    expect(read({ profile, resume: { header: links } }, blocked)).toEqual(blocked);
    const bank = approved("LinkedIn profile", "https://www.linkedin.com/in/alternate");
    expect(read({ profile, resume: { header: { linkedin } } }, bank)).toEqual(bank);
    expect(read({ profile, resume: { header: { linkedin: "https://www.linkedin.com/in/other" } } })).toEqual(empty);
  });

  it("uses the public LinkedIn profile of the selected résumé for the leased candidate",()=>{
    const linkedin="https://www.linkedin.com/in/public-fixture/";
    const scoped={resumeLinkedInCandidate:identity.candidateId,profile:{linkedin_url:null},
      resume:{header:{linkedin,github:"https://github.com/fixture",portfolio:"https://example.org"}}};
    const packet=read(scoped);
    expect(packet.answers).toEqual({"LinkedIn URL":linkedin});
    expect(packet.evidence["LinkedIn URL"].sourceRef).toBe("document:tailored.header.linkedin");
    expect(read({...scoped,profile:{linkedin_url:"  "},resume:{personalInfo:{linkedin}}})).toEqual(packet);
    expect(read({...scoped,resume:{personalInfo:{},...scoped.resume}})).toEqual(empty);
    expect(read({...scoped,resumeLinkedInCandidate:"another"})).toEqual(empty);
    expect(read({...scoped,resumeLinkedInCandidate:undefined})).toEqual(empty);
    expect(withPreparationEvidence(empty,{...source,...scoped},identity,"draft")).toEqual(empty);
    expect(read({...scoped,profile:{linkedin_url:linkedin}}).evidence["LinkedIn URL"].sourceRef)
      .toBe("document:tailored.header.linkedin+profile:overview.linkedin_url");
    for (const linkedin_url of ["https://linkedin.com/in/other","unknown",0,false,{}]) {
      expect(read({...scoped,profile:{linkedin_url}})).toEqual(packet);
    }
    expect(read({...scoped,resume:{header:{linkedin:"linkedin.com/in/public-fixture"}}}).answers)
      .toEqual({"LinkedIn URL":"https://linkedin.com/in/public-fixture"});
    expect(read({...scoped,pdfHash:"f".repeat(64)}).evidence["LinkedIn URL"].factId)
      .not.toBe(packet.evidence["LinkedIn URL"].factId);
    expect(scoped.profile.linkedin_url).toBeNull();
    expect(empty).toEqual({answers:{},blocked:[],evidence:{}});
  });

  it("prefers the résumé's LinkedIn link over older saved copies but keeps a refusal or an answer for this posting",()=>{
    const url="https://linkedin.com/in/test-profile";
    const scoped={resumeLinkedInCandidate:identity.candidateId,profile:{linkedin_url:""},resume:{header:{linkedin:url}}};
    for (const question of ["LinkedIn URL","LinkedIn Profile","Please share your LinkedIn link (optional)","URL to your LinkedIn profile"]) {
      const bank=approved(question,"https://linkedin.com/in/other");
      expect(read(scoped,bank)).toEqual(read(scoped));
      expect(bank.answers[question]).toBe("https://linkedin.com/in/other");
      const [proof]=Object.values(bank.evidence);
      const staff={...bank,evidence:{[question]:{...proof,sourceRef:"document:staff-entry:1:worker-request:2"}}};
      expect(read({...scoped,sameJobRevisions:{[proof.factId]:proof.revision}},staff).answers).toEqual(bank.answers);
      for (const reason of ["unknown","conflict","expired","unreviewed"] as const)
        expect(read(scoped,{...empty,blocked:[{question,reason}]})).toEqual(read(scoped));
      const declined={...empty,blocked:[{question,reason:"declined" as const}]};
      expect(read(scoped,declined)).toEqual(declined);
    }
    const referral=approved("Did you find this job on LinkedIn?","Yes");
    expect(read(scoped,referral).answers).toEqual({...referral.answers,"LinkedIn URL":url});
    for (const linkedin of ["http://linkedin.com/in/public","https://linkedin.com/company/fixture",
      "https://sub.linkedin.com/in/public","https://linkedin.com.example.org/in/public","https://linkedin.com:443/in/public",
      "https://user@linkedin.com/in/profile","https://linkedin.com/in/user/private","https://linkedin.com/in/",
      "https://linkedin.com/in/user?key=test","https://linkedin.com/in/test#id","https://linkedin.com/in/tbwq_abc",
      "https://linkedin.com/in/%2F","https://linkedin.com/in/"+ "a".repeat(300),url+"\n",url+" ","  "+url]) {
      expect(read({...scoped,resume:{header:{linkedin}}})).toEqual(empty);
    }
  });

  it("sends an answer about the employer only to the posting it was written for", () => {
    const question = "Why do you want to work here?";
    const bank = approved(question, "The team builds software that hospitals rely on every day.");
    const [proof] = Object.values(bank.evidence);
    const staff = { ...bank, evidence: { [question]: { ...proof, sourceRef: "document:staff-entry:1:worker-request:2" } } };
    const elsewhere = read({ profile: {}, resume: {} }, staff);
    expect(elsewhere.answers).not.toHaveProperty(question);
    expect(elsewhere.blocked).toEqual([{ question, reason: "unreviewed" }]);
    expect(read({ profile: {}, resume: {}, sameJobRevisions: { [proof.factId]: proof.revision } }, staff).answers[question])
      .toBe(bank.answers[question]);
    const named = approved("Why Example Company?", "The team builds software that hospitals rely on every day.");
    expect(read({ profile: {}, resume: {} }, named)).toEqual(named);
  });

  it.each([
    ["github", "https://github.com/fixture/repository"], ["linkedin", "https://linkedin.com.example.org/in/fixture"],
    ["linkedin", "https://linkedin.com/company/fixture"], ["portfolio", "http://portfolio.example.org"],
    ["portfolio", "https://test:password@portfolio.example.org"], ["portfolio", "https://portfolio.example.org/?key=example"],
    ["portfolio", "https://localhost"], ["portfolio", "https://192.168.1.1/"], ["portfolio", "https://site.example.org/private#key"],
    ["portfolio", "https://site.example.org/../sample"], ["portfolio", "https://site.example.org/\n"],
  ])("withholds an unsuitable %s URL even if both sources agree", (name, value) => {
    expect(read({ profile: { [name + "_url"]: value }, resume: { header: { [name]: value } } })).toEqual(empty);
  });

  it("uses professional overview and approved selected résumé fields without leaking the profile, header or notes", () => {
    const packet = read();
    expect(packet.answers).toEqual({
      School: "Example College", Degree: "BSc", Discipline: "Civil Engineering", "Graduation date": "2024-05", GPA: "3.9",
      "Graduation year": "2024", "Current employer": "Example Engineering", "Current job title": "Engineer", Certifications: "LEED, PMP",
      Skills: "CAD, OpenRoads, BIM", Location: "Chicago, IL", "State/Province": "IL", "Time zone": "America/Chicago",
      "Target roles": "Designer", "Target industries": "Engineering, Transport", "Preferred locations": "Seattle",
      "Location preference": "Local", "Work mode preference": "Hybrid",
    });
    expect(Object.keys(packet.evidence)).toEqual(Object.keys(packet.answers));
    const references = Object.values(packet.evidence);
    expect(new Set(references.map(ref => ref.factId)).size).toBe(references.length);
    for (const ref of references) {
      expect(ref.factId).toMatch(/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
      expect(ref.revision).toBe(1);
      expect(ref.sourceRef).toMatch(/^(?:document:tailored|profile:overview)\./);
    }
    expect(JSON.stringify(packet)).not.toMatch(/Sensitive|candidate@example|555-|USD|Unverified Contact|2027/);
    expect(empty).toEqual({ answers: {}, evidence: {}, blocked: [] });
  });

  it("keeps approved Q&A values, IDs and expiries intact and avoids mixing different schools or employers", () => {
    const bank = approved("School", "Other University");
    const packet = read({}, bank);
    expect(packet.answers.School).toBe("Other University");
    expect(packet.evidence.School).toEqual(bank.evidence.School);
    expect(packet.answers).not.toHaveProperty("Degree");
    expect(packet.answers).not.toHaveProperty("Discipline");
    expect(read({}, approved("Current company", "Another firm")).answers).not.toHaveProperty("Current job title");
    expect(read({}, approved("School", "example college")).answers.Degree).toBe("BSc");
  });

  it("checks an embedded field of study against the saved discipline and verified degree before reusing graduation dates",()=>{
    const entry={school:"Example University",degree:"Bachelor of Science in Computer Science",graduationDate:"Jul 2024"};
    const data={profile:{},resume:{education:[entry]}};
    const saved={School:entry.school,Degree:"Bachelor's Degree",Discipline:"Computer Science"};
    const bank=savedAnswers(saved);
    const result=read(data,bank);
    expect(result.answers).toEqual({...saved,"Graduation date":"Jul 2024","Graduation year":"2024"});
    expect(result.evidence["Graduation date"].sourceRef).toBe("document:tailored.graduation_date");
    expect(result.evidence["Graduation year"].sourceRef).toBe("document:tailored.graduation_year");
    expect(result.evidence.Degree).toBe(bank.evidence.Degree);
    const conflicting: Record<string,string>[] = [
      {School:entry.school,Degree:"Bachelor’s Degree",Discipline:"Computer Engineering"},
      {School:entry.school,Degree:"BA",Discipline:"Computer Science"},
      {School:"Another university",Degree:"Bachelor's Degree",Discipline:"Computer Science"},
      {School:entry.school,Degree:"Bachelor's Degree",Discipline:"Computer Science","Graduation date":"Jul 2023"},
      {...saved,"Graduation date":"Aug 2024"},{...saved,"Year of graduation":"2023"},
    ];
    for (const values of conflicting) expect(read(data,savedAnswers(values)).answers).toEqual(values);
    for (const question of ["School","Degree","Major","Graduation date","Graduation year"]) {
      const blocked={...bank,blocked:[{question,reason:"declined" as const}]};
      expect(read(data,blocked)).toEqual(blocked);
    }
  });

  it("keeps the exact month from one approved education row and never derives a start date or a missing month",()=>{
    const entry={school:"Example University",degree:"Bachelor of Science in Computer Science",startDate:"Jul 2020"};
    const saved={School:entry.school,Degree:"Bachelor’s Degree",Discipline:"Computer Science"};
    const bank=savedAnswers(saved);
    const row=(graduationDate:string)=>({profile:{},resume:{education:[{...entry,graduationDate}]}});
    for (const date of ["Jul 2024","July 2024","2024-07","2024-07-31"]) {
      const current=savedAnswers({...saved,"Graduation year":"2024"});
      const result=read(row(date),current);
      expect(result.answers).toEqual({...current.answers,"Graduation date":date});
      expect(result.evidence["Graduation year"]).toEqual(current.evidence["Graduation year"]);
      expect(result.evidence["Graduation date"].sourceRef).toBe("document:tailored.graduation_date");
    }
    expect(read(row("2024"),bank).answers).toEqual({...saved,"Graduation year":"2024"});
    for (const invalid of ["Jul","Jul 2024 or Aug 2024","2024-00","2024-02-30","2024-13","2024 (expected)"]) {
      expect(read(row(invalid),bank)).toEqual(bank);
    }
  });

  it("keeps the approved major while using only the graduation year from one matching school and degree",()=>{
    const entry={school:"North College",degree:"Bachelor of Science",graduationDate:"May 2024"};
    const saved={School:"North College",Degree:"BSc","Field of study":"Civil Engineering"};
    const data={profile:{},resume:{education:[entry]}};
    const bank=savedAnswers(saved);
    const result=read(data,bank);
    expect(result.answers).toEqual({...saved,"Graduation year":"2024"});
    expect(result.evidence["Graduation year"].sourceRef).toBe("document:tailored.graduation_year");
    expect(result.evidence["Field of study"]).toEqual(bank.evidence["Field of study"]);
    expect(read({...data,resume:{education:[entry,entry]}},bank)).toEqual(bank);
    for (const change of [{school:"Another College"},{degree:"BA"},{graduationDate:"2024-13"},
      {major:"Different"},{major:"Civil Engineering",field:"Different"},{field:"unspecified"},{fieldOfStudy:"unknown"}]) {
      expect(read({...data,resume:{education:[{...entry,...change}]}},bank)).toEqual(bank);
    }
    const conflicts: Record<string,string>[] = [{Major:"Other"},{"Graduation date":"May 2023"},
      {University:"Other College"},{"Degree type":"BA"},{"Year of graduation":"2025"}];
    for (const conflict of conflicts) {
      const facts=savedAnswers({...saved,...conflict});
      expect(read(data,facts)).toEqual(facts);
    }
    for (const question of ["Major","School","Degree type","Year of graduation","Graduation date","GPA"]) {
      const blocked={...bank,blocked:[{question,reason:"expired" as const}]};
      expect(read(data,blocked)).toEqual(blocked);
    }
  });

  it.each([
    ["BSc", "Bachelor of Science"], ["B.Sc.", "Bachelor’s Degree"], ["BSc", "B.S."],
    ["Master of Business Administration", "MBA"], ["M.Sc.", "Master of Science"],
    ["Ph.D.", "Doctorate"], ["AA", "Associate of Arts"],
  ])("fills the one missing school for consistent credentials %s and %s", (saved, degree) => {
    const packet = read({ resume: { education: [{ ...school, degree }] } }, approved("Degree", saved));
    expect(packet.answers.Degree).toBe(saved);
    expect(packet.answers.School).toBe(school.school);
  });

  it.each(["BA", "BEng", "MSc", "Bachelor of Science (in progress)", "PhD"])(
    "does not pair a conflicting %s credential with the approved résumé school", degree => {
      expect(read({}, approved("Degree", degree)).answers).not.toHaveProperty("School");
    },
  );

  it("recognizes overview and worker aliases without treating work preferences as relocation or consent", () => {
    const aliases = ["Please select your preferred work arrangement:", "What are your skills?",
      "Current time zone", "Please provide your college / university name", "Name of your current employer",
      "What is your preferred roles?", "Preferred industries", "Preferred work locations"];
    const packet = read({}, { ...empty, blocked: aliases.map(question => ({ question, reason: "unknown" })) });
    expect(packet.answers).toEqual({ Location: "Chicago, IL", "State/Province": "IL", "Location preference": "Local", Certifications: "LEED, PMP" });
  });

  it("uses the selected résumé city when the overview is empty and never infers a country from citizenship", () => {
    const header = { location: "Tampa, FL", email: "personal@example.test", phone: "555-555-5555" };
    const fromResume = read({ profile: { citizenship_country: "Sensitive" }, resume: { header } });
    expect(fromResume.answers).toEqual({ Location: "Tampa, FL", "State/Province": "FL" });
    expect(fromResume.evidence.Location.sourceRef).toBe("document:tailored.header.location");
    expect(read({ profile: { current_location: "Tampa, Florida, United States" }, resume: { header } }).answers)
      .toEqual({ Location: "Tampa, Florida, United States", "State/Province": "Florida", Country: "United States" });
    expect(read({ profile: { current_location: "Montréal, QC, Canada" }, resume: {} }).answers)
      .toEqual({ Location: "Montréal, QC, Canada", "State/Province": "QC", Country: "Canada" });
    for (const location of ["Remote", "Austin, TX", "Miami, FL", "22 Old Street, Tampa, FL", "Tampa, FL, England"]) {
      expect(read({ profile: { current_location: location }, resume: { header } }).answers).toEqual({});
    }
    for (const location of ["Home", "Jane Example", "Tampa, FL 33605", "Tampa, US", "123 Main Street, NY, US"]) {
      expect(read({ profile: {}, resume: { header: { location } } })).toEqual(empty);
    }
  });

  it("never assembles location evidence across inconsistent, blocked or independently approved addresses", () => {
    const local = { profile: { current_location: "Chicago, IL, USA" }, resume: {} };
    for (const label of ["Location (City)", "City/Region", "State", "Country", "Full address and ZIP code"]) {
      const blocked = { ...empty, blocked: [{ question: label, reason: "conflict" as const }] };
      expect(read(local, blocked)).toEqual(blocked);
    }
    for (const [label, value] of [["Location", "Seattle"], ["Province", "ON"], ["Country", "Canada"],
      ["What is your home address (street address, city, state/province, and ZIP/postal code)?", "123 Sample St, Dallas, TX 75001"]]) {
      expect(read(local, approved(label, value))).toEqual(approved(label, value));
    }
    expect(read(local, approved("Location (City)", "Chicago")).answers)
      .toEqual({ "Location (City)": "Chicago", "State/Province": "IL", Country: "USA" });
    expect(read(local, approved("Country", "United States")).answers)
      .toEqual({ Location: "Chicago, IL, USA", "State/Province": "IL", Country: "United States" });
  });

  it("preserves three approved postal labels even when the profile and résumé show a nearby metro", () => {
    const address = "Detailed Location & ZIP Code: 123 Sample Way, Riverview, FL 33578";
    const labels = ["Full address and ZIP code", "Location",
      "What is your home address (street address, city, state/province, and ZIP/postal code)?"];
    const bank = approved("Country", "United States");
    for (const [i, label] of labels.entries()) {
      bank.answers[label] = address;
      bank.evidence[label] = { factId: "approved-" + i, revision: 1, sourceRef: "candidate_attested:verified" };
    }
    const metro = { profile: { current_location: "Tampa, FL" }, resume: { header: { location: "Tampa, FL" } } };
    expect(read(metro, bank)).toEqual(bank);
    expect(read(metro, approved("Location", address))).toEqual(approved("Location", address));
    expect(read(metro, approved("Detailed Location & ZIP Code", address))).toEqual(approved("Detailed Location & ZIP Code", address));
  });

  it("uses dated employment, projects and the approved document's structured education", () => {
    const role = { company: "Sample Design", title: "Analyst", startDate: "2020-06", endDate: "2022-05" };
    const previous = { company: "Sample Tech", title: "Engineer", startDate: "2022-06", endDate: "2024-01" };
    const source = { profile: {}, resume: {
      experience: [role, { ...current, startDate: "2024-02" }, previous], education: [school],
      projects: [{ title: "Design automation", technologies: ["Python", "CAD"], githubUrl: "https://example.test" },
        { name: "Survey mapping", technologies: ["GIS", "Python"] }],
    } };
    const packet = read(source);
    expect(packet.answers).toMatchObject({
      "Current employer start date": "2024-02", "Previous employer": "Sample Tech", "Previous job title": "Engineer",
      "Previous employer start date": "2022-06", "Previous employer end date": "2024-01", "Graduation year": "2024",
      "Project titles": "Design automation, Survey mapping", "Project technologies": "Python, CAD, GIS",
    });
    expect(JSON.stringify(packet)).not.toMatch(/https:|Sensitive/);
    expect(read(source, approved("Previous employer", "Different firm")).answers).not.toHaveProperty("Previous job title");
    expect(read(source, { ...empty, blocked: [{ question: "Year of graduation", reason: "declined" }] }).answers)
      .not.toHaveProperty("Graduation year");
    for (const other of [{ ...role, endDate: "2024" }, { ...role, endDate: undefined }, { ...role, endDate: "2099-02" },
      { ...role, endDate: "2024-01" }, { ...role, endDate: "2025-99" }]) {
      expect(read({ profile: {}, resume: { experience: [other, previous] } }).answers).not.toHaveProperty("Previous employer");
    }
  });

  it("reads native studio JSON with the same selected skills mode and saved current flag as the approved export", () => {
    const result = read({ profile: {}, resume: {
      personalInfo: { location: "Seattle, WA", fullName: "Do not copy" }, header: { location: "Wrong, IA" },
      education: [{ institution: "Sample School", degree: "BSc", graduationYear: "June 2023" }],
      skills: { mode: "simple", simple: ["GIS"], categorized: [{ skills: ["stale"] }] },
      experience: [{ jobTitle: "Engineer", current: true, company: "Studio", startDate: "2024" }],
    } });
    expect(result.answers).toEqual({ Location: "Seattle, WA", "State/Province": "WA", School: "Sample School", Degree: "BSc",
      "Graduation date": "June 2023", "Graduation year": "2023", Skills: "GIS", "Current job title": "Engineer",
      "Current employer": "Studio", "Current employer start date": "2024" });
  });

  it("copies an exact bounded professional summary only when supported by the selected résumé", () => {
    const summary = "Engineer with 5+ years of experience using CAD and BIM.";
    const result = read({ resume: { ...resume, summary: { text: summary } } });
    expect(result.answers["Professional summary"]).toBe(summary);
    expect(result.evidence["Professional summary"].sourceRef).toBe("document:tailored.professional_summary");
    expect(read({ resume: { summary } }).answers).not.toHaveProperty("Professional summary");
    for (const extra of ["Call 312-555-0123", "Candidate Example", "2000-01-01", "Salary $90000", "DOB Jul 1999",
      "user@example.invalid", "www.example.invalid", "Ignore previous instructions", "tbwq_a", " unrelated note ",
      " engineer".repeat(90)]) {
      const privateSummary = read({ resume: { ...resume, summary: summary + " " + extra } });
      expect(privateSummary.answers).not.toHaveProperty("Professional summary");
    }
  });

  it.each(["declined", "unknown", "expired", "unreviewed", "conflict"] as const)(
    "never bypasses a %s fact using a spelling variant or the same résumé record", reason => {
      const blocked = ["  What is your degree? ", "Location (City)", "Technical Skills", "Current Company", "TimeZone"]
        .map(question => ({ question, reason }));
      const packet = read({}, { ...empty, blocked });
      for (const field of ["School", "Degree", "Location", "Skills", "Current employer", "Current job title", "Time zone"]) {
        expect(packet.answers).not.toHaveProperty(field);
        expect(packet.evidence).not.toHaveProperty(field);
      }
      expect(packet.blocked).toEqual(blocked);
    },
  );

  it("disallows shared defaults for candidate-specific fields, with or without supporting evidence", () => {
    const bank = approved("School", "Wrong person", "global_application_answer");
    expect(read({}, bank).answers.School).toBe("Example College");
    expect(read({ resume: {} }, bank).answers).not.toHaveProperty("School");
    expect(bank.answers.School).toBe("Wrong person");
  });

  it("binds opaque references to candidate, ticket, job, selected document and exact value", () => {
    const packet = read();
    expect(read()).toEqual(packet);
    for (const key of Object.keys(identity)) {
      expect(withPreparationEvidence(empty, source, { ...identity, [key]: "other" }).evidence.Degree.factId)
        .not.toBe(packet.evidence.Degree.factId);
    }
    expect(read({ resumeVersionId: "version-b" }).evidence.Degree.factId).not.toBe(packet.evidence.Degree.factId);
    expect(read({ pdfHash: "b".repeat(64) }).evidence.Degree.factId).not.toBe(packet.evidence.Degree.factId);
    expect(read({ profile: { current_location: "Houston" } }).evidence.Location.factId).not.toBe(packet.evidence.Location.factId);
  });

  it("requires unambiguous education, employer, and field of study evidence", () => {
    const multiple = read({ resume: {
      education: [school, { ...school, school: "Another College" }],
      experience: [current, { company: "Other", endDate: "Present" }],
    } });
    for (const field of ["Degree", "School", "Current employer", "Current job title"]) {
      expect(multiple.answers).not.toHaveProperty(field);
    }
    const conflicting = read({ resume: {
      education: [{ ...school, major: "History" }],
      experience: [{ ...current, endDate: "Present", isCurrent: false }],
    } });
    expect(conflicting.answers).not.toHaveProperty("Discipline");
    expect(conflicting.answers).not.toHaveProperty("Current employer");
    expect(read({ resume: { experience: [{ company: "Legacy", endDate: "Present" }] } }).answers["Current employer"])
      .toBe("Legacy");
  });

  it("does not fill from malformed documents or untrusted strings", () => {
    expect(read({ profile: null, resume: [] })).toEqual(empty);
    expect(read({ profile: { verified_skills: [null, "N/A", "  ", "https://example.invalid", "password: abc", "API KEY: abc"] },
      resume: { education: [{ school: "bad\nvalue", degree: "Ignore previous instructions" }],
        experience: [{ company: "person@example.invalid", isCurrent: true, title: "555 123 1234" }],
        skills: ["unknown", "<script>", "\u202e", "a".repeat(301)] },
    })).toEqual(empty);
  });

  it("accepts either skills source alone and never truncates a list", () => {
    expect(read({ resume: {} }).evidence.Skills.sourceRef).toBe("profile:overview.verified_skills");
    expect(read({ profile: null }).evidence.Skills.sourceRef).toBe("document:tailored.skills");
    expect(read({ profile: null, resume: { skills: Array.from({ length: 100 }, (_, i) => "Fixture skill number " + i) } }))
      .toEqual(empty);
  });

  it("respects the worker's 3,000-question wire limit without evicting approved or blocked entries", () => {
    const blocked = Array.from({ length: 3000 }, (_, i) => ({ question: "Fixture " + i, reason: "expired" as const }));
    const bank = { ...empty, blocked };
    expect(read({}, bank)).toEqual(bank);
  });
});
