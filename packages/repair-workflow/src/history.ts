import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { RepairRun } from "./types.js";

export class RepairHistory {
  constructor(private readonly filePath: string) {}

  async upsert(run: RepairRun): Promise<void> {
    const runs = await this.list();
    const index = runs.findIndex((item) => item.id === run.id);
    if (index >= 0) runs[index] = run;
    else runs.push(run);
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, runs.map((item) => `${JSON.stringify(item)}\n`).join(""));
  }

  async list(): Promise<RepairRun[]> {
    try {
      const text = await readFile(this.filePath, "utf8");
      return text.split(/\r?\n/).filter(Boolean).flatMap((line) => {
        try { return [JSON.parse(line) as RepairRun]; } catch { return []; }
      });
    } catch (error: any) {
      if (error?.code === "ENOENT") return [];
      throw error;
    }
  }
}
