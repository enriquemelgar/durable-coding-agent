import { mkdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";

const exec = promisify(execFile);

export async function createRepairWorktree(
  sourceRepository: string,
  commitSha: string,
  repairId: string,
): Promise<{ path: string; branchName: string }> {
  const root = resolve(sourceRepository, ".pi", "repair-worktrees");
  const path = resolve(root, repairId);
  const branchName = `repair/${repairId}`;
  await mkdir(root, { recursive: true });

  // The worktree starts at the failed commit. The source checkout is never used
  // as the agent cwd and is never edited by the repair workflow.
  await exec("git", ["-C", sourceRepository, "worktree", "add", "--detach", path, commitSha]);
  return { path, branchName };
}

export async function removeRepairWorktree(sourceRepository: string, worktreePath: string): Promise<void> {
  await exec("git", ["-C", sourceRepository, "worktree", "remove", "--force", worktreePath]);
}

export async function createRepairBranch(worktreePath: string, branchName: string): Promise<void> {
  await exec("git", ["-C", worktreePath, "switch", "-c", branchName]);
}
