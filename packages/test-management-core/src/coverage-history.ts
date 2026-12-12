import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { CoveragePlan } from "./coverage.js";

export class CoverageHistory {
  constructor(
    private readonly filePath: string,
    private readonly retentionDays = Math.min(31, Math.max(1, Number(process.env.CI_HISTORY_RETENTION_DAYS ?? 14))),
  ) {}

  async record(plan: CoveragePlan): Promise<void> {
    await this.prune();
    await mkdir(dirname(this.filePath), { recursive: true });
    await appendFile(this.filePath, `${JSON.stringify(plan)}\n`);
  }

  async list(): Promise<CoveragePlan[]> {
    try {
      const text = await readFile(this.filePath, "utf8");
      return text.split(/\r?\n/).filter(Boolean).flatMap((line) => {
        try { return [JSON.parse(line) as CoveragePlan]; } catch { return []; }
      });
    } catch (error: any) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
  }

  async statistics() {
    const plans = await this.list();
    const latestByTest = new Map<string, { kind: string; status: string }>();
    const tasks = plans.flatMap((plan) => plan.tasks);
    for (const plan of plans) {
      for (const recommendation of plan.recommendations) {
        latestByTest.set(recommendation.testCaseExternalId, {
          kind: recommendation.kind,
          status: plan.tasks.some((task) => task.testCaseExternalIds.includes(recommendation.testCaseExternalId) && task.status === "completed")
            ? "automated"
            : "planned",
        });
      }
    }

    const byKind = new Map<string, number>();
    for (const item of latestByTest.values()) byKind.set(item.kind, (byKind.get(item.kind) ?? 0) + 1);
    const total = latestByTest.size;
    const automated = [...latestByTest.values()].filter((item) => item.status === "automated").length;

    return {
      totalTestCases: total,
      automatedTestCases: automated,
      automationPercentage: total ? Number(((automated / total) * 100).toFixed(2)) : 0,
      byKind: [...byKind.entries()].map(([kind, count]) => ({
        kind,
        count,
        percentage: total ? Number(((count / total) * 100).toFixed(2)) : 0,
      })),
      tasks: tasks.slice(-50).reverse(),
    };
  }

  private async prune() {
    const plans = await this.list();
    const cutoff = Date.now() - this.retentionDays * 24 * 60 * 60 * 1000;
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, plans
      .filter((plan) => Date.parse(plan.updatedAt) >= cutoff)
      .map((plan) => `${JSON.stringify(plan)}\n`)
      .join(""));
  }
}
