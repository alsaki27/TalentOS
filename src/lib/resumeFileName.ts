/** The name an employer sees on a downloaded résumé: "Fahim Mostazir - UL Solutions.pdf". */

function clean(value: string | null | undefined): string {
  return (value ?? "")
    .replace(/[\u0000-\u001f\u007f\\/:*?"<>|]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[ .]+|[ .]+$/g, "")
    .slice(0, 80)
    .trim();
}

/** Names typed in all capitals or all small letters are capitalised. Mixed case is left as typed. */
function tidyName(name: string): string {
  if (name !== name.toUpperCase() && name !== name.toLowerCase()) return name;
  return name.toLowerCase().replace(/(^|[\s('-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
}

export function resumeFileName(candidate: string | null | undefined, company: string | null | undefined, extension = "pdf"): string | null {
  const name = tidyName(clean(candidate));
  if (!name) return null;
  return `${[name, clean(company)].filter(Boolean).join(" - ")}.${extension}`;
}

/** A download header that keeps accented letters and stays valid for any client. */
export function attachmentHeader(fileName: string): string {
  const plain = fileName.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]|["\\]/g, "_");
  const exact = encodeURIComponent(fileName).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  return plain === fileName ? `attachment; filename="${plain}"` : `attachment; filename="${plain}"; filename*=UTF-8''${exact}`;
}
