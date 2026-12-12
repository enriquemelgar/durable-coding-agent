export type TestOutcome = "passed" | "failed" | "skipped";

export interface PipelineEvidence {
  provider: "gitlab" | "github" | "jenkins" | "unknown";
  projectId: string;
  pipelineId: string;
  pipelineUrl?: string;
  commitSha?: string;
  occurredAt: string;
  source: "log" | "playwright-json" | "junit" | "artifact";
  artifactName?: string;
  artifactUrl?: string;
  text: string;
}

export interface TestExecutionRecord {
  id: string;
  fingerprint: string;
  testName: string;
  outcome: TestOutcome;
  errorMessage?: string;
  evidence: PipelineEvidence;
  recordedAt: string;
}

export interface FailureStatistics {
  fingerprint: string;
  testName: string;
  totalRuns: number;
  failedRuns: number;
  passedRuns: number;
  skippedRuns: number;
  failurePercentage: number;
  flaky: boolean;
  firstSeen: string;
  lastSeen: string;
  recentEvidence: PipelineEvidence[];
}
