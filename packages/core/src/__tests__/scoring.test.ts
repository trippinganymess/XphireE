import { describe, expect, it } from "vitest";
import { evaluateOpportunityFit } from "../domain/scoring";

const weights = {
  role_fit: 30, company_fit: 10, seniority: 10, freshness: 10,
  signal_strength: 15, contactability: 15, feedback_affinity: 10,
};

describe("opportunity fit", () => {
  it("keeps unknown features explicit and uses their neutral contribution", () => {
    const score = evaluateOpportunityFit(weights, {
      role_fit: 1, company_fit: null, seniority: null, freshness: 0.5,
      signal_strength: null, contactability: 1, feedback_affinity: null,
    }, []);
    expect(score).toMatchObject({ total: 73, confidence: 0.55, tier: "B", verdict: "pursue" });
    expect(score.featureRows).toContainEqual({ field: "company_fit", value: null, weight: 10 });
  });

  it("honors a hard exclusion regardless of the weighted features", () => {
    const score = evaluateOpportunityFit(weights, {
      role_fit: 1, company_fit: 1, seniority: 1, freshness: 1,
      signal_strength: 1, contactability: 1, feedback_affinity: 1,
    }, ["Matches an excluded keyword."]);
    expect(score).toMatchObject({ total: 0, tier: "D", verdict: "skip", exclusions: ["Matches an excluded keyword."] });
  });
});
