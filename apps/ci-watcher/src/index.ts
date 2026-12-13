import "dotenv/config";

import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { CiWatcher, type PipelineEvent } from "../../../packages/ci-core/src/index.js";
import { parsePipelineEvidence, TestHistory } from "../../../packages/test-analysis/src/index.js";
import { RepairController, RepairHistory, createRepairBranch, createRepairWorktree } from "../../../packages/repair-workflow/src/index.js";
import {
  GitHubProvider,
  GitLabProvider,
  JenkinsProvider,
} from "../../../packages/ci-providers/src/index.js";

const port = Number(process.env.PORT ?? 8787);
const agentWebhookUrl = process.env.PI_AGENT_WEBHOOK_URL;

function jsonEnv(name: string): Record<string, string> {
  const value = process.env[name];
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("must be an object");
    return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0));
  } catch (error) {
    throw new Error(`${name} must be a JSON object mapping repository names to secrets: ${error instanceof Error ? error.message : "invalid JSON"}`);
  }
}

const githubSecrets = jsonEnv("GITHUB_WEBHOOK_SECRETS");
const githubProjectPaths = jsonEnv("GITHUB_PROJECT_PATHS");
const execFileAsync = promisify(execFile);

async function startRepairForFailure(event: PipelineEvent) {
  if (event.status !== "failed" || !githubProjectPaths[event.projectId] || !event.commitSha) return;
  const sourceRepository = githubProjectPaths[event.projectId];
  const history = new RepairHistory(join(sourceRepository, ".pi", "repair-history.jsonl"));
  const repairId = `${event.provider}-${event.pipelineId}`;
  if ((await history.list()).some((run) => run.id === repairId)) return;
  const workspace = await createRepairWorktree(sourceRepository, event.commitSha, repairId);
  await createRepairBranch(workspace.path, workspace.branchName);
  const run = await new RepairController(history).start({
    id: repairId,
    provider: event.provider,
    projectId: event.projectId,
    sourceRepository,
    commitSha: event.commitSha,
    worktreePath: workspace.path,
    branchName: workspace.branchName,
  });
  await new RepairController(history).advance(run.id, "analysis", "Failed pipeline detected. Isolated repair worktree is ready for agent analysis.");
  console.log(JSON.stringify({ type: "repair_started", repairId, projectId: event.projectId, worktreePath: workspace.path }));
}

async function ingestGitHubArtifact(event: PipelineEvent) {
  if (event.status !== "passed" && event.status !== "failed") return;
  const projectPath = githubProjectPaths[event.projectId];
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  if (!projectPath || !token) {
    console.log(JSON.stringify({ type: "artifact_ingestion_skipped", projectId: event.projectId, reason: !projectPath ? "missing_project_path" : "missing_GITHUB_TOKEN" }));
    return;
  }
  const run = (event.raw as any)?.workflow_run;
  const artifactsUrl = run?.artifacts_url;
  if (!artifactsUrl) return;
  const headers = { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "pi-durable-ci-watcher" };
  const artifactsResponse = await fetch(artifactsUrl, { headers });
  if (!artifactsResponse.ok) throw new Error(`GitHub artifact list failed: HTTP ${artifactsResponse.status}`);
  const artifacts = await artifactsResponse.json() as any;
  const artifact = artifacts.artifacts?.find((item: any) => item.name === "playwright-report" && !item.expired);
  if (!artifact) {
    console.log(JSON.stringify({ type: "artifact_ingestion_skipped", projectId: event.projectId, reason: "playwright-report artifact not found" }));
    return;
  }
  const download = await fetch(artifact.archive_download_url, { headers });
  if (!download.ok) throw new Error(`GitHub artifact download failed: HTTP ${download.status}`);
  const dir = await mkdtemp(join(tmpdir(), "pi-github-artifact-"));
  try {
    const zip = join(dir, "artifact.zip");
    await writeFile(zip, Buffer.from(await download.arrayBuffer()));
    await execFileAsync("unzip", ["-q", "-o", zip, "-d", dir]);
    const report = await readFile(join(dir, "playwright-report.json"), "utf8");
    const evidence = { provider: "github" as const, projectId: event.projectId, pipelineId: event.pipelineId, occurredAt: event.occurredAt, source: "playwright-json" as const, testType: "playwright" as const, artifactName: artifact.name, text: report };
    const records = parsePipelineEvidence(evidence);
    await new TestHistory(join(projectPath, ".pi", "ci-history.jsonl")).record(records);
    console.log(JSON.stringify({ type: "artifact_ingested", projectId: event.projectId, pipelineId: event.pipelineId, records: records.length }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function notifyAgent(event: PipelineEvent) {
  console.log(JSON.stringify({ type: "pipeline_event", event }));
  if (event.provider === "github" && event.status !== "running") {
    try { await ingestGitHubArtifact(event); } catch (error) { console.error("GitHub artifact ingestion failed", error); }
  }
  if (event.status === "failed") {
    try { await startRepairForFailure(event); } catch (error) { console.error("Automatic repair start failed", error); }
  }

  if (!agentWebhookUrl) return;

  const response = await fetch(agentWebhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "pipeline_event",
      event,
      projectPath: githubProjectPaths[event.projectId],
      instruction:
        event.status === "failed"
          ? "Investigate this pipeline failure and propose or implement a fix."
          : "Record this pipeline status.",
    }),
  });

  if (!response.ok) {
    throw new Error(`Pi Durable webhook returned HTTP ${response.status}`);
  }
}

const watcher = new CiWatcher(
  [
    new GitLabProvider(),
    new GitHubProvider({
      defaultSecret: process.env.GITHUB_WEBHOOK_SECRET,
      secretsByRepository: githubSecrets,
    }),
    new JenkinsProvider(),
  ],
  notifyAgent,
);

function headersOf(request: import("node:http").IncomingMessage) {
  return Object.fromEntries(
    Object.entries(request.headers).map(([key, value]) => [
      key,
      Array.isArray(value) ? value.join(",") : value,
    ]),
  );
}

function readBody(request: import("node:http").IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
      if (body.length > 2_000_000) {
        request.destroy();
        reject(new Error("Webhook body is too large"));
      }
    });
    request.on("end", () => resolve(body));
    request.on("error", reject);
  });
}

const server = createServer(async (request, response) => {
  try {
    if (request.method === "GET" && request.url === "/health") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ ok: true, service: "ci-watcher" }));
      return;
    }
    const match = request.url?.match(/^\/webhooks\/(gitlab|github|jenkins)\/?$/);
    if (request.method !== "POST" || !match) {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "Not found" }));
      return;
    }

    const body = await readBody(request);
    const result = await watcher.handleWebhook(
      match[1],
      headersOf(request),
      body,
    );

    if (!result.accepted) {
      response.writeHead(401, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "Webhook rejected" }));
      return;
    }

    response.writeHead(202, { "content-type": "application/json" });
    response.end(JSON.stringify({ accepted: true, eventId: result.event?.id }));
  } catch (error) {
    console.error(error);
    response.writeHead(400, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "Invalid webhook" }));
  }
});

server.listen(port, () => {
  console.log(`CI watcher listening on http://localhost:${port}`);
});
