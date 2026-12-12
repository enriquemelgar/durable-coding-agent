import type { Requirement, TestCaseDraft } from "./types.js";

export type ValidationIssue = {
  code: string;
  message: string;
  testCase?: string;
  step?: number;
};

export function validateTestCases(
  requirement: Requirement,
  drafts: readonly TestCaseDraft[],
  evidenceCorpus: Partial<Record<"jira" | "repository" | "ui", string>> = {},
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const corpusBySource = {
    jira: [requirement.title, requirement.description, ...requirement.acceptanceCriteria].join("\n"),
    repository: evidenceCorpus.repository ?? "",
    ui: evidenceCorpus.ui ?? "",
  };

  if (requirement.acceptanceCriteria.length === 0) {
    issues.push({
      code: "missing_acceptance_criteria",
      message: "No acceptance criteria were found; refusing to create test cases.",
    });
  }

  for (const testCase of drafts) {
    if (testCase.sourceRequirementId !== requirement.externalId) {
      issues.push({
        code: "wrong_requirement",
        message: `Test case ${testCase.externalId} references a different requirement.`,
        testCase: testCase.externalId,
      });
    }

    if (testCase.steps.length === 0) {
      issues.push({
        code: "missing_steps",
        message: `Test case ${testCase.externalId} has no steps.`,
        testCase: testCase.externalId,
      });
    }

    testCase.steps.forEach((step, index) => {
      if (!step.action.trim() || !step.expectedResult.trim()) {
        issues.push({
          code: "incomplete_step",
          message: "Every step needs an action and expected result.",
          testCase: testCase.externalId,
          step: index,
        });
      }

      const quote = step.evidence?.quote?.trim() ?? "";
      if (!quote) {
        issues.push({
          code: "missing_evidence",
          message: "Every step must include exact source evidence.",
          testCase: testCase.externalId,
          step: index,
        });
      } else if (!corpusBySource[step.evidence.source].toLowerCase().includes(quote.toLowerCase())) {
        issues.push({
          code: "unsupported_evidence",
          message: `The evidence quote does not occur in the ${step.evidence.source} evidence corpus.`,
          testCase: testCase.externalId,
          step: index,
        });
      }

      // UI actions require explicit UI evidence. Jira text alone cannot prove that
      // a button, screen, or label exists in the implementation.
      if (/\b(click|button|screen|field|login|log in|navigate)\b/i.test(step.action) && step.evidence.source !== "ui" && step.evidence.source !== "repository") {
        issues.push({
          code: "unverified_ui_action",
          message: "UI actions require repository or UI evidence; Jira text alone is insufficient.",
          testCase: testCase.externalId,
          step: index,
        });
      }
    });
  }

  return issues;
}
