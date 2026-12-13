import type { RepairHistory } from "./history.js";
import type { RepairPhase, RepairRun } from "./types.js";

export class RepairController {
  constructor(private readonly history: RepairHistory) {}

  async start(input: Omit<RepairRun, "phase" | "createdAt" | "updatedAt">): Promise<RepairRun> {
    const now = new Date().toISOString();
    const run: RepairRun = { ...input, phase: "triage", createdAt: now, updatedAt: now };
    await this.history.upsert(run);
    return run;
  }

  async advance(id: string, phase: RepairPhase, phaseMessage?: string, details?: Partial<RepairRun>): Promise<RepairRun> {
    const runs = await this.history.list();
    const current = runs.find((run) => run.id === id);
    if (!current) throw new Error(`Unknown repair run: ${id}`);
    if (phase === "pr_created" && current.phase !== "awaiting_approval") {
      throw new Error("A pull request can only be created after explicit approval");
    }
    const updated = { ...current, ...details, phase, phaseMessage, updatedAt: new Date().toISOString() };
    await this.history.upsert(updated);
    return updated;
  }

  async approve(id: string): Promise<RepairRun> {
    const runs = await this.history.list();
    const current = runs.find((run) => run.id === id);
    if (!current) throw new Error(`Unknown repair run: ${id}`);
    if (current.phase !== "awaiting_approval") {
      throw new Error("Only repairs awaiting approval can be approved");
    }
    const updated = { ...current, phaseMessage: "Approved by user", updatedAt: new Date().toISOString() };
    await this.history.upsert(updated);
    return updated;
  }
}
