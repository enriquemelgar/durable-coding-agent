import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import {
  parsePipelineEvidence,
  TestHistory,
  type PipelineEvidence,
} from "../../../packages/test-analysis/src/index.js";

const [evidencePath, ...args] = process.argv.slice(2);
if (!evidencePath) {
  throw new Error("Usage: pnpm run analyze -- <evidence-file> [--source playwright-json|junit|log]");
}

const option = (name: string, fallback: string) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] ?? fallback : fallback;
};

const text = await readFile(resolve(evidencePath), "utf8");
const evidence: PipelineEvidence = {
  provider: option("--provider", "unknown") as PipelineEvidence["provider"],
  projectId: option("--project", "local-project"),
  pipelineId: option("--pipeline", `local-${Date.now()}`),
  commitSha: process.env.GIT_COMMIT_SHA,
  occurredAt: new Date().toISOString(),
  source: option("--source", "log") as PipelineEvidence["source"],
  testType: option("--test-type", "unknown") as PipelineEvidence["testType"],
  artifactName: evidencePath,
  artifactUrl: process.env.CI_ARTIFACT_URL,
  text,
};

const records = parsePipelineEvidence(evidence);
const projectRoot = option("--project-root", process.env.PI_PROJECT ?? ".");
const history = new TestHistory(resolve(projectRoot, ".pi", "ci-history.jsonl"));
await history.record(records);
console.log(JSON.stringify(await history.statistics(), null, 2));
