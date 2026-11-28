import { describe, expect, it } from "vitest";
import { ContactStore } from "../src/contacts.js";
import { OWNER_EMAIL_PRINCIPAL_ID, OWNER_EMAIL_TIER, capTier, isReservedHandle, normalizeHandle, normalizePhone, resolvePrincipal } from "../src/principal.js";
import { TIER_ORDER } from "../src/types.js";
import { inbound, tempState, testConfig } from "./helpers.js";

describe("normalizePhone", () => {
  it("keeps digits, prefixes +, assumes US for ten digits", () => {
    expect(normalizePhone("(617) 555-0100")).toBe("+16175550100");
    expect(normalizePhone("617.555.0100")).toBe("+16175550100");
    expect(normalizePhone("+1 617 555 0100")).toBe("+16175550100");
    expect(normalizePhone("1-617-555-0100")).toBe("+16175550100");
    expect(normalizePhone("+20 00 0000 0002")).toBe("+200000000002");
    expect(normalizePhone("")).toBe("");
    expect(normalizePhone("abc")).toBe("");
  });

  it("never adds +1 to a number that already has a country code", () => {
    // Ten digits including the country code: Norway, Denmark and Singapore mobiles.
    expect(normalizePhone("+00 00 00 00 00")).toBe("+0000000000");
    expect(normalizePhone("+00 00 00 00 00")).toBe("+0000000000");
    expect(normalizePhone(" +20 2555 0103")).toBe("+2025550103");
  });
});

describe("normalizeHandle", () => {
  it("strips @ and lowercases", () => {
    expect(normalizeHandle("@Maria-Instinct")).toBe("maria-instinct");
    expect(normalizeHandle("  sam_bot ")).toBe("sam_bot");
    expect(normalizeHandle("@@x")).toBe("x");
  });
});

describe("resolvePrincipal", () => {
  const config = testConfig();

  function contacts(): ContactStore {
    const store = new ContactStore(tempState());
    store.upsert({ name: "SyntheticName005 SyntheticName004", tier: "partner", phones: ["(415) 555-0199"], emails: ["syntheticname005@Example.com"], agentHandle: "@syntheticname005-Instinct" });
    store.upsert({ name: "SyntheticName001 SyntheticName003", tier: "friend", emails: ["syntheticname001@example.com"] });
    return store;
  }

  it("does not take a ten-digit international sender for the US owner with the same digits", () => {
    // The owner is +1 617 555 0100; +61 755 50100 has the same ten digits after its own country code.
    const p = resolvePrincipal(inbound({ channel: "sms", from: "+6175550100" }), config, contacts());
    expect(p.kind).not.toBe("owner");
  });

  it("recognises the owner by phone in any formatting and on local channels", () => {
    const c = contacts();
    for (const from of ["+16175550100", "(617) 555-0100", "617-555-0100", "16175550100"]) {
      const p = resolvePrincipal(inbound({ channel: "imessage", from }), config, c);
      expect(p.kind, from).toBe("owner");
      expect(p.id).toBe("owner");
      expect(p.tier).toBe("owner");
      expect(p.displayName).toBe("Maria");
      expect(p.phone).toBe("+16175550100");
    }
    expect(resolvePrincipal(inbound({ channel: "whatsapp", from: "+16175550100" }), config, c).kind).toBe("owner");
    for (const channel of ["chat", "scheduled", "system"] as const) {
      expect(resolvePrincipal(inbound({ channel, from: "anything" }), config, c).kind).toBe("owner");
    }
  });

  it("reduces the owner's own email address to a partner-tier contact, because From can be forged", () => {
    const c = contacts();
    const p = resolvePrincipal(inbound({ channel: "email", from: "MARIA@example.com" }), config, c);
    expect(p.kind).toBe("contact");
    expect(p.id).toBe(OWNER_EMAIL_PRINCIPAL_ID);
    expect(p.tier).toBe("partner");
    expect(p.email).toBe("maria@example.com");
    expect(p.displayName).toContain("Maria");
    expect(p.displayName).toMatch(/unverified/);
  });

  it("never honours the literal sender \"owner\" on a network channel", () => {
    const c = contacts();
    const im = resolvePrincipal(inbound({ channel: "imessage", from: "owner" }), config, c);
    expect(im.kind).toBe("stranger");
    expect(im.tier).toBe("stranger");
    const a2a = resolvePrincipal(inbound({ channel: "a2a", from: "owner" }), config, c);
    expect(a2a).toMatchObject({ kind: "stranger", tier: "stranger", id: "stranger:a2a:owner", agentHandle: "owner" });
    expect(resolvePrincipal(inbound({ channel: "a2a", from: "@Owner" }), config, c).kind).toBe("stranger");
    expect(resolvePrincipal(inbound({ channel: "email", from: "owner" }), config, c).kind).toBe("stranger");
    expect(isReservedHandle("@OWNER")).toBe(true);
    expect(isReservedHandle("syntheticname005-instinct")).toBe(false);
  });

  it("resolves contacts by phone and email with their tier", () => {
    const c = contacts();
    const byPhone = resolvePrincipal(inbound({ channel: "sms", from: "415-555-0199" }), config, c);
    expect(byPhone).toMatchObject({ kind: "contact", id: "contact:syntheticname005-syntheticname004", tier: "partner", displayName: "SyntheticName005 SyntheticName004", contactId: "syntheticname005-syntheticname004", phone: "+14155550199", agentHandle: "syntheticname005-instinct" });
    const byEmail = resolvePrincipal(inbound({ channel: "email", from: "syntheticname001@example.com" }), config, c);
    expect(byEmail).toMatchObject({ kind: "contact", id: "contact:syntheticname001-syntheticname003", tier: "friend", email: "syntheticname001@example.com" });
  });

  it("maps an A2A caller handle to the contact's agent", () => {
    const c = contacts();
    const p = resolvePrincipal(inbound({ channel: "a2a", from: "@syntheticname005-Instinct" }), config, c);
    expect(p.kind).toBe("agent");
    expect(p.id).toBe("agent:syntheticname005-instinct");
    expect(p.tier).toBe("partner");
    expect(p.agentHandle).toBe("syntheticname005-instinct");
    expect(p.contactId).toBe("syntheticname005-syntheticname004");
    expect(p.onBehalfOf).toEqual({ displayName: "SyntheticName005 SyntheticName004", contactId: "syntheticname005-syntheticname004" });
  });

  it("treats everyone else as a stranger with a channel-scoped id", () => {
    const c = contacts();
    const sms = resolvePrincipal(inbound({ channel: "imessage", from: "(202) 555-0104" }), config, c);
    expect(sms).toMatchObject({ kind: "stranger", tier: "stranger", id: "stranger:imessage:+12025550104", phone: "+12025550104" });
    const mail = resolvePrincipal(inbound({ channel: "email", from: "synthetic-contact-022@tenant-012.example.invalid" }), config, c);
    expect(mail).toMatchObject({ kind: "stranger", id: "stranger:email:synthetic-contact-022@tenant-012.example.invalid", email: "synthetic-contact-022@tenant-012.example.invalid" });
    const a2a = resolvePrincipal(inbound({ channel: "a2a", from: "unknown-bot" }), config, c);
    expect(a2a).toMatchObject({ kind: "stranger", tier: "stranger", id: "stranger:a2a:unknown-bot", agentHandle: "unknown-bot" });
    expect(a2a.contactId).toBeUndefined();
  });

  it("never promotes a contact to owner through a shared-looking address", () => {
    const c = contacts();
    c.upsert({ name: "Impostor", tier: "stranger", phones: ["+16175550101"] });
    const p = resolvePrincipal(inbound({ channel: "imessage", from: "+16175550101" }), config, c);
    expect(p.kind).toBe("contact");
    expect(p.tier).toBe("stranger");
  });
});

