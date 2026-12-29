// Skarion's letterhead and countersignature for signed contracts. This
// repository is public, so the signature and company seal are never committed:
// they are PNG files in the private R2 bucket, uploaded by
// scripts/setup-contract-signing.sh.

export const CONTRACT_SIGNATORY = {
  company: "SKARION LLC",
  name: "Abdullah Al Saki",
  title: "CEO & Founder",
  address: ["11166 Fairfax Blvd, Ste 500 #1466", "Fairfax, VA 22030", "info@skarion.com"],
};

export const CONTRACT_BRANDING_KEYS = [
  "contract-assets/signature.png",
  "contract-assets/seal.png",
] as const;

export const skarionLogo = (width: number) =>
  `<svg viewBox="0 0 622 455" width="${width}" height="${Math.round((width * 455) / 622)}" xmlns="http://www.w3.org/2000/svg"><g fill="#122461"><rect x="32.19" y="31.27" width="134.09" height="105.86" transform="rotate(-45 99.24 84.2)"/><rect x="104.28" y="81.02" width="110" height="341.41" transform="rotate(-45 159.28 251.72)"/><rect x="261" y="281" width="134.09" height="105.86" transform="rotate(-45 328.05 333.93)"/></g><g fill="#ff686b"><rect x="469" y="316.57" width="134.09" height="105.86" transform="rotate(-45 536.05 369.5)"/><rect x="406" y="25" width="110" height="341.41" transform="rotate(-45 461 195.71)"/><rect x="222.28" y="84.02" width="134.09" height="105.86" transform="rotate(-45 289.33 136.95)"/></g></svg>`;

export type ContractBranding = { signature: string; seal: string };
type AssetBucket = { get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null> };

/**
 * Returns null when nothing has been uploaded, which leaves Skarion's signature
 * line blank. A half-uploaded set is an error rather than a half-signed contract.
 */
export async function loadContractBranding(bucket?: AssetBucket): Promise<ContractBranding | null> {
  if (!bucket) return null;
  const objects = await Promise.all(CONTRACT_BRANDING_KEYS.map((key) => bucket.get(key)));
  if (objects.every((object) => !object)) return null;
  const [signature, seal] = await Promise.all(
    objects.map(async (object) => {
      if (!object) throw new Error("Contract signature files are incomplete.");
      return `data:image/png;base64,${Buffer.from(await object.arrayBuffer()).toString("base64")}`;
    }),
  );
  return { signature, seal };
}
