import "dotenv/config";

import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { createServer } from "node:http";
import { createModels } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { radiusProvider } from "@earendil-works/pi-ai/providers/radius";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { AssistantEntry, createRegistry, Harness } from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { CiWatcher, type PipelineEvent } from "../../../packages/ci-core/src/index.js";
import { parsePipelineEvidence, TestHistory } from "../../../packages/test-analysis/src/index.js";
import { loadProjectConfig, pathIsAllowed, validateProjectConfig } from "../../../packages/project-config/src/index.js";
import { DurableDomainStore } from "../../../packages/domain/src/index.js";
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
const gitlabProjectPaths = jsonEnv("GITLAB_PROJECT_PATHS");
const ciProjectPaths = jsonEnv("CI_PROJECT_PATHS");
const pollingEnabled = process.env.CI_POLL_ENABLED !== "false";
const pollingIntervalMs = Math.max(30_000, Number(process.env.CI_POLL_INTERVAL_MS ?? 300_000));
const githubApiUrl = process.env.GITHUB_API_URL ?? "https://api.github.com";
const gitlabApiUrl = (process.env.GITLAB_API_URL ?? "https://gitlab.com").replace(/\/$/, "");
const githubPollToken = process.env.GITHUB_TOKEN ?? process.env.GITHUB_POLL_TOKEN;
const gitlabPollToken = process.env.GITLAB_API_TOKEN ?? process.env.GITLAB_TOKEN;

function projectPathFor(event: PipelineEvent): string | undefined {
  const raw = event.raw as any;
  const providerProject = event.provider === "gitlab" ? raw?.project?.path_with_namespace : event.projectId;
  return (event.provider === "github" ? githubProjectPaths[providerProject ?? event.projectId] : gitlabProjectPaths[providerProject ?? event.projectId])
    ?? ciProjectPaths[`${event.provider}:${providerProject ?? event.projectId}`]
    ?? ciProjectPaths[providerProject ?? event.projectId];
}
const execFileAsync = promisify(execFile);
const context = BACKGROUND_CONTEXT;
const providerId = process.env.PI_PROVIDER ?? "openai-codex";
const repairModels = createModels();
if (providerId === "anthropic") repairModels.setProvider(anthropicProvider());
else if (providerId === "radius") repairModels.setProvider(radiusProvider({ gateway: process.env.RADIUS_GATEWAY }));
else repairModels.setProvider(openaiCodexProvider());
const repairRegistry = createRegistry();
repairRegistry.install(CodingTools);

async function loginRepairProvider() {
  const terminal = createInterface({ input, output });
  try {
    await repairModels.login(providerId, "oauth", {
      prompt: async (request: any) => {
        if (request.type === "select") {
          console.log(request.options.map((option: any, i: number) => `${i + 1}. ${option.label}`).join("\n"));
          const answer = await terminal.question("Select an option: ");
          return request.options[Number(answer) - 1]?.id ?? answer;
        }
        return terminal.question(`${request.message}: `);
      },
      notify: (event: any) => {
        if (event.type === "auth_url") console.log(`\nOpen this URL in your browser:\n${event.url}\n`);
        if (event.type === "device_code") console.log(`Open ${event.verificationUri} and enter ${event.userCode}`);
        if (event.type === "info" || event.type === "progress") console.log(event.message);
      },
    });
  } finally { terminal.close(); }
}

async function startRepairForFailure(event: PipelineEvent) {
  const sourceRepository = projectPathFor(event);
  if (event.status !== "failed" || !sourceRepository || !event.commitSha) return;
  const claimPath = join(sourceRepository, ".pi", "repair-claims", `${event.provider}-${event.pipelineId}-${event.commitSha}`);
  try { await mkdir(claimPath, { recursive: false }); } catch (error: any) { if (error?.code === "EEXIST") return; throw error; }
  const history = new RepairHistory(join(sourceRepository, ".pi", "repair-history.jsonl"));
  const attempt = String((event.raw as any)?.workflow_run?.run_attempt ?? (event.raw as any)?.object_attributes?.id ?? "1");
  const repairId = `${event.provider}-${event.pipelineId}-attempt-${attempt}`;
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
  await new DurableDomainStore(join(sourceRepository, ".pi", "domain.jsonl")).append({ type: "repair", id: run.id, phase: "analysis", branchName: workspace.branchName, updatedAt: new Date().toISOString() });
  console.log(JSON.stringify({ type: "repair_started", repairId, projectId: event.projectId, worktreePath: workspace.path }));
  void executeRepair(run, event).catch((error) => console.error("Automatic repair execution failed", error));
}

