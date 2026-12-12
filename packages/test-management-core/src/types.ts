export interface Requirement {
  externalId: string;
  title: string;
  description: string;
  acceptanceCriteria: string[];
  sourceUrl?: string;
}

export interface Evidence {
  source: "jira" | "repository" | "ui";
  quote: string;
}

export interface TestStep {
  action: string;
  expectedResult: string;
  evidence: Evidence;
}

export interface TestCaseDraft {
  externalId: string;
  title: string;
  objective: string;
  preconditions: string[];
  steps: TestStep[];
  sourceRequirementId: string;
  folder?: string;
}

export interface CreatedTestCase {
  id: string;
  url?: string;
  externalId: string;
  folder?: string;
}

export interface TestCreationRecord {
  externalId: string;
  testCaseId: string;
  folder: string;
  sourceRequirementId: string;
  createdAt: string;
}

export interface RequirementSource {
  getRequirement(issueKey: string): Promise<Requirement>;
}

export interface TestCaseTarget {
  findByExternalId(externalId: string): Promise<CreatedTestCase | null>;
  createTestCase(testCase: TestCaseDraft): Promise<CreatedTestCase>;
}
