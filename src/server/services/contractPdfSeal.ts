// Seals a signed contract with Skarion's certificate so that any later change to
// the file is detectable in a PDF reader. Uses only Web Crypto, so it runs in the
// Worker without a signing library. It expects the plain PDF that Chrome prints
// (classic xref table); anything else is rejected rather than sealed badly.

const SIGNATURE_BYTES = 8192;
const RANGE_WIDTH = 10;

const tlv = (tag: number, ...parts: Uint8Array[]) => {
  const body = Buffer.concat(parts);
  const length: number[] = [];
  for (let n = body.length; n > 0; n = Math.floor(n / 256)) length.unshift(n % 256);
  const header =
    body.length < 128 ? [tag, body.length] : [tag, 0x80 | length.length, ...length];
  return Buffer.concat([Buffer.from(header), body]);
};
const sequence = (...parts: Uint8Array[]) => tlv(0x30, ...parts);
const set = (...parts: Uint8Array[]) => tlv(0x31, ...parts);
const hex = (value: string) => Buffer.from(value, "hex");

const OID = {
  data: hex("06092a864886f70d010701"),
  signedData: hex("06092a864886f70d010702"),
  contentType: hex("06092a864886f70d010903"),
  messageDigest: hex("06092a864886f70d010904"),
  signingTime: hex("06092a864886f70d010905"),
  sha256: hex("0609608648016503040201"),
  rsa: hex("06092a864886f70d010101"),
};
const algorithm = (oid: Buffer) => sequence(oid, hex("0500"));

function readTlv(der: Buffer, offset: number) {
  let cursor = offset + 2;
  let length = der[offset + 1];
  if (length & 0x80) {
    const count = length & 0x7f;
    length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + der[cursor++];
  }
  return { tag: der[offset], start: offset, body: cursor, end: cursor + length };
}

/** The issuer name and serial number identify the signing certificate in CMS. */
function issuerAndSerial(certificate: Buffer) {
  const tbs = readTlv(certificate, readTlv(certificate, 0).body);
  let field = readTlv(certificate, tbs.body);
  if (field.tag === 0xa0) field = readTlv(certificate, field.end);
  const serial = certificate.subarray(field.start, field.end);
  const signatureAlgorithm = readTlv(certificate, field.end);
  const issuer = readTlv(certificate, signatureAlgorithm.end);
  return sequence(certificate.subarray(issuer.start, issuer.end), serial);
}

function readPem(pem: string) {
  const blocks = Array.from(
    pem.matchAll(/-----BEGIN ([A-Z ]+)-----([\s\S]*?)-----END \1-----/g),
    ([, label, body]) => ({ label, der: Buffer.from(body.replace(/\s|\\n/g, ""), "base64") }),
  );
  const key = blocks.find((b) => b.label === "PRIVATE KEY")?.der;
  const certificates = blocks.filter((b) => b.label === "CERTIFICATE").map((b) => b.der);
  if (!key || !certificates.length)
    throw new Error("Contract seal needs a private key and a certificate.");
  return { key, certificates };
}

const utcTime = (date: Date) =>
  tlv(0x17, Buffer.from(date.toISOString().replace(/[-:T]|\.\d{3}/g, "").slice(2)));

