export type CoverageKind = "unit" | "api" | "integration" | "e2e" | "manual";
export type AutomationTaskStatus = "planned" | "in_progress" | "completed" | "blocked";

export interface CoverageRecommendation {
  testCaseExternalId: string;
  kind: CoverageKind;
  reason: string;
  confidence: "low" | "medium" | "high";
  evidence: string;
}

export interface AutomationTask {
  id: string;
  title: string;
  kind: Exclude<CoverageKind, "manual">;
  testCaseExternalIds: string[];
  status: AutomationTaskStatus;
  evidence: string[];
  updatedAt: string;
}

export interface CoveragePlan {
  id: string;
  sourceRequirementId: string;
  testCaseExternalIds: string[];
  recommendations: CoverageRecommendation[];
  tasks: AutomationTask[];
  createdAt: string;
  updatedAt: string;
}