describe("resolvePrincipal caps on unauthenticated channels", () => {
  const config = testConfig();

  function withStaff(): ContactStore {
    const store = new ContactStore(tempState());
    store.upsert({ name: "Research", tier: "staff", phones: ["+14155550123"], emails: ["research@team.example"], agentHandle: "research-bot" });
    return store;
  }

  it("never gives an email sender more than partner, so a forged From of a staff contact gets partner", () => {
    const c = withStaff();
    const p = resolvePrincipal(inbound({ channel: "email", from: "Research@Team.example" }), config, c);
    expect(p.kind).toBe("contact");
    expect(p.contactId).toBe("research");
    expect(p.tier).toBe(OWNER_EMAIL_TIER);
    expect(p.tier).toBe("partner");
  });

  it("caps an email-looking sender on another channel too, and a bare handle on the email channel", () => {
    const c = withStaff();
    expect(resolvePrincipal(inbound({ channel: "sms", from: "research@team.example" }), config, c).tier).toBe("partner");
    const handle = resolvePrincipal(inbound({ channel: "email", from: "research-bot" }), config, c);
    expect(handle.contactId).toBe("research");
    expect(handle.tier).toBe("partner");
  });

  it("gives staff only to the contact's agent over A2A; the same contact by phone is partner", () => {
    const c = withStaff();
    const agent = resolvePrincipal(inbound({ channel: "a2a", from: "@research-bot" }), config, c);
    expect(agent).toMatchObject({ kind: "agent", tier: "staff", agentHandle: "research-bot" });
    const phone = resolvePrincipal(inbound({ channel: "sms", from: "+14155550123" }), config, c);
    expect(phone).toMatchObject({ kind: "contact", contactId: "research", tier: "partner" });
  });

  it("never raises a tier: lower-tier email senders keep their tier", () => {
    const c = withStaff();
    c.upsert({ name: "SyntheticName001 SyntheticName003", tier: "friend", emails: ["syntheticname001@example.com"] });
    expect(resolvePrincipal(inbound({ channel: "email", from: "syntheticname001@example.com" }), config, c).tier).toBe("friend");
    for (const tier of TIER_ORDER) {
      const capped = capTier({ kind: "contact", id: "x", tier, displayName: "x" }, "partner");
      expect(TIER_ORDER.indexOf(capped.tier), tier).toBe(Math.max(TIER_ORDER.indexOf(tier), TIER_ORDER.indexOf("partner")));
    }
  });
});
