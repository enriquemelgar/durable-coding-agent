import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { FailureStatistics, TestExecutionRecord } from "./types.js";

export class TestHistory {
  private readonly retentionDays: number;

  constructor(
    private readonly filePath: string,
    retentionDays = Number(process.env.CI_HISTORY_RETENTION_DAYS ?? 14),
  ) {
    this.retentionDays = Math.min(31, Math.max(1, retentionDays));
  }

  async record(records: readonly TestExecutionRecord[]): Promise<void> {
    if (!records.length) return;
    await mkdir(dirname(this.filePath), { recursive: true });
    await this.prune();
    await appendFile(this.filePath, records.map((record) => `${JSON.stringify(record)}\n`).join(""));
  }

  async statistics(): Promise<FailureStatistics[]> {
    const records = await this.readRecords();
    const groups = new Map<string, TestExecutionRecord[]>();
    for (const record of records) {
      // Health is tracked per logical test, not per failure text. This lets a
      // passing run and a previously failing run appear as one flaky test.
      const key = `${record.testType}:${record.testName}`;
      const existing = groups.get(key) ?? [];
      existing.push(record);
      groups.set(key, existing);
    }

    return [...groups.values()].map((items) => {
      const failedRuns = items.filter((item) => item.outcome === "failed").length;
      const passedRuns = items.filter((item) => item.outcome === "passed").length;
      const skippedRuns = items.filter((item) => item.outcome === "skipped").length;
      const ordered = [...items].sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
      return {
        fingerprint: items[0].fingerprint,
        testName: items[0].testName,
        testType: items[0].testType,
        totalRuns: items.length,
        failedRuns,
        passedRuns,
        skippedRuns,
        failurePercentage: Number(((failedRuns / items.length) * 100).toFixed(2)),
        flaky: failedRuns > 0 && passedRuns > 0,
        firstSeen: ordered[0].recordedAt,
        lastSeen: ordered[ordered.length - 1].recordedAt,
        lastOutcome: ordered[ordered.length - 1].outcome,
        recentEvidence: items.slice(-3).map((item) => item.evidence),
        runs: ordered.map((item) => ({
          outcome: item.outcome,
          recordedAt: item.recordedAt,
          provider: item.evidence.provider,
          pipelineId: item.evidence.pipelineId,
          local: item.evidence.pipelineId.startsWith("local-") || item.evidence.provider === "unknown",
        })),
      };
    }).sort((a, b) => b.failedRuns - a.failedRuns);
  }

  private async prune(): Promise<void> {
    const records = await this.readRecords();
    const cutoff = Date.now() - this.retentionDays * 24 * 60 * 60 * 1000;
    const kept = records.filter((record) => Date.parse(record.recordedAt) >= cutoff);
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, kept.map((record) => `${JSON.stringify(record)}\n`).join(""));
  }

  private async readRecords(): Promise<TestExecutionRecord[]> {
    try {
      const text = await readFile(this.filePath, "utf8");
      return text.split(/\r?\n/).filter(Boolean).flatMap((line) => {
        try {
          return [JSON.parse(line) as TestExecutionRecord];
        } catch {
          return [];
        }
      });
    } catch (error: any) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
  }
}
