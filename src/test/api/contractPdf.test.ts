import { expect, it, vi } from "vitest";
vi.mock("@cloudflare/puppeteer", () => ({ default: {} }));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: vi.fn() }));
import { contractPdfOptions, contractSigningHtml } from "@/server/services/contractSigningPdf";
import { loadContractBranding } from "@/server/services/contractBranding";
it("prints complete agreement and signature with escaped text and no SSN values", () => {
  const html = contractSigningHtml({
    id: "receipt",
    agreement: "Full agreement\n<script>bad()</script>",
    agreementVersion: "v1",
    privacyVersion: "p1",
    agreementHash: "hash",
    signedAt: "2026-11-26T12:00:00.000Z",
    signerName: "<img onerror=x>",
    signerEmail: "client@example.com",
    signingDate: "2026-11-26",
    signature: { type: "typed", text: "Test Client" },
  });
  expect(html).toContain("Full agreement");
  expect(html).toContain("&lt;script&gt;");
  expect(html).not.toContain("<script>");
  expect(html).not.toContain("<img onerror");
  expect(html).toContain("Test Client");
  expect(html).toContain("info@skarion.com");
  expect(html).toContain("2026-11-26T12:00:00.000Z");
});
it("renders normalized drawing strokes as visible vector geometry", () => {
  const html = contractSigningHtml({
    id: "receipt",
    agreement: "Agreement",
    agreementVersion: "v1",
    privacyVersion: "p1",
    agreementHash: "hash",
    signedAt: "2026-11-26T12:00:00.000Z",
    signerName: "Client",
    signerEmail: "client@example.com",
    signingDate: "2026-11-26",
    signature: {
      type: "drawn",
      strokes: [
        [
          [0, 0],
          [1, 1],
        ],
      ],
    },
  });
  expect(html).toContain('<polyline points="0,0 500,150"');
});
it("states whether the document is sealed and no longer mentions SSN data", () => {
  const input = {
    id: "receipt",
    agreement: "Agreement",
    agreementVersion: "v1",
    privacyVersion: "p1",
    agreementHash: "hash",
    signedAt: "2026-11-26T12:00:00.000Z",
    signerName: "Client",
    signerEmail: "client@example.com",
    signingDate: "2026-11-26",
    signature: { type: "typed" as const, text: "Client" },
  };
  expect(contractSigningHtml(input)).toContain("is not sealed with a digital signing certificate");
  const sealed = contractSigningHtml(input, { sealed: true });
  expect(sealed).toContain("sealed this document with a digital signature");
  expect(sealed).not.toContain("is not sealed");
  expect(sealed).not.toContain("SSN");
});
it("leaves Skarion's line blank until the private signature files are uploaded", () => {
  const input = {
    id: "receipt",
    agreement: "Agreement",
    agreementVersion: "v1",
    privacyVersion: "p1",
    agreementHash: "hash",
    signedAt: "2026-12-30T02:00:00.000Z",
    signerName: "Client",
    signerEmail: "client@example.com",
    signingDate: "2026-12-29",
    signature: { type: "typed" as const, text: "Client" },
  };
  expect(contractSigningHtml(input)).not.toContain("<img");
  // The logo watermark rides on the header, which prints on every page.
  expect(contractPdfOptions(input.id).headerTemplate).toContain('class="watermark"');
  const signed = contractSigningHtml(input, {
    branding: { signature: "data:image/png;base64,c2ln", seal: "data:image/png;base64,c2VhbA==" },
  });
  expect(signed).toContain("data:image/png;base64,c2ln");
  expect(signed).toContain("data:image/png;base64,c2VhbA==");
  expect(signed).toContain("Abdullah Al Saki");
  // Dated in Virginia time, where it is still the 29th.
  expect(signed).toContain("<dt>Date</dt><dd>December 29, 2026</dd></dl></div>");
});
it("treats a half-uploaded signature as an error", async () => {
  const image = { arrayBuffer: async () => new TextEncoder().encode("png").buffer as ArrayBuffer };
  expect(await loadContractBranding(undefined)).toBeNull();
  expect(await loadContractBranding({ get: async () => null })).toBeNull();
  expect((await loadContractBranding({ get: async () => image }))?.seal).toBe("data:image/png;base64,cG5n");
  await expect(
    loadContractBranding({ get: async (key) => (key.endsWith("seal.png") ? null : image) }),
  ).rejects.toThrow("incomplete");
});