async function executeRepair(run: any, event: PipelineEvent) {
  const history = new RepairHistory(join(run.sourceRepository, ".pi", "repair-history.jsonl"));
  const projectConfig = await loadProjectConfig(run.sourceRepository);
  const configErrors = validateProjectConfig(projectConfig);
  const domain = new DurableDomainStore(join(run.sourceRepository, ".pi", "domain.jsonl"));
  if (configErrors.length) { await new RepairController(new RepairHistory(join(run.sourceRepository, ".pi", "repair-history.jsonl"))).advance(run.id, "failed", `Invalid project configuration: ${configErrors.join("; ")}`); return; }
  const controller = new RepairController(history);
  const testHistory = new TestHistory(join(run.sourceRepository, ".pi", "ci-history.jsonl"));
  const related = (await testHistory.statistics()).find((item) => item.lastOutcome === "failed") ?? (await testHistory.statistics())[0];
  const failureEvidence = related?.recentEvidence?.[related.recentEvidence.length - 1]?.text?.slice(-5000) ?? "No bounded failure evidence was available.";
  const diagnostic = {
    diagnosis: related ? `${related.testName} failed in ${event.provider} pipeline ${event.pipelineId}; recent failure rate is ${related.failurePercentage}% across ${related.totalRuns} recorded runs.` : `The ${event.provider} pipeline ${event.pipelineId} failed, but no test-level history was available.`,
    failureEvidence,
    proposedFix: "Inspect the failing assertion, selector, fixture, or timing dependency and make the smallest test-only change supported by evidence.",
    localAttempt: "Not attempted yet.",
  };
  await controller.advance(run.id, "analysis", "Pi Durable is analyzing the failure in the isolated worktree.", { diagnostic });
  if (!(await repairModels.getAuth(providerId))) {
    await controller.advance(run.id, "failed", "Repair agent credentials are unavailable to the CI watcher.");
    return;
  }
  const storage = await openNodeSqliteStorage(join(run.worktreePath, ".pi", "agent.sqlite"));
  const harness = await Harness.open(storage, { models: repairModels, registry: repairRegistry, env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? run.worktreePath }) }, context);
  try {
    const root = await harness.root(context, { agent: { model: { provider: providerId, modelId: process.env.PI_MODEL ?? "gpt-5.6-luna" }, cwd: run.worktreePath, instructions: "You are a safe test-repair agent. Modify only test code in this isolated worktree. Never edit application source. Run the narrowest relevant test, inspect the failure evidence, and leave a minimal working diff. Do not commit or push." } });
    harness.resume();
    await controller.advance(run.id, "applying_fix", "Repair agent is applying a test-only fix in the isolated worktree.");
    const submission = await root.submit({ type: "input", content: `Repair the failed GitHub pipeline ${event.url ?? event.pipelineId}. Diagnostic context: ${diagnostic.diagnosis}\nFailure evidence:\n${diagnostic.failureEvidence}\nInspect the repository and test failure evidence. Determine the root cause, make the smallest safe test-only fix, and run the relevant test command locally if possible. Do not commit or push. End your response with a concise explanation of the root cause, files changed, proposed fix, and test command/result.`, requestId: `repair:${run.id}` }, context);
    const result = await submission.wait(context);
    await controller.advance(run.id, "running_tests", "Repair agent finished editing; running configured local verification.");
    const explanation = typeof (result as any)?.answer === "string" ? (result as any).answer : JSON.stringify((result as any)?.answer ?? result);
    const diffStat = await execFileAsync("git", ["-C", run.worktreePath, "diff", "--stat"]).then((value) => value.stdout.trim()).catch(() => "");
    const changedFiles = (await execFileAsync("git", ["-C", run.worktreePath, "diff", "--name-only"])).stdout.split(/\r?\n/).filter(Boolean);
    const disallowed = changedFiles.filter(file => !pathIsAllowed(file, projectConfig.repairAllowedPaths));
    if (disallowed.length) { await controller.advance(run.id, "failed", `Repair touched disallowed paths: ${disallowed.join(", ")}`, { explanation, diagnostic: { ...diagnostic, proposedFix: explanation } }); return; }
    const diff = Boolean(diffStat);
    if (!diff) { await controller.advance(run.id, "failed", "The repair agent produced no changes.", { explanation }); return; }
    const testCommand = projectConfig.testCommand;
    let testResult: "passed" | "failed" = "failed";
    let testOutput = "";
    try {
      const test = await execFileAsync("sh", ["-lc", testCommand], { cwd: run.worktreePath, timeout: 120000, maxBuffer: 200000 });
      testResult = "passed"; testOutput = `${test.stdout}\n${test.stderr}`.slice(-12000);
    } catch (error: any) {
      testOutput = `${error?.stdout ?? ""}\n${error?.stderr ?? error?.message ?? "test command failed"}`.slice(-12000);
    }
    const details = { explanation, diffStat, testCommand, testResult, testOutput, diagnostic: { ...diagnostic, proposedFix: explanation.slice(0, 4000), localAttempt: `${testCommand}: ${testResult}.` } };
    if (testResult === "failed") {
      await controller.advance(run.id, "review", "A repair diff was produced, but verification did not pass. Review is required before any approval.", details);
      return;
    }
    await controller.advance(run.id, "review", "Repair diff produced and verification passed; review is required.", details);
    await controller.advance(run.id, "awaiting_approval", "Repair is ready for approval before branch push and PR creation.", details);
  } finally { await harness.close(context); }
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
    const domain = new DurableDomainStore(join(projectPath, ".pi", "domain.jsonl"));
    for (const record of records) {
      await domain.append({ type: "failure", id: record.id, fingerprint: record.fingerprint, testName: record.testName, message: record.errorMessage, occurredAt: record.recordedAt });
    }
    console.log(JSON.stringify({ type: "artifact_ingested", projectId: event.projectId, pipelineId: event.pipelineId, records: records.length }));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

