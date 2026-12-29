import puppeteer from "@cloudflare/puppeteer";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import {
  escapeContractHtml as esc,
  type ContractSigningInput,
} from "@/lib/contractSignature";
import { type AgreementRun } from "@/lib/candidateAgreementTerms";
import { layoutAgreement } from "@/lib/contractAgreementLayout";
import {
  CONTRACT_SIGNATORY as SKARION,
  skarionLogo,
  loadContractBranding,
  type ContractBranding,
} from "./contractBranding";
import { sealContractPdf } from "./contractPdfSeal";
export interface ContractPdfInput extends ContractSigningInput {
  id: string;
  agreement: string;
  agreementRuns?: AgreementRun[];
  agreementVersion: string;
  privacyVersion: string;
  agreementHash: string;
  signedAt: string;
}

const longDate = (value: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone }).format(new Date(value));

const contractNumber = (id: string) => `SK-${id.replace(/-/g, "").slice(0, 8).toUpperCase()}`;

const STYLES = `@page{size:letter}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font-family:"Times New Roman","Liberation Serif",serif;font-size:11pt;line-height:1.45;color:#1a1d29;overflow-wrap:anywhere}
.sans,h2,h3,table,.party,.small{font-family:Arial,"Liberation Sans",sans-serif}
.letterhead{display:flex;justify-content:space-between;align-items:center;border-bottom:2pt solid #122461;padding-bottom:10pt}
.brand{display:flex;align-items:center;gap:9pt;font-weight:bold;font-size:19pt;letter-spacing:3pt;color:#122461}
address{font-style:normal;font-size:8.5pt;line-height:1.55;text-align:right;color:#4a5068}
h1{font-size:14.5pt;line-height:1.35;text-align:center;color:#122461;margin:20pt 24pt 4pt}
.number{text-align:center;font-size:8.5pt;letter-spacing:1pt;color:#6b7188;margin:0 0 14pt}
table{width:100%;border-collapse:collapse;font-size:8.5pt;line-height:1.4}
th,td{border:.6pt solid #c9cddb;padding:5pt 8pt;text-align:left;vertical-align:top}
th{background:#f3f4f9;color:#122461;width:17%;white-space:nowrap}
.summary{margin-bottom:14pt}.summary td{width:33%}
h2{font-size:10.5pt;color:#122461;margin:13pt 0 5pt;break-after:avoid}
h3{font-size:9.5pt;color:#1a1d29;margin:9pt 0 4pt;break-after:avoid}
p{margin:0 0 6pt;text-align:justify;orphans:3;widows:3}
.clause{display:flex;gap:6pt;margin:0 0 3pt;padding-left:12pt;break-inside:avoid}
.clause+p,.clause+div:not(.clause){margin-top:7pt}
.clause>span{flex:0 0 14pt}.clause p{flex:1;margin:0;text-align:left}
.note{text-align:center;font-style:italic;color:#6b7188;margin-top:14pt}
.execution{break-before:page}
.execution>h1{margin:0 0 4pt;text-transform:uppercase;letter-spacing:2pt}
.parties{display:flex;gap:18pt;margin:6pt 0 20pt;break-inside:avoid}
.party{flex:1;min-width:0;border:.8pt solid #c9cddb;border-top:3pt solid #122461;padding:10pt 12pt;font-size:9pt}
.role{font-weight:bold;color:#122461;text-transform:uppercase;font-size:8.5pt;letter-spacing:.6pt}
.sigbox{position:relative;height:92pt;border-bottom:.8pt solid #1a1d29;margin-bottom:8pt;display:flex;align-items:flex-end;justify-content:flex-start}
.countersignature{max-width:150pt;max-height:70pt;margin-bottom:2pt}
.company-seal{position:absolute;right:-4pt;bottom:4pt;width:84pt;height:84pt;opacity:.88}
.typed{font-family:"Lucida Handwriting","Apple Chancery",cursive;font-style:italic;font-size:19pt;line-height:1.3;margin:0 0 4pt;text-align:left}
.drawn{width:100%;max-height:74pt}
dl{display:grid;grid-template-columns:auto 1fr;gap:3pt 8pt;margin:0}
dt{font-weight:bold;color:#4a5068}dd{margin:0;min-width:0}
.consent{font-size:8pt;line-height:1.4;color:#4a5068;margin:8pt 0 0;text-align:left}
caption{text-align:left;font-weight:bold;color:#122461;font-size:9.5pt;padding-bottom:5pt}
.record th{width:28%}.record{break-inside:avoid}
.small{font-size:8pt;line-height:1.45;color:#6b7188;margin-top:10pt;text-align:left}`;