/** Builds the detached CMS signature. The first certificate is the signer's. */
async function cmsSignature(content: Buffer, pem: string, signedAt: Date) {
  const { key, certificates } = readPem(pem);
  const digest = Buffer.from(await crypto.subtle.digest("SHA-256", new Uint8Array(content)));
  const attributes = [
    sequence(OID.contentType, set(OID.data)),
    sequence(OID.signingTime, set(utcTime(signedAt))),
    sequence(OID.messageDigest, set(tlv(0x04, digest))),
  ].sort(Buffer.compare);
  const signingKey = await crypto.subtle.importKey(
    "pkcs8",
    new Uint8Array(key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = Buffer.from(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", signingKey, set(...attributes)),
  );
  const version = hex("020101");
  const signer = sequence(
    version,
    issuerAndSerial(certificates[0]),
    algorithm(OID.sha256),
    tlv(0xa0, ...attributes),
    algorithm(OID.rsa),
    tlv(0x04, signature),
  );
  return sequence(
    OID.signedData,
    tlv(
      0xa0,
      sequence(
        version,
        set(algorithm(OID.sha256)),
        sequence(OID.data),
        tlv(0xa0, ...certificates),
        set(signer),
      ),
    ),
  );
}

/** Adds an invisible signature field as a PDF incremental update. */
function addSignatureField(pdf: Buffer, signedAt: Date) {
  const text = pdf.toString("latin1");
  const fail = () => {
    throw new Error("Contract PDF cannot be sealed.");
  };
  const previousXref = Number(/startxref\s+(\d+)\s+%%EOF\s*$/.exec(text)?.[1] ?? fail());
  const trailerAt = text.lastIndexOf("trailer");
  if (trailerAt < 0 || !text.startsWith("xref", previousXref)) fail();
  const trailer = text.slice(trailerAt);
  const size = Number(/\/Size\s+(\d+)/.exec(trailer)?.[1] ?? fail());
  const root = Number(/\/Root\s+(\d+)\s+0\s+R/.exec(trailer)?.[1] ?? fail());
  const object = (id: number) => {
    const match = new RegExp(`(?:^|\\n)${id} 0 obj\\s*<<([\\s\\S]*?)>>\\s*endobj`).exec(text);
    return match?.[1] ?? fail();
  };
  const reference = (body: string, name: RegExp) => Number(name.exec(body)?.[1] ?? fail());

  const catalog = object(root);
  if (/\/AcroForm/.test(catalog)) fail();
  let pageId = reference(catalog, /\/Pages\s+(\d+)\s+0\s+R/);
  let page = object(pageId);
  for (let depth = 0; /\/Kids/.test(page) && depth < 16; depth++) {
    pageId = reference(page, /\/Kids\s*\[\s*(\d+)\s+0\s+R/);
    page = object(pageId);
  }

  const signatureId = size;
  const fieldId = size + 1;
  let annotated: string;
  if (!/\/Annots/.test(page)) annotated = `${page}\n/Annots [${fieldId} 0 R]`;
  else if (/\/Annots\s*\[/.test(page))
    annotated = page.replace(/\/Annots\s*\[/, `$&${fieldId} 0 R `);
  else return fail();

  const blankRange = `[0 ${" ".repeat(RANGE_WIDTH)} ${" ".repeat(RANGE_WIDTH)} ${" ".repeat(RANGE_WIDTH)}]`;
  const pdfDate = `D:${signedAt.toISOString().replace(/[-:T]|\.\d{3}/g, "")}`;
  const objects: Array<[number, string]> = [
    [root, `<<${catalog}\n/AcroForm <</Fields [${fieldId} 0 R] /SigFlags 3>>>>`],
    [pageId, `<<${annotated}>>`],
    [
      signatureId,
      `<</Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /Name (Skarion) /Reason (Sealed by Skarion after candidate signature) /M (${pdfDate}) /ByteRange ${blankRange} /Contents <${"0".repeat(SIGNATURE_BYTES * 2)}>>>`,
    ],
    [
      fieldId,
      `<</Type /Annot /Subtype /Widget /FT /Sig /T (SkarionSeal) /V ${signatureId} 0 R /F 132 /Rect [0 0 0 0] /P ${pageId} 0 R>>`,
    ],
  ];

  let update = "\n";
  const offsets: Array<[number, number]> = [];
  for (const [id, body] of objects) {
    offsets.push([id, pdf.length + update.length]);
    update += `${id} 0 obj\n${body}\nendobj\n`;
  }
  const xrefAt = pdf.length + update.length;
  update += "xref\n";
  for (const [id, offset] of offsets.sort((a, b) => a[0] - b[0]))
    update += `${id} 1\n${String(offset).padStart(10, "0")} 00000 n \n`;
  const info = /\/Info\s+\d+\s+0\s+R/.exec(trailer)?.[0] ?? "";
  const documentId = /\/ID\s*\[[^\]]*\]/.exec(trailer)?.[0] ?? "";
  update += `trailer\n<</Size ${size + 2} /Root ${root} 0 R ${info} ${documentId} /Prev ${previousXref}>>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.concat([pdf, Buffer.from(update, "latin1")]);
}

export async function sealContractPdf(
  pdf: Buffer,
  pem: string,
  signedAt: Date,
): Promise<Buffer> {
  const prepared = addSignatureField(pdf, signedAt);
  const contentsAt = prepared.lastIndexOf("/Contents <") + "/Contents ".length;
  const contentsEnd = contentsAt + SIGNATURE_BYTES * 2 + 2;
  const rangeAt = prepared.lastIndexOf("/ByteRange [0 ") + "/ByteRange [0 ".length;
  prepared.write(
    [contentsAt, contentsEnd, prepared.length - contentsEnd]
      .map((n) => String(n).padEnd(RANGE_WIDTH))
      .join(" "),
    rangeAt,
    "latin1",
  );
  const signature = await cmsSignature(
    Buffer.concat([prepared.subarray(0, contentsAt), prepared.subarray(contentsEnd)]),
    pem,
    signedAt,
  );
  if (signature.length > SIGNATURE_BYTES)
    throw new Error("Contract seal certificate chain is too large.");
  prepared.write(signature.toString("hex"), contentsAt + 1, "latin1");
  return prepared;
}
