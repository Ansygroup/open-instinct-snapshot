import { describe, expect, it } from "vitest";
import { normalizeHandle, normalizePhone, secretMatches, validateSignup } from "../src/validate.js";

describe("validateSignup", () => {
  it("normalizes and accepts a good signup", () => {
    const r = validateSignup({ name: " Maria ", phone: "(415) 555-0123", email: "Maria@Example.com", handle: "@Maria-1" });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value).toEqual({ name: "Maria", phone: "+14155550123", email: "maria@example.com", handle: "maria-1" });
  });

  it("rejects bad phones, handles and emails with field errors", () => {
    const r = validateSignup({ name: "", phone: "12345", email: "nope", handle: "a b" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(["email", "handle", "name", "phone"]);
  });

  it("requires E.164 and the handle charset", () => {
    expect(normalizePhone("+20 00 0000 0005")).toBe("+200000000005");
    expect(normalizePhone("1 415 555 0123")).toBe("+14155550123");
    expect(normalizePhone("415 555 0123")).toBe("+14155550123");
    expect(normalizePhone("+00 00 00 00 00")).toBe("+0000000000");
    expect(normalizePhone("")).toBe("");
    expect(normalizeHandle("  @@Sam_Lee ")).toBe("sam_lee");
    expect(validateSignup({ name: "S", phone: "+14155550123", handle: "sam_lee" }).ok).toBe(false);
    expect(validateSignup({ name: "S", phone: "+14155550123", handle: "ab" }).ok).toBe(false);
    expect(validateSignup({ name: "S", phone: "+14155550123", handle: "a".repeat(41) }).ok).toBe(false);
    expect(validateSignup({ name: "S", phone: "not-a-phone", handle: "syntheticname005" }).ok).toBe(false);
  });

  it("refuses the reserved handle `owner` in any spelling", () => {
    for (const handle of ["owner", "@owner", " Owner "]) {
      const r = validateSignup({ name: "S", phone: "+14155550123", handle });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.errors["handle"]).toMatch(/reserved/);
    }
    expect(validateSignup({ name: "S", phone: "+14155550123", handle: "owner-2" }).ok).toBe(true);
  });

  it("checks the invite code only when configured", () => {
    expect(validateSignup({ name: "S", phone: "+14155550123", handle: "syntheticname005" }, { signupSecret: "letmein" }).ok).toBe(false);
    expect(validateSignup({ name: "S", phone: "+14155550123", handle: "syntheticname005", inviteCode: "letmein" }, { signupSecret: "letmein" }).ok).toBe(true);
    expect(validateSignup({ name: "S", phone: "+14155550123", handle: "syntheticname005", invite_code: "letmein" }, { signupSecret: "letmein" }).ok).toBe(true);
    expect(validateSignup({ name: "S", phone: "+14155550123", handle: "syntheticname005", inviteCode: "wrong" }).ok).toBe(true);
    expect(secretMatches("abc", "abcd")).toBe(false);
    expect(secretMatches(undefined, undefined)).toBe(true);
  });

  it("treats non-string fields as empty", () => {
    const r = validateSignup({ name: 42, phone: null, handle: ["x"] });
    expect(r.ok).toBe(false);
  });
});
