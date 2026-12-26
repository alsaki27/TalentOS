import { customSectionDateLabel, projectDescriptionBullets, projectHeading } from "@/lib/falood/resumeSectionOptions";
// src/lib/falood/docxExport.ts
// DOCX export — the brief explicitly says PDF+JSON are enough for MVP "if DOCX is too
// much, but architecture should leave room for DOCX." Implemented directly since the
// same ResumeDocument structure renders cleanly to either format; mirrors the section
// order/styling of skarionPdfDocument.tsx so the two exports stay visually consistent.
//
// Builds the Document only - rendering to bytes (Packer.toBuffer for Node,
// Packer.toBlob for the browser) is the caller's job, since that choice depends on
// where this runs. See clientExport.ts for the browser-side caller.

import { Document, Paragraph, TextRun, HeadingLevel, AlignmentType, BorderStyle, Tab, TabStopType } from "docx";
import { ResumeDocument } from "@/lib/falood/types";
import { visibleCertificationEntries, visibleDocumentExtras } from "@/lib/falood/resumeDocumentAdapters";
import { currentExperienceIndices, employmentEndDate } from "@/lib/falood/currentEmployment";

function contactLine(content: ResumeDocument): string {
  return [
    content.header.location,
    content.header.phone,
    content.header.email,
    content.header.linkedin,
    content.header.github,
    content.header.portfolio,
  ].filter(Boolean).join("  |  ");
}

function sectionHeading(text: string) {
  return new Paragraph({
    text: text.toUpperCase(),
    heading: HeadingLevel.HEADING_2,
    border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "000000" } },
    spacing: { before: 200, after: 80 },
  });
}

function bulletParagraph(text: string) {
  return new Paragraph({ text, bullet: { level: 0 } });
}

export function buildResumeDocxDocument(content: ResumeDocument): Document {
  const rightTab = Math.round((8.5 - (content.formatting.marginLeft ?? 0.5) - (content.formatting.marginRight ?? 0.5)) * 1440);
  function datedParagraph(text: string, date: string, { bold = false, bullet = false, before = 0 } = {}) {
    return new Paragraph({
      children: [
        new TextRun({ text, bold }),
        ...(date ? [new TextRun({ children: [new Tab(), date] })] : []),
      ],
      ...(date ? { tabStops: [{ type: TabStopType.RIGHT, position: rightTab }] } : {}),
      ...(bullet ? { bullet: { level: 0 } } : {}),
      ...(before ? { spacing: { before } } : {}),
    });
  }
  const children: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: content.header.fullName, bold: true, size: 32 })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: contactLine(content), size: 20 })],
      spacing: { after: 160 },
    }),
  ];

  if (content.summary?.text) {
    children.push(new Paragraph({ text: content.summary.text, spacing: { after: 160 } }));
  }

  if (content.skills.length > 0) {
    children.push(sectionHeading("Technical Skills"));
    for (const s of content.skills) {
      children.push(new Paragraph({
        children: [
          new TextRun({ text: `${s.title}: `, bold: true }),
          new TextRun({ text: s.skills.join(", ") }),
        ],
      }));
    }
  }

  if (content.experience.length > 0) {
    children.push(sectionHeading("Professional Experience"));
    const currentIndices = currentExperienceIndices(content.experience);
    for (const [index, exp] of content.experience.entries()) {
      const dates = [exp.startDate, employmentEndDate(exp.endDate, currentIndices.has(index))].filter(Boolean).join(" – ");
      children.push(new Paragraph({
        children: [
          new TextRun({ text: `${exp.title} — ${exp.company}${exp.location ? `, ${exp.location}` : ""}`, bold: true }),
          new TextRun({ text: `\t${dates}`, italics: true }),
        ],
        spacing: { before: 120 },
      }));
      if (exp.description?.trim()) {
        children.push(new Paragraph({
          children: exp.description.split(/\r?\n/).map((text, line) => new TextRun({
            text, break: line ? 1 : undefined, bold: exp.descriptionStyle === "bold", italics: exp.descriptionStyle === "italic",
          })),
        }));
      }
      for (const b of exp.bullets) children.push(bulletParagraph(b.text));
    }
  }

  if (content.projects && content.projects.length > 0) {
    children.push(sectionHeading("Projects"));
    for (const p of content.projects) {
      const heading = projectHeading(p);
      const date = customSectionDateLabel(p);
      if (heading || date) children.push(datedParagraph(heading, date, { bold: true, before: 120 }));
      if (p.descriptionType === "bullets") {
        for (const line of projectDescriptionBullets(p.description || "")) children.push(new Paragraph({ text: line, bullet: { level: 0 } }));
      } else if (p.description) children.push(new Paragraph({ text: p.description }));
      for (const b of p.bullets) if (p.descriptionType !== "bullets" || b.text !== p.description) children.push(bulletParagraph(b.text));
    }
  }

  if (content.education.length > 0) {
    children.push(sectionHeading("Education"));
    for (const edu of content.education) {
      children.push(new Paragraph({
        text: `${edu.degree} — ${edu.school}${edu.location ? `, ${edu.location}` : ""}${edu.graduationDate ? `  (${edu.graduationDate})` : ""}`,
      }));
    }
  }

  const extras = visibleDocumentExtras(content);
  const entries = visibleCertificationEntries(content);
  if (extras.certifications.length > 0 || entries.length > 0) {
    children.push(sectionHeading("Certifications"));
    for (const c of extras.certifications) {
      children.push(new Paragraph({ text: `${c.name}${c.issuer ? ` — ${c.issuer}` : ""}${c.date ? ` (${c.date})` : ""}` }));
    }
    for (const entry of entries) {
      children.push(datedParagraph(entry.title, customSectionDateLabel(entry), { bold: true }));
      if (entry.descriptionType === "bullets") {
        for (const line of projectDescriptionBullets(entry.description)) children.push(bulletParagraph(line));
      } else if (entry.description.trim()) children.push(new Paragraph(entry.description));
    }
  }

  for (const section of extras.customSections) {
    children.push(sectionHeading(section.title));
    for (const [index, line] of section.lines.entries()) {
      if (index === 0 && section.dateLabel) {
        children.push(datedParagraph(line, section.dateLabel, { bullet: section.type !== "paragraph" }));
      } else children.push(section.type === "paragraph" ? new Paragraph(line) : bulletParagraph(line));
    }
  }

  return new Document({
    sections: [{
      properties: {
        page: {
          margin: {
            top: (content.formatting.marginTop ?? 0.5) * 1440,
            right: (content.formatting.marginRight ?? 0.5) * 1440,
            bottom: (content.formatting.marginBottom ?? 0.5) * 1440,
            left: (content.formatting.marginLeft ?? 0.5) * 1440,
          },
        },
      },
      children,
    }],
  });
}
