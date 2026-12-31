export function staffPhotoType(bytes: Uint8Array) {
  const starts = (...expected: number[]) => expected.every((value, index) => bytes[index] === value);
  if (starts(0xff, 0xd8, 0xff)) return { mime: "image/jpeg", extension: "jpg" };
  if (starts(0x89, 0x50, 0x4e, 0x47)) return { mime: "image/png", extension: "png" };
  if (starts(0x52, 0x49, 0x46, 0x46) && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") {
    return { mime: "image/webp", extension: "webp" };
  }
  return null;
}
