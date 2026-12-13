export type TestOutcome = "passed" | "failed" | "skipped";
export type TestType = "playwright" | "cypress" | "ansible" | "bruno" | "rest-assured" | "locust" | "jmeter" | "unknown";

export interface PipelineEvidence {
  provider: "gitlab" | "github" | "jenkins" | "unknown";
  testType?: TestType;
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
  testType: TestType;
  outcome: TestOutcome;
  errorMessage?: string;
  evidence: PipelineEvidence;
  recordedAt: string;
}

export interface FailureStatistics {
  fingerprint: string;
  testName: string;
  testType: TestType;
  totalRuns: number;
  failedRuns: number;
  passedRuns: number;
  skippedRuns: number;
  failurePercentage: number;
  flaky: boolean;
  firstSeen: string;
  lastSeen: string;
  lastOutcome: TestOutcome;
  recentEvidence: PipelineEvidence[];
  runs: Array<{
    outcome: TestOutcome;
    recordedAt: string;
    provider: PipelineEvidence["provider"];
    pipelineId: string;
    local: boolean;
  }>;
}
