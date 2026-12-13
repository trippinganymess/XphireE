import { describe, expect, it } from "vitest";
import {
  directPeopleSourceUrls, peopleDepartment, peopleSearchQueries, plannedPeopleSources
} from "../agents/people-search-plan";

const criteria = {
  searchEngine: "exa" as const,
  opportunityTitle: "Staff Design Systems Engineer",
  companyName: "Acme",
  companyDomain: "acme.example"
};

describe("people search planning", () => {
  it("builds company-scoped role queries from the opportunity title", () => {
    expect(peopleDepartment(criteria.opportunityTitle)).toBe("engineering");
    const queries = peopleSearchQueries(criteria);
    expect(queries[0]).toBe("site:acme.example (team OR people OR leadership OR about)");
    expect(queries[1]).toContain('"Acme"');
    expect(queries[1]).toContain("Design Systems Engineer");
    expect(queries[2]).toContain("engineering");
  });

  it("always checks the employer's public team pages and rejects lookalike domains", () => {
    expect(directPeopleSourceUrls("acme.example")).toEqual([
      "https://acme.example/team",
      "https://acme.example/about",
      "https://acme.example/people",
      "https://acme.example/leadership",
      "https://acme.example/company",
      "https://acme.example/"
    ]);
    const sources = plannedPeopleSources(criteria, [
      "https://acme.example/team",
      "https://acme.example/about-us/",
      "https://engineering.acme.example/people",
      "https://acme.example.evil.test/team",
      "https://linkedin.com/in/someone"
    ]);
    expect(sources.map(({ url }) => url)).toContain("https://acme.example/about-us/");
    expect(sources.map(({ url }) => url)).toContain("https://engineering.acme.example/people");
    expect(sources.map(({ url }) => url)).not.toContain("https://acme.example.evil.test/team");
    expect(sources.map(({ url }) => url)).not.toContain("https://linkedin.com/in/someone");
    expect(sources[0]?.url).toBe("https://acme.example/team");
  });
});