type PollState = Record<string, { updatedAt?: string; eventIds: string[] }>;

async function readPollState(projectPath: string): Promise<PollState> {
  try { return JSON.parse(await readFile(join(projectPath, ".pi", "polling-state.json"), "utf8")) as PollState; } catch (error: any) { if (error?.code === "ENOENT") return {}; throw error; }
}

async function writePollState(projectPath: string, state: PollState): Promise<void> {
  await mkdir(join(projectPath, ".pi"), { recursive: true });
  await writeFile(join(projectPath, ".pi", "polling-state.json"), `${JSON.stringify(state, null, 2)}\n`);
}

async function fetchJson(url: string, headers: Record<string, string>): Promise<any> {
  const response = await fetch(url, { headers });
  if (!response.ok) throw new Error(`Polling request failed: HTTP ${response.status} ${url}`);
  return response.json();
}

function githubPollRepos(): string[] {
  return [...new Set([...Object.keys(githubProjectPaths), ...Object.keys(ciProjectPaths).filter(key => key.startsWith("github:")).map(key => key.slice("github:".length))])];
}

function gitlabPollProjects(): string[] {
  return [...new Set([...Object.keys(gitlabProjectPaths), ...Object.keys(ciProjectPaths).filter(key => key.startsWith("gitlab:")).map(key => key.slice("gitlab:".length))])];
}

async function pollGitHub(project: string): Promise<void> {
  if (!githubPollToken) return;
  const localPath = githubProjectPaths[project] ?? ciProjectPaths[`github:${project}`];
  if (!localPath) return;
  const state = await readPollState(localPath); const cursor = state[project] ?? { eventIds: [] };
  const runs = await fetchJson(`${githubApiUrl}/repos/${project}/actions/runs?per_page=100`, { authorization: `Bearer ${githubPollToken}`, accept: "application/vnd.github+json", "user-agent": "pi-durable-ci-watcher" });
  const candidates = (runs.workflow_runs ?? []).filter((run: any) => run.status === "completed").sort((a: any, b: any) => String(a.updated_at).localeCompare(String(b.updated_at)));
  for (const run of candidates) {
    const id = `github:${run.id}:${run.run_attempt ?? run.updated_at}`;
    if (cursor.eventIds.includes(id) || (cursor.updatedAt && String(run.updated_at) <= cursor.updatedAt)) continue;
    const event: PipelineEvent = { id, provider: "github", projectId: project, projectUrl: `https://github.com/${project}`, pipelineId: String(run.id), commitSha: run.head_sha, branch: run.head_branch, status: run.conclusion === "success" ? "passed" : run.conclusion === "cancelled" ? "canceled" : run.conclusion === "failure" ? "failed" : "unknown", occurredAt: run.updated_at ?? run.created_at, url: run.html_url, raw: { workflow_run: { ...run, artifacts_url: `${githubApiUrl}/repos/${project}/actions/runs/${run.id}/artifacts` } } };
    await notifyAgent(event); cursor.eventIds.push(id); cursor.updatedAt = event.occurredAt;
  }
  cursor.eventIds = cursor.eventIds.slice(-500); state[project] = cursor; await writePollState(localPath, state);
}

