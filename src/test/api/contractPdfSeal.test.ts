import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { sealContractPdf } from "@/server/services/contractPdfSeal";

// OpenSSL creates the throwaway certificate and checks the signature, so the
// seal is verified by something other than the code that wrote it.
let dir = "";
let pem = "";
const file = (name: string) => join(dir, name);

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "contract-seal-"));
  execFileSync(
    "openssl",
    ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "1", "-subj", "/CN=Test Seal", "-keyout", file("key.pem"), "-out", file("cert.pem")],
    { stdio: "ignore" },
  );
  pem = readFileSync(file("key.pem"), "utf8") + readFileSync(file("cert.pem"), "utf8");
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The smallest PDF with the classic xref table Chrome writes. */
function plainPdf() {
  const objects = [
    "<</Type /Catalog /Pages 2 0 R>>",
    "<</Type /Pages /Count 1 /Kids [3 0 R]>>",
    "<</Type /Page /Parent 2 0 R /MediaBox [0 0 595 842]>>",
  ];
  let body = "%PDF-1.4\n";
  const offsets = objects.map((object, i) => {
    const offset = body.length;
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10, "0");
  });
  const xref = body.length;
  body += `xref\n0 4\n0000000000 65535 f \n${offsets.map((o) => `${o} 00000 n \n`).join("")}`;
  return Buffer.from(`${body}trailer\n<</Size 4 /Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`, "latin1");
}

function verifies(pdf: Buffer) {
  const [, , b, c, rest] = /\/ByteRange \[(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/
    .exec(pdf.toString("latin1"))!
    .map(Number);
  expect(c + rest).toBe(pdf.length);
  const der = Buffer.from(pdf.subarray(b + 1, c - 1).toString(), "hex");
  writeFileSync(file("signature.der"), der.subarray(0, 4 + der.readUInt16BE(2)));
  writeFileSync(file("content.bin"), Buffer.concat([pdf.subarray(0, b), pdf.subarray(c)]));
  try {
    execFileSync(
      "openssl",
      ["cms", "-verify", "-binary", "-inform", "DER", "-in", file("signature.der"), "-content", file("content.bin"), "-CAfile", file("cert.pem"), "-purpose", "any", "-out", file("out.bin")],
      { stdio: "ignore" },
    );
    return true;
  } catch {
    return false;
  }
}

it("seals the whole file and fails verification after any change", async () => {
  const plain = plainPdf();
  const sealed = await sealContractPdf(plain, pem, new Date("2026-12-29T10:00:00.000Z"));
  expect(sealed.subarray(0, plain.length).equals(plain)).toBe(true);
  expect(verifies(sealed)).toBe(true);

  const changed = Buffer.from(sealed);
  changed.write("843", changed.indexOf("842"));
  expect(verifies(changed)).toBe(false);
});

it("refuses to seal with an incomplete certificate or an unexpected file", async () => {
  await expect(sealContractPdf(plainPdf(), "not a certificate", new Date())).rejects.toThrow(
    "private key and a certificate",
  );
  await expect(sealContractPdf(Buffer.from("%PDF-1.7\n"), pem, new Date())).rejects.toThrow(
    "cannot be sealed",
  );
});
