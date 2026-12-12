import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { TestCreationRecord } from "./types.js";

export class TestCreationHistory {
  constructor(
    private readonly filePath: string,
    private readonly retentionDays = Math.min(31, Math.max(1, Number(process.env.CI_HISTORY_RETENTION_DAYS ?? 14))),
  ) {}

  async record(records: readonly TestCreationRecord[]): Promise<void> {
    if (!records.length) return;
    await this.prune();
    await mkdir(dirname(this.filePath), { recursive: true });
    await appendFile(this.filePath, records.map((record) => `${JSON.stringify(record)}\n`).join(""));
  }

  async statistics() {
    const records = await this.read();
    const folders = new Map<string, TestCreationRecord[]>();
    for (const record of records) {
      const list = folders.get(record.folder) ?? [];
      list.push(record);
      folders.set(record.folder, list);
    }

    return [...folders.entries()]
      .map(([folder, items]) => ({
        folder,
        created: items.length,
        firstCreated: items.map((item) => item.createdAt).sort()[0],
        lastCreated: items.map((item) => item.createdAt).sort().at(-1),
        sourceRequirements: new Set(items.map((item) => item.sourceRequirementId)).size,
      }))
      .sort((a, b) => b.created - a.created);
  }

  private async prune() {
    const records = await this.read();
    const cutoff = Date.now() - this.retentionDays * 24 * 60 * 60 * 1000;
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, records
      .filter((record) => Date.parse(record.createdAt) >= cutoff)
      .map((record) => `${JSON.stringify(record)}\n`)
      .join(""));
  }

  private async read(): Promise<TestCreationRecord[]> {
    try {
      const text = await readFile(this.filePath, "utf8");
      return text.split(/\r?\n/).filter(Boolean).flatMap((line) => {
        try { return [JSON.parse(line) as TestCreationRecord]; } catch { return []; }
      });
    } catch (error: any) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
  }
}