async function pollGitLab(project: string): Promise<void> {
  if (!gitlabPollToken) return;
  const localPath = gitlabProjectPaths[project] ?? ciProjectPaths[`gitlab:${project}`];
  if (!localPath) return;
  const state = await readPollState(localPath); const cursor = state[project] ?? { eventIds: [] };
  const encoded = encodeURIComponent(project); const query = new URLSearchParams({ per_page: "100", order_by: "updated_at", sort: "asc" });
  if (cursor.updatedAt) query.set("updated_after", cursor.updatedAt);
  const pipelines = await fetchJson(`${gitlabApiUrl}/api/v4/projects/${encoded}/pipelines?${query}`, { "PRIVATE-TOKEN": gitlabPollToken, accept: "application/json" });
  for (const pipeline of (pipelines ?? [])) {
    const id = `gitlab:${project}:${pipeline.id}:${pipeline.updated_at ?? pipeline.status}`;
    if (cursor.eventIds.includes(id)) continue;
    const status = pipeline.status === "success" ? "passed" : pipeline.status === "failed" ? "failed" : pipeline.status === "canceled" ? "canceled" : ["running", "pending", "created"].includes(pipeline.status) ? "running" : "unknown";
    const event: PipelineEvent = { id, provider: "gitlab", projectId: String(pipeline.project_id ?? project), projectUrl: `${gitlabApiUrl}/${project}`, pipelineId: String(pipeline.id), commitSha: pipeline.sha, branch: pipeline.ref, status, occurredAt: pipeline.updated_at ?? pipeline.created_at, url: pipeline.web_url ?? `${gitlabApiUrl}/${project}/-/pipelines/${pipeline.id}`, raw: { object_kind: "pipeline", project: { id: pipeline.project_id, path_with_namespace: project, web_url: `${gitlabApiUrl}/${project}` }, object_attributes: pipeline } };
    await notifyAgent(event); cursor.eventIds.push(id); cursor.updatedAt = event.occurredAt;
  }
  cursor.eventIds = cursor.eventIds.slice(-500); state[project] = cursor; await writePollState(localPath, state);
}

async function pollOnce(): Promise<void> {
  if (!pollingEnabled) return;
  await Promise.all([...githubPollRepos().map(project => pollGitHub(project)), ...gitlabPollProjects().map(project => pollGitLab(project))].map(task => task.catch(error => console.error("CI polling failed", error))));
}

async function notifyAgent(event: PipelineEvent) {
  console.log(JSON.stringify({ type: "pipeline_event", event }));
  const projectPath = projectPathFor(event);
  const domain = projectPath ? new DurableDomainStore(join(projectPath, ".pi", "domain.jsonl")) : undefined;
  if (domain) {
    if ((event.raw as any)?.durableEvent === "pull_request") {
      const pull = (event.raw as any).pull_request;
      await domain.append({ type: "pull_request", id: event.id, repository: event.projectId, number: pull.number, status: event.status, url: event.url, updatedAt: event.occurredAt });
    } else if ((event.raw as any)?.durableEvent === "pull_request_check") {
      await domain.append({ type: "pull_request", id: event.id, repository: event.projectId, number: Number((event.raw as any).pullRequestNumber ?? 0), status: event.status, checks: event.status, url: event.url, updatedAt: event.occurredAt });
    } else {
      await domain.append({ type: "execution", id: event.id, provider: event.provider, pipelineId: event.pipelineId, status: event.status, occurredAt: event.occurredAt, url: event.url });
    }
  }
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
      projectPath: projectPathFor(event),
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

async function main() {
  const oneShot = process.env.CI_POLL_ONCE === "true";
  const authenticated = Boolean(await repairModels.getAuth(providerId));
  if (!authenticated && !oneShot) {
    console.log(`No credentials available for ${providerId}; starting OAuth login for automatic repairs.`);
    await loginRepairProvider();
  }
  if (oneShot) {
    if (!authenticated) console.warn(`No model credentials available for ${providerId}; polling will continue but automated triage/repair may be unavailable.`);
    await pollOnce();
    return;
  }
  server.listen(port, () => {
    console.log(`CI watcher listening on http://localhost:${port}`);
    if (pollingEnabled) {
      void pollOnce();
      setInterval(() => void pollOnce(), pollingIntervalMs);
      console.log(`CI polling enabled every ${pollingIntervalMs}ms`);
    }
  });
}

main().catch((error) => {
  console.error("CI watcher startup failed", error);
  process.exitCode = 1;
});
