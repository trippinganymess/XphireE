import { expect, it } from "vitest";
import { quarantineDuckDuckGoResults } from "../security/quarantine";

it("extracts organic DuckDuckGo links without Python", () => {
  const html = Buffer.from(`
    <div class="result"><div class="result__body">
      <h2><a href="https://example.com/jobs">Engineering jobs</a></h2>
      <a href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fjobs">Posting</a>
    </div></div>
    <div class="result result--ad"><div class="result__body">
      <h2>Sponsored</h2><a href="https://ads.example.com">Sponsored posting</a>
    </div></div>`);
  expect(quarantineDuckDuckGoResults(html)).toEqual([{ url: "https://example.com/jobs" }]);
  expect(quarantineDuckDuckGoResults(Buffer.from('<div class="no-results">No results</div>')))
    .toEqual([]);
  expect(() => quarantineDuckDuckGoResults(Buffer.from('<form id="challenge-form"></form>')))
    .toThrow();
});
