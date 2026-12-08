const MAX_PNG_BYTES = 256 * 1024;
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function linkedInConfirmationImage(value: unknown): Buffer | null {
  if (typeof value !== "string" || value.length > Math.ceil(MAX_PNG_BYTES / 3) * 4 ||
      value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;

  const bytes = Buffer.from(value, "base64");
  if (bytes.length < 45 || bytes.length > MAX_PNG_BYTES || !bytes.subarray(0, 8).equals(pngHeader) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR" ||
      bytes.toString("ascii", bytes.length - 8, bytes.length - 4) !== "IEND") return null;

  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  return width > 0 && width <= 1800 && height > 0 && height <= 1000 ? bytes : null;
}
