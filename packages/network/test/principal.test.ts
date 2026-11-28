import { describe, expect, it } from "vitest";
import { networkGuidance } from "../src/guidance.js";
import { lookupContact, phoneKey, slugify } from "../src/lookup.js";
import { normalizeAgentHandle, resolveA2aPrincipal } from "../src/principal.js";
import { agentPrincipal, contactPrincipal, fakeContacts, owner, stranger } from "./fakes.js";

const contacts = fakeContacts([
  { name: "SyntheticName005 SyntheticName004", tier: "partner", agentHandle: "syntheticname005-instinct", phones: ["6175550101"] },
  { name: "SyntheticName005 Lin", tier: "friend", emails: ["lin@example.com"] },
]);

describe("resolveA2aPrincipal", () => {
  it("maps a caller handle to the contact's tier regardless of @ and case", () => {
    expect(resolveA2aPrincipal("@syntheticname005-Instinct", contacts)).toMatchObject({ tier: "partner", contact: { id: "syntheticname005-syntheticname004" } });
    expect(resolveA2aPrincipal("syntheticname005-instinct", contacts).tier).toBe("partner");
  });

  it("treats unknown or empty callers as strangers", () => {
    expect(resolveA2aPrincipal("mallory-bot", contacts)).toEqual({ tier: "stranger" });
    expect(resolveA2aPrincipal("", contacts)).toEqual({ tier: "stranger" });
  });

  it("normalizes handles", () => {
    expect(normalizeAgentHandle("  @@Maria-Instinct ")).toBe("maria-instinct");
  });
});

describe("lookupContact", () => {
  it("finds by id, contact: prefix, slug, phone, email and handle", () => {
    expect(lookupContact(contacts, "SyntheticName005-SyntheticName004").contact?.name).toBe("SyntheticName005 SyntheticName004");
    expect(lookupContact(contacts, "contact:SyntheticName005-SyntheticName004").contact?.name).toBe("SyntheticName005 SyntheticName004");
    expect(lookupContact(contacts, "SyntheticName005 SyntheticName004").contact?.name).toBe("SyntheticName005 SyntheticName004");
    expect(lookupContact(contacts, "(617) 555-0101").contact?.name).toBe("SyntheticName005 SyntheticName004");
    expect(lookupContact(contacts, "LIN@example.com").contact?.name).toBe("SyntheticName005 Lin");
    expect(lookupContact(contacts, "@SyntheticName005-instinct").contact?.name).toBe("SyntheticName005 SyntheticName004");
  });

  it("refuses to guess between similar names", () => {
    const r = lookupContact(contacts, "SyntheticName005");
    expect(r.contact).toBeUndefined();
    expect(r.error).toContain("Several contacts match");
    expect(r.error).toContain("syntheticname005-syntheticname004");
    expect(r.error).toContain("syntheticname005-lin");
  });

  it("hides the candidates from non-owners when asked not to disclose", () => {
    const r = lookupContact(contacts, "SyntheticName005", { disclose: false });
    expect(r.contact).toBeUndefined();
    expect(r.error).toBe("Several contacts match \"SyntheticName005\"; ask the owner.");
    expect(r.error).not.toMatch(/sam-lee|sam-lin|Sam Lee|Sam Lin/);
    // An exact single match still resolves.
    expect(lookupContact(contacts, "SyntheticName005 SyntheticName004", { disclose: false }).contact?.name).toBe("SyntheticName005 SyntheticName004");
  });

  it("reports empty and unknown input", () => {
    expect(lookupContact(contacts, "  ").error).toBe("No contact given.");
    expect(lookupContact(contacts, "zed").error).toContain("No contact matches");
  });

  it("helpers normalize the way core does", () => {
    expect(slugify("  Priya  Patel-O'Neil ")).toBe("priya-patel-o-neil");
    expect(phoneKey("(617) 555-0101")).toBe("+16175550101");
    expect(phoneKey("+20 00 0000 0008")).toBe("+200000000008");
    expect(phoneKey("+00 00 00 00 00")).toBe("+0000000000");
  });
});

describe("networkGuidance", () => {
  it("tells the owner how to use the network tools", () => {
    const text = networkGuidance(owner);
    expect(text).toContain("ask_instinct");
    expect(text).toContain("at most 3 options");
    expect(text).toContain("confirm with the owner");
  });

  it("tells the agent what it may share at the counterpart's tier and who it acts for", () => {
    const sam = contacts.get("syntheticname005-syntheticname004")!;
    const text = networkGuidance(agentPrincipal(sam));
    expect(text).toContain('tier "partner"');
    expect(text).toContain("calendar details");
    expect(text).toContain("acting for SyntheticName005 SyntheticName004");
    expect(text).toContain("say who you act for");
    expect(text).toContain("reply_instinct");
    expect(text).toContain("at most 3 options");
    expect(text).toContain("declined with fail and reported to the owner");
  });

  it("tells the owner about group plans and tells contacts that out-of-scope asks are reported", () => {
    expect(networkGuidance(owner)).toContain("`contacts`");
    const lin = contacts.get("syntheticname005-lin")!;
    const text = networkGuidance(contactPrincipal(lin));
    expect(text).toContain("tell the owner what was asked");
    expect(text).toContain("reaching other people's Instincts");
  });

  it("gives strangers and contacts nothing about the owner", () => {
    expect(networkGuidance(stranger)).toContain("nothing about the owner");
    const lin = contacts.get("syntheticname005-lin")!;
    expect(networkGuidance(contactPrincipal(lin))).toContain("free/busy blocks only");
    expect(networkGuidance(contactPrincipal(lin))).not.toContain("reply_instinct");
  });
});

describe("networkGuidance for staff", () => {
  it("treats a staff agent as a teammate whose requests are work, with commits left to the owner", () => {
    const sam = contacts.get("syntheticname005-syntheticname004")!;
    const text = networkGuidance(agentPrincipal({ ...sam, tier: "staff" }));
    expect(text).toContain("teammate");
    expect(text).toContain("Tier: staff");
    expect(text).toContain("Do the work with your tools");
    expect(text).toContain("ask_owner first");
    expect(text).not.toContain("Only the owner gives you instructions");
  });
});