export function contractSigningHtml(
  input: ContractPdfInput,
  options: { sealed?: boolean; branding?: ContractBranding | null } = {},
) {
  const { sealed = false, branding = null } = options;
  const signature =
    input.signature.type === "typed"
      ? `<p class="typed">${esc(input.signature.text)}</p>`
      : `<svg class="drawn" viewBox="0 0 500 150" preserveAspectRatio="xMinYMax meet" xmlns="http://www.w3.org/2000/svg">${input.signature.strokes.map((s) => `<polyline points="${s.map((p) => `${p[0] * 500},${p[1] * 150}`).join(" ")}" fill="none" stroke="#122461" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`).join("")}</svg>`;
  const agreement = layoutAgreement(input.agreementRuns ?? [{ text: input.agreement }]);
  const number = esc(contractNumber(input.id));
  const effective = esc(longDate(input.signedAt, "America/New_York"));
  const signerName = esc(input.signerName);
  const sealNotice = sealed
    ? "Skarion has sealed this document with a digital signature, so changes made after signing can be detected."
    : "This document is not sealed with a digital signing certificate.";

  return `<!doctype html><html><head><meta charset="utf-8"><style>${STYLES}</style></head><body>
<header class="letterhead sans"><div class="brand">${skarionLogo(47)}SKARION</div><address>${SKARION.company}<br>${SKARION.address.join("<br>")}</address></header>
<h1>${agreement.title ?? "Skarion Service Agreement"}</h1>
<p class="number sans">AGREEMENT NO. ${number}</p>
<table class="summary"><tr><th>Company</th><td>${SKARION.company}</td><th>Candidate</th><td>${signerName}</td></tr><tr><th>Effective date</th><td>${effective}</td><th>Version</th><td>${esc(input.agreementVersion)}</td></tr></table>
<main>${agreement.body}</main>
<section class="execution"><h1>Signatures</h1><p class="number sans">AGREEMENT NO. ${number}</p>
<div class="parties">
<div class="party"><div class="role">For ${SKARION.company} (Company)</div>
<div class="sigbox">${branding ? `<img class="countersignature" alt="Signature of ${SKARION.name}" src="${branding.signature}"><img class="company-seal" alt="Skarion company seal" src="${branding.seal}">` : ""}</div>
<dl><dt>Name</dt><dd>${SKARION.name}</dd><dt>Title</dt><dd>${SKARION.title}</dd><dt>Date</dt><dd>${branding ? effective : ""}</dd></dl></div>
<div class="party"><div class="role">Candidate (Client)</div>
<div class="sigbox">${signature}</div>
<dl><dt>Full legal name</dt><dd>${signerName}</dd><dt>Email</dt><dd>${esc(input.signerEmail)}</dd><dt>Date</dt><dd>${esc(longDate(input.signingDate, "UTC"))}</dd></dl>
<p class="consent">I have read and accepted this agreement and consent to signing it electronically.</p></div>
</div>
<table class="record"><caption>Electronic signature record</caption>
<tr><th>Record ID</th><td>${esc(input.id)}</td></tr>
<tr><th>Recorded signing time (UTC)</th><td>${esc(input.signedAt)}</td></tr>
<tr><th>Agreement / privacy versions</th><td>${esc(input.agreementVersion)} / ${esc(input.privacyVersion)}</td></tr>
<tr><th>Agreement SHA-256</th><td>${esc(input.agreementHash)}</td></tr>
<tr><th>Copy recipients</th><td>${esc(input.signerEmail)} and info@skarion.com</td></tr></table>
<p class="small">Electronic signature recorded through the authenticated TalentOS candidate portal. ${sealNotice}</p>
</section></body></html>`;
}

/** Page size, margins, logo watermark, running header and page numbers. */
export function contractPdfOptions(id: string) {
  const bar = "width:100%;margin:0 20mm;font-family:Arial,sans-serif;font-size:7.5pt;color:#8a90a6;display:flex";
  // Chrome draws the header on every page, so the watermark travels with it.
  const watermark = `<div class="watermark" style="position:fixed;top:36%;left:0;right:0;text-align:center;opacity:.06">${skarionLogo(440)}</div>`;
  return {
    format: "letter" as const,
    printBackground: true,
    preferCSSPageSize: true,
    displayHeaderFooter: true,
    headerTemplate: `${watermark}<div style="${bar};justify-content:flex-end">${SKARION.company} · Confidential</div>`,
    footerTemplate: `<div style="${bar};justify-content:space-between;border-top:0.5pt solid #c9cddb;padding-top:5px"><span>Agreement No. ${esc(contractNumber(id))}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`,
    margin: { top: "18mm", bottom: "18mm", left: "20mm", right: "20mm" },
  };
}

export async function renderSignedContractPdf(
  input: ContractPdfInput,
): Promise<Buffer> {
  const { env } = getCloudflareContext();
  const bindings = env as unknown as {
    RESUME_BROWSER: Parameters<typeof puppeteer.launch>[0];
    RESUME_PDF_STAGING?: Parameters<typeof loadContractBranding>[0];
  };
  // A PEM private key and certificate. Unset means contracts are not sealed.
  const sealPem = process.env.CONTRACT_SEAL_PEM;
  const branding = await loadContractBranding(bindings.RESUME_PDF_STAGING);
  const browser = await puppeteer.launch(bindings.RESUME_BROWSER);
  try {
    const page = await browser.newPage();
    await page.setRequestInterception(true);
    page.on("request", (request) => request.abort());
    await page.setContent(
      contractSigningHtml(input, { sealed: Boolean(sealPem), branding }),
      { waitUntil: "load", timeout: 20000 },
    );
    const printed = Buffer.from(await page.pdf(contractPdfOptions(input.id)));
    const pdf = sealPem
      ? await sealContractPdf(printed, sealPem, new Date(input.signedAt))
      : printed;
    if (pdf.subarray(0, 5).toString() !== "%PDF-" || pdf.length > 2900000)
      throw new Error("Contract PDF generation failed.");
    return pdf;
  } finally {
    await browser.close();
  }
}
