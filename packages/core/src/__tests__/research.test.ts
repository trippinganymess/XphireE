import { describe, expect, it } from "vitest";
import { isGenericEmail, researchInputSchema } from "../domain/research";

const input = {
  fullName: "Jane Doe",
  title: "Staff Engineer",
  email: "Jane.Doe@Acme.test",
  emailVerified: true,
  sourceUrl: "https://profiles.example.test/jane-doe",
  hook: "Jane presented a conference talk on reliable TypeScript pipelines.",
  identityConfirmed: true as const,
  publicEvidenceAttested: true as const
};

describe("researchInputSchema", () => {
  it("normalizes the recipient email and requires both owner attestations", () => {
    expect(researchInputSchema.parse(input)).toMatchObject({
      email: "jane.doe@acme.test",
      identityConfirmed: true,
      publicEvidenceAttested: true
    });
    expect(() => researchInputSchema.parse({ ...input, identityConfirmed: false })).toThrow();
    const missingAttestation: Record<string, unknown> = { ...input };
    delete missingAttestation.publicEvidenceAttested;
    expect(() => researchInputSchema.parse(missingAttestation)).toThrow();
  });

  it("rejects a verification claim without an email and malformed source data", () => {
    const withoutEmail: Record<string, unknown> = { ...input };
    delete withoutEmail.email;
    expect(() => researchInputSchema.parse(withoutEmail)).toThrow(/emailVerified/);
    expect(() => researchInputSchema.parse({ ...input, sourceUrl: "ftp://example.test/profile" })).toThrow();
    expect(() => researchInputSchema.parse({ ...input, hook: "short" })).toThrow();
    expect(() => researchInputSchema.parse({ ...input, fullName: " " })).toThrow();
    expect(() => researchInputSchema.parse({ ...input, unexpected: "value" })).toThrow();
  });
});

describe("isGenericEmail", () => {
  it.each([
    "info@acme.test",
    "Hello@Acme.test",
    "sales.emea@acme.test",
    "no-reply@acme.test",
    "do.not.reply@acme.test",
    "hr+roles@acme.test"
  ])("treats %s as a generic mailbox", (email) => {
    expect(isGenericEmail(email)).toBe(true);
  });

  it.each([
    "jane.doe@acme.test",
    "jdoe@acme.test",
    "hrconsultant@acme.test",
    "infrastructure@acme.test"
  ])("keeps %s as a named mailbox", (email) => {
    expect(isGenericEmail(email)).toBe(false);
  });
});
