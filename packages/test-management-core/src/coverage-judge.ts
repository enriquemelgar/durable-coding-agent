import type { Requirement, TestCaseDraft } from "./types.js";
import type { CoverageKind, CoverageRecommendation } from "./coverage.js";

export function suggestCoverage(
  requirement: Requirement,
  testCase: TestCaseDraft,
): CoverageRecommendation {
  const text = `${requirement.title} ${requirement.description} ${testCase.title} ${testCase.objective}`.toLowerCase();
  let kind: CoverageKind = "integration";
  let reason = "The behavior crosses a system boundary but no stronger signal was found.";
  let confidence: CoverageRecommendation["confidence"] = "low";

  if (/api|endpoint|rest|graphql|http|request|response|status code|webhook/.test(text)) {
    kind = "api";
    reason = "The requirement explicitly describes an API or HTTP contract.";
    confidence = "high";
  } else if (/browser|page|screen|visual|click|form|navigation|user journey/.test(text)) {
    kind = "e2e";
    reason = "The requirement describes a user-facing browser journey.";
    confidence = "medium";
  } else if (/class|function|parser|validator|calculation|pure/.test(text)) {
    kind = "unit";
    reason = "The requirement describes isolated logic suitable for a fast unit test.";
    confidence = "medium";
  }

  return {
    testCaseExternalId: testCase.externalId,
    kind,
    reason,
    confidence,
    evidence: requirement.acceptanceCriteria[0] ?? requirement.title,
  };
}
