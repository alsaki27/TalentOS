import { describe, expect, it, vi } from "vitest";
import { p29ContentHash } from "@/server/services/p29ResumeReceipt";

// Independent CPython 3.12.16 vectors:
// hashlib.sha256(json.dumps(value, sort_keys=True, ensure_ascii=True).encode("utf-8")).hexdigest()
const vectors: [string, unknown, string][] = [
  ["empty object", {}, "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a"],
  ["null", null, "74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b"],
  ["nested keys and default separator spacing", {
    z: null, name: "Synthetic Candidate", experience: [{ end: null, current: true, role: "Engineer" }, false, 1, 12.5],
    "10": "ten", "2": "two",
  }, "dd435e9df734ed951284db4506ce76a680c66e6ab843f97b54eaeea65ae8d35f"],
  ["code point ordering, control characters and ASCII escaping", {
    "😀": "A", "\ue000": "B", "a😀": "C", "a\ue000": "D", a: "E",
    q: "Zoë বাংলা 💼", esc: "\"\\/\r\n\b\f\t\u0000\u001f\u007f\u2028",
  }, "46f99309cd1386e731207cb55ca8850d22de62db02e847f7490b0eef04b12633"],
  ["finite numbers and padded exponents",
    [0, -7, 1.2345678901234567, 0.0001, 0.00001, 0.00000123, -1.234567e-8, Number.MIN_VALUE, Number.MAX_SAFE_INTEGER],
    "d25051cf464b84b3b93054b1804c7c58305507751790b87be6dd205aaad57dc6"],
  ["no normalization", ["e\u0301", "\u00e9", "quote: \"", "line 1\nline 2", "before/after", "\u{10000}"],
    "dc6192542dbbaf36594557266834d02e1cf7bc3f9ad80f4667a01aff389248b4"],
  ["data keys", JSON.parse('{"__proto__":42,"constructor":"x","z":[true,false]}'),
    "57164823ce72d516f01d66e43928495b0dda759eeab9dbe8f2c4d0d1f8661fb4"],
];

describe("P29 receipt document checksum", () => {
  it.each(vectors)("matches Python for %s", async (_, value, digest) => {
    expect(await p29ContentHash(value)).toBe(digest);
  });

  it("ignores key insertion order but detects a changed field, list order or extra space", async () => {
    const expected = "83652d6c0cef58bb4c83a9d04d58118b3633011339ca81689433a823429bf729";
    const value = Object.freeze({ skills: Object.freeze(["SQL", "Python"]), name: "Synthetic" });
    expect(await p29ContentHash(value)).toBe(expected);
    expect(await p29ContentHash({ name: value.name, skills: value.skills })).toBe(expected);
    for (const change of [{ name: "Synthetic " }, { skills: ["Python", "SQL"] }, { extra: null }]) {
      const hash = await p29ContentHash({ ...value, ...change });
      expect(hash).toMatch(/^[a-f0-9]{64}$/);
      expect(hash).not.toBe(expected);
    }
  });

  it("rejects unsupported values without coercing or omitting them", async () => {
    const cycle: Record<string, unknown> = {};
    cycle.self = cycle;
    const get = vi.fn(() => "hidden");
    const invalid = [
      NaN, Infinity, -Infinity, -0, Number.MAX_SAFE_INTEGER + 1, Number.MIN_SAFE_INTEGER - 1, BigInt(1),
      undefined, Symbol("test"), () => "test", new Date(), new Map(), new Set(), new Uint8Array([1]),
      { ignored: undefined }, [undefined], Array(2), Object.assign([1], { extra: "ignored" }),
      Object.defineProperty({}, "hidden", { value: 1 }), Object.defineProperty({}, "key", { enumerable: true, get }),
      { [Symbol("hidden")]: true }, { toJSON: get }, cycle,
    ];
    for (const field of invalid) expect(await p29ContentHash({ field })).toBeNull();
    expect(get).not.toHaveBeenCalled();
  });
});
