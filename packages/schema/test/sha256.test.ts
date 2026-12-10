import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/index.js";

// sha256Hex is pure JS so @mool/schema runs on React Native/Hermes (no node:crypto).
describe("sha256Hex", () => {
  it("matches FIPS 180-2 published test vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
  });

  it("matches node:crypto on padding boundaries and UTF-8 Devanagari input", () => {
    const inputs = [55, 56, 63, 64, 65, 119, 1000].map((n) => "a".repeat(n));
    inputs.push("चिकित्सालय", "hospital — चिकित्सालय 🏥".repeat(20));
    for (const s of inputs) {
      expect(sha256Hex(s)).toBe(createHash("sha256").update(s, "utf8").digest("hex"));
    }
  });
});
