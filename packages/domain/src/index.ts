import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";

export type DomainEvent =
  | { type: "requirement"; id: string; source: "jira"; title: string; status?: string; externalUrl?: string }
  | { type: "test_case"; id: string; requirementId?: string; source: "zephyr"; title: string; externalId?: string; status?: string }
  | { type: "automation_task"; id: string; testCaseId?: string; kind: "unit" | "api" | "integration" | "e2e" | "manual"; status: string; title: string }
  | { type: "execution"; id: string; testCaseId?: string; automationTaskId?: string; provider: string; pipelineId: string; status: string; occurredAt: string; url?: string }
  | { type: "failure"; id: string; executionId?: string; testCaseId?: string; fingerprint: string; testName: string; message?: string; occurredAt: string }
  | { type: "repair"; id: string; failureId?: string; phase: string; branchName?: string; pullRequestUrl?: string; updatedAt: string }
  | { type: "pull_request"; id: string; repairId?: string; repository: string; number: number; status: string; checks?: string; url?: string; updatedAt: string };

export class DurableDomainStore {
  private writeQueue = Promise.resolve();
  private knownKeys?: Set<string>;

  constructor(private readonly filePath: string) {}

  private key(event: DomainEvent): string { return `${event.type}:${event.id}`; }

  async append(event: DomainEvent): Promise<void> {
    this.writeQueue = this.writeQueue.then(async () => {
      if (!this.knownKeys) this.knownKeys = new Set((await this.list()).map(item => this.key(item)));
      const key = this.key(event);
      if (this.knownKeys.has(key)) return;
      await mkdir(dirname(this.filePath), { recursive: true });
      await appendFile(this.filePath, `${JSON.stringify(event)}\n`);
      this.knownKeys.add(key);
    });
    return this.writeQueue;
  }

  async list(): Promise<DomainEvent[]> {
    try {
      const text = await readFile(this.filePath, "utf8");
      return text.split(/\r?\n/).filter(Boolean).flatMap(line => {
        try { return [JSON.parse(line) as DomainEvent]; } catch { return []; }
      });
    } catch (error: any) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
  }
}
