import { describe, expect, it } from "vitest";
import { conversationKeyFor, extensionFor, isDirectChat, jidFromConversationKey, jidFromPhone, mediaInfo, messageText, phoneFromJid } from "../src/parse.js";

describe("addresses", () => {
  it("maps phone-number JIDs to E.164, dropping the device suffix", () => {
    expect(phoneFromJid("12025550123:12@s.whatsapp.net")).toBe("+12025550123");
    expect(phoneFromJid("12025550124:12@s.whatsapp.net")).toBe("+12025550124");
    expect(phoneFromJid("123456789012345@lid")).toBeUndefined();
    expect(phoneFromJid("synthetic-contact-001@tenant-005.example.invalid")).toBeUndefined();
    expect(phoneFromJid(null)).toBeUndefined();
  });

  it("builds JIDs from phones and round-trips conversation keys", () => {
    expect(jidFromPhone("+12025550125")).toBe("12025550125@s.whatsapp.net");
    expect(() => jidFromPhone("not a phone")).toThrow();
    const key = conversationKeyFor("synthetic-contact-004@tenant-013.example.invalid");
    expect(key).toBe("whatsapp:synthetic-contact-004@tenant-013.example.invalid");
    expect(jidFromConversationKey(key)).toBe("synthetic-contact-004@tenant-013.example.invalid");
    expect(jidFromConversationKey("imessage:abc")).toBeUndefined();
  });

  it("talks one to one only: no groups, broadcasts, status or channels", () => {
    expect(isDirectChat("12025550127@s.whatsapp.net")).toBe(true);
    expect(isDirectChat("synthetic@lid")).toBe(true);
    for (const jid of ["room@group.example.invalid", "status@broadcast", "not-a-jid", "channel@newsletter", undefined]) expect(isDirectChat(jid), String(jid)).toBe(false);
  });
});

describe("message content", () => {
  it("reads plain text, replies and captions", () => {
    expect(messageText({ conversation: " hello " })).toBe("hello");
    expect(messageText({ extendedTextMessage: { text: "see link" } })).toBe("see link");
    expect(messageText({ imageMessage: { caption: "the hearth" } })).toBe("the hearth");
    expect(messageText({ documentWithCaptionMessage: { message: { documentMessage: { caption: "invoice" } } } })).toBe("invoice");
    expect(messageText({ reactionMessage: { text: "👍" } })).toBe("");
    expect(messageText(undefined)).toBe("");
  });

  it("describes media, marking recorded voice notes", () => {
    expect(mediaInfo({ audioMessage: { mimetype: "audio/ogg; codecs=opus", ptt: true, fileLength: 4096 } })).toEqual({ kind: "audio", mimeType: "audio/ogg; codecs=opus", size: 4096, voiceNote: true });
    expect(mediaInfo({ imageMessage: { mimetype: "image/jpeg", caption: "x" } })).toEqual({ kind: "image", mimeType: "image/jpeg" });
    expect(mediaInfo({ documentMessage: { mimetype: "application/pdf", fileName: "Lease.pdf" } })).toEqual({ kind: "document", mimeType: "application/pdf", name: "Lease.pdf" });
    expect(mediaInfo({ conversation: "hi" })).toBeUndefined();
  });

  it("picks the saved file's extension from the type, then the name", () => {
    expect(extensionFor("audio/ogg; codecs=opus", undefined)).toBe(".ogg");
    expect(extensionFor("image/jpeg", "IMG_1.HEIC")).toBe(".jpg");
    expect(extensionFor("application/octet-stream", "Plan.DOCX")).toBe(".docx");
    expect(extensionFor(undefined, undefined)).toBe(".bin");
  });
});
