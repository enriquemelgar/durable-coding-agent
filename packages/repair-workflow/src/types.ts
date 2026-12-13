export type RepairPhase =
  | "triage"
  | "analysis"
  | "applying_fix"
  | "running_tests"
  | "review"
  | "awaiting_approval"
  | "pr_created"
  | "rejected"
  | "failed";

export interface RepairRun {
  id: string;
  provider: "gitlab" | "github" | "jenkins" | "unknown";
  projectId: string;
  sourceRepository: string;
  commitSha: string;
  testName?: string;
  phase: RepairPhase;
  phaseMessage?: string;
  explanation?: string;
  diagnostic?: {
    diagnosis: string;
    failureEvidence: string;
    proposedFix: string;
    localAttempt?: string;
    sourceContext?: string;
  };
  diffStat?: string;
  testCommand?: string;
  testResult?: "passed" | "failed" | "not_run";
  testOutput?: string;
  worktreePath: string;
  branchName: string;
  pullRequestUrl?: string;
  createdAt: string;
  updatedAt: string;
}
