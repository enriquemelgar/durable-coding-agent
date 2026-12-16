import "dotenv/config";

import { createInterface } from "node:readline/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { stdin as input, stdout as output } from "node:process";
import { readFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dirname, extname, resolve } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";
import { anthropicProvider } from "@earendil-works/pi-ai/providers/anthropic";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { radiusProvider } from "@earendil-works/pi-ai/providers/radius";
import {
  AssistantEntry,
  createRegistry,
  Harness,
} from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

import { TestHistory } from "../../../packages/test-analysis/src/index.js";
import { CoverageHistory, TestCreationHistory } from "../../../packages/test-management-core/src/index.js";
import { RepairController, RepairHistory } from "../../../packages/repair-workflow/src/index.js";
import { appendFile, mkdir } from "node:fs/promises";
import { loadProjectConfig, evaluateQualityGates } from "../../../packages/project-config/src/index.js";

const context = BACKGROUND_CONTEXT;
const execFileAsync = promisify(execFile);
let activeProviderId = process.env.PI_PROVIDER ?? "openai-codex";
const supportedAuthProviders = ["openai-codex", "anthropic", "radius"] as const;
const port = Number(process.env.DASHBOARD_PORT ?? 3000);
const dashboardToken = process.env.DASHBOARD_TOKEN;
const publicDir = resolve(dirname(new URL(import.meta.url).pathname), "../public");
const projects = (process.env.PI_PROJECTS ?? process.env.PI_PROJECT ?? process.cwd())
  .split(",")
  .map((project) => resolve(project.trim()))
  .filter(Boolean);

const models = createModels();
models.setProvider(openaiCodexProvider());
models.setProvider(anthropicProvider());
models.setProvider(radiusProvider({ gateway: process.env.RADIUS_GATEWAY }));
const registry = createRegistry();
registry.install(CodingTools);

type ChatPhase = "queued" | "opening" | "thinking" | "finalizing" | "done" | "failed";
type ChatJob = { id: string; phase: ChatPhase; message: string; answer?: unknown; error?: string; updatedAt: string };
const chatJobs = new Map<string, ChatJob>();
type AuthJob = { id: string; provider: string; phase: "starting" | "waiting" | "complete" | "failed"; message: string; events: unknown[]; prompt?: { type: string; message: string; options?: unknown[] }; resolvePrompt?: (value: string) => void; error?: string };
const authJobs = new Map<string, AuthJob>();

function projectFor(value: string | null): string {
  const project = resolve(value ?? projects[0]);
  if (!projects.includes(project)) throw new Error("Project is not configured");
  return project;
}

async function loginWithProvider() {
  const terminal = createInterface({ input, output });
  try {
    await models.login(activeProviderId, "oauth", {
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
        if (event.type === "info" || event.type === "progress") console.log(event.message);
        if (event.type === "device_code") console.log(`Open ${event.verificationUri} and enter ${event.userCode}`);
      },
    });
  } finally {
    terminal.close();
  }
}

async function openProject(projectDir: string) {
  const storage = await openNodeSqliteStorage(resolve(projectDir, ".pi", "agent.sqlite"));
  const harness = await Harness.open(
    storage,
    { models, registry, env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? projectDir }) },
    context,
  );
  const root = await harness.root(context, {
    agent: {
      model: { provider: activeProviderId, modelId: process.env.PI_MODEL ?? (activeProviderId === "anthropic" ? "claude-sonnet-4-5" : activeProviderId === "radius" ? "gemini-4-neon" : "gpt-5.6-luna") },
      cwd: projectDir,
      instructions: "You are a careful SDET coding agent. Read AGENTS.md and relevant skills before acting. Ground claims in repository evidence.",
    },
  });
  return { harness, root };
}

async function publishApprovedRepair(run: any) {
  if (run.provider !== "github") throw new Error("PR publishing currently supports GitHub repairs only");
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is required to publish a repair PR");
  await execFileAsync("git", ["-C", run.worktreePath, "add", "-A"]);
  await execFileAsync("git", ["-C", run.worktreePath, "-c", "user.name=Pi Durable Repair", "-c", "user.email=pi-durable-repair@localhost", "commit", "-m", `fix(test): repair ${run.testName ?? run.id}`]);
  await execFileAsync("git", ["-C", run.worktreePath, "push", "origin", run.branchName]);
  const response = await fetch(`https://api.github.com/repos/${run.projectId}/pulls`, { method: "POST", headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "content-type": "application/json", "user-agent": "pi-durable-dashboard" }, body: JSON.stringify({ title: `Repair failed test ${run.testName ?? run.id}`, head: run.branchName, base: "main", body: `Automated test repair for pipeline ${run.commitSha}.\n\nCreated from an isolated Pi Durable repair worktree. Review the diff and test results before merging.` }) });
  if (!response.ok) throw new Error(`GitHub PR creation failed: HTTP ${response.status}`);
  return await response.json() as any;
}

async function conversationView(projectDir: string) {
  const { harness, root } = await openProject(projectDir);
  try {
    const watch = await root.watch(context);
    const value = watch.value;
    await watch.stop();
    return value;
  } finally {
    await harness.close(context);
  }
}

async function chat(projectDir: string, message: string, job: ChatJob) {
  job.phase = "opening"; job.message = "Opening the durable project session"; job.updatedAt = new Date().toISOString();
  const { harness, root } = await openProject(projectDir);
  try {
    job.phase = "thinking"; job.message = "Pi Durable is analyzing the request and using its tools"; job.updatedAt = new Date().toISOString();
    harness.resume();
    const submission = await root.submit({
      type: "input",
      content: message,
      requestId: `dashboard:${projectDir}:${Date.now()}`,
    }, context);
    const result = await submission.wait(context);
    job.phase = "finalizing"; job.message = "Preparing the agent response"; job.updatedAt = new Date().toISOString();
    if (result.status !== "done" || result.type !== "input") {
      throw new Error(`Agent did not finish: ${JSON.stringify(result)}`);
    }
    const answer = await root.commit((tx) => tx.entry(AssistantEntry, result.answer), context);
    const value = answer?.model?.[0] ?? answer;
    job.phase = "done"; job.message = "Response ready"; job.answer = value; job.updatedAt = new Date().toISOString();
    return value;
  } finally {
    await harness.close(context);
  }
}

function readBody(request: IncomingMessage): Promise<string> {
  return new Promise((resolveBody, reject) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 100_000) reject(new Error("Request body is too large"));
    });
    request.on("end", () => resolveBody(body));
    request.on("error", reject);
  });
}

async function audit(project: string, action: string, details: unknown) {
  await mkdir(resolve(project, ".pi"), { recursive: true });
  await appendFile(resolve(project, ".pi", "audit.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), action, details })}\n`);
}

async function json(response: ServerResponse, value: unknown, status = 200) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    if (dashboardToken && url.pathname.startsWith("/api/") && request.headers.authorization !== `Bearer ${dashboardToken}`) {
      await json(response, { error: "Dashboard authentication required" }, 401);
      return;
    }
    if (url.pathname === "/api/auth/providers" && request.method === "GET") {
      const providers = await Promise.all(supportedAuthProviders.map(async provider => ({ id: provider, authenticated: Boolean(await models.checkAuth(provider)), label: provider === "openai-codex" ? "OpenAI ChatGPT Pro" : provider === "anthropic" ? "Claude Pro / Max" : "Radius subscription" })));
      await json(response, { activeProvider: activeProviderId, providers });
      return;
    }
    if (url.pathname === "/api/auth/login" && request.method === "POST") {
      const body = JSON.parse(await readBody(request)) as { provider?: string };
      const provider = body.provider;
      if (!provider || !supportedAuthProviders.includes(provider as any)) return json(response, { error: "Unsupported sign-in provider" }, 400);
      const id = `auth:${Date.now()}:${Math.random().toString(36).slice(2)}`;
      const job: AuthJob = { id, provider, phase: "starting", message: "Starting sign-in", events: [] };
      authJobs.set(id, job);
      void models.login(provider, "oauth", {
        prompt: async (prompt: any) => new Promise<string>(resolvePrompt => { job.phase = "waiting"; job.prompt = { type: prompt.type, message: prompt.message, options: prompt.options }; job.resolvePrompt = resolvePrompt; }),
        notify: (event: any) => { job.events.push(event); job.message = event.message ?? "Continue sign-in in the opened window"; if (event.type === "auth_url") job.events.push({ type: "open", url: event.url }); },
      }).then(() => { job.phase = "complete"; job.message = "Signed in successfully"; activeProviderId = provider; }).catch(error => { job.phase = "failed"; job.error = error instanceof Error ? error.message : "Sign-in failed"; job.message = "Sign-in failed"; });
      await json(response, { jobId: id }, 202);
      return;
    }
    const authStatus = url.pathname.match(/^\/api\/auth\/status\/([^/]+)$/);
    if (authStatus && request.method === "GET") { const job = authJobs.get(decodeURIComponent(authStatus[1])); if (!job) return json(response, { error: "Sign-in session not found" }, 404); await json(response, { ...job, resolvePrompt: undefined }); return; }
    const authRespond = url.pathname.match(/^\/api\/auth\/respond\/([^/]+)$/);
    if (authRespond && request.method === "POST") { const job = authJobs.get(decodeURIComponent(authRespond[1])); if (!job?.resolvePrompt) return json(response, { error: "No sign-in prompt is waiting" }, 409); const body = JSON.parse(await readBody(request)) as { value?: string }; if (typeof body.value !== "string") return json(response, { error: "A sign-in response is required" }, 400); const resolvePrompt = job.resolvePrompt; job.resolvePrompt = undefined; job.prompt = undefined; resolvePrompt(body.value); await json(response, { accepted: true }); return; }
    if (url.pathname === "/api/projects") {
      await json(response, { projects: projects.map((path) => ({ id: path, name: path.split("/").pop(), path })) });
      return;
    }
    if (url.pathname === "/api/statistics") {
      const project = projectFor(url.searchParams.get("project"));
      const history = new TestHistory(resolve(project, ".pi", "ci-history.jsonl"));
      const testType = url.searchParams.get("testType");
      const health = url.searchParams.get("health");
      let statistics = await history.statistics();
      if (testType && testType !== "all") statistics = statistics.filter((item) => item.testType === testType);
      if (health === "passing") statistics = statistics.filter((item) => item.lastOutcome === "passed");
      if (health === "failed") statistics = statistics.filter((item) => item.lastOutcome === "failed");
      if (health === "flaky") statistics = statistics.filter((item) => item.flaky);
      const config = await loadProjectConfig(project);
      await json(response, { project, statistics, qualityGates: evaluateQualityGates(config, statistics) });
      return;
    }
    if (url.pathname === "/api/test-creation-statistics") {
      const project = projectFor(url.searchParams.get("project"));
      const history = new TestCreationHistory(resolve(project, ".pi", "test-creation-history.jsonl"));
      await json(response, { project, statistics: await history.statistics() });
      return;
    }
    if (url.pathname === "/api/coverage-statistics") {
      const project = projectFor(url.searchParams.get("project"));
      const history = new CoverageHistory(resolve(project, ".pi", "coverage-history.jsonl"));
      await json(response, { project, statistics: await history.statistics() });
      return;
    }
    const approval = url.pathname.match(/^\/api\/repairs\/([^/]+)\/approve$/);
    if (approval && request.method === "POST") {
      const project = projectFor(url.searchParams.get("project"));
      const history = new RepairHistory(resolve(project, ".pi", "repair-history.jsonl"));
      const controller = new RepairController(history);
      const run = await controller.approve(decodeURIComponent(approval[1]));
      await audit(project, "repair.approval", { repairId: run.id });
      const published = await publishApprovedRepair(run);
      const updated = await controller.advance(run.id, "pr_created", `Pull request created: ${published.html_url}`);
      await json(response, { project, repair: { ...updated, pullRequestUrl: published.html_url } });      return;
    }
    if (url.pathname === "/api/repairs") {
      const project = projectFor(url.searchParams.get("project"));
      const history = new RepairHistory(resolve(project, ".pi", "repair-history.jsonl"));
      await json(response, { project, repairs: await history.list() });
      return;
    }
    if (url.pathname === "/api/conversation") {
      const project = projectFor(url.searchParams.get("project"));
      await json(response, { project, conversation: await conversationView(project) });
      return;
    }
    if (url.pathname === "/api/artifact" && request.method === "GET") {
      const project = projectFor(url.searchParams.get("project"));
      const filePath = resolve(url.searchParams.get("path") ?? "");
      if (!filePath.startsWith(`${project}/`) || !/\.(png|jpe?g|webp)$/i.test(filePath)) return json(response, { error: "Artifact not allowed" }, 403);
      const type = /\.png$/i.test(filePath) ? "image/png" : /\.webp$/i.test(filePath) ? "image/webp" : "image/jpeg";
      response.writeHead(200, { "content-type": type, "cache-control": "no-store" });
      createReadStream(filePath).on("error", () => { if (!response.headersSent) response.writeHead(404); response.end(); }).pipe(response);
      return;
    }
    if (url.pathname === "/api/chat-status" && request.method === "GET") {
      const job = chatJobs.get(url.searchParams.get("id") ?? "");
      if (!job) return json(response, { error: "chat job not found" }, 404);
      await json(response, job);
      return;
    }
    if (url.pathname === "/api/chat" && request.method === "POST") {
      const body = JSON.parse(await readBody(request)) as { project?: string; message?: string };
      if (!body.message?.trim()) return json(response, { error: "message is required" }, 400);
      const id = `chat:${Date.now()}:${Math.random().toString(36).slice(2)}`;
      const job: ChatJob = { id, phase: "queued", message: "Queued for Pi Durable", updatedAt: new Date().toISOString() };
      chatJobs.set(id, job);
      const selectedProject = projectFor(body.project ?? null);
      await audit(selectedProject, "chat.requested", { messageLength: body.message.trim().length });
      void chat(selectedProject, body.message.trim(), job).catch((error) => {
        job.phase = "failed"; job.message = "The agent request failed"; job.error = error instanceof Error ? error.message : "Request failed"; job.updatedAt = new Date().toISOString();
      });
      await json(response, { jobId: id }, 202);
      return;
    }

    const file = url.pathname === "/" ? "/index.html" : url.pathname;
    const contents = await readFile(resolve(publicDir, `.${file}`));
    const contentType = extname(file) === ".css" ? "text/css" : extname(file) === ".js" ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8";
    response.writeHead(200, { "content-type": contentType, "cache-control": "no-store" });
    response.end(contents);
  } catch (error) {
    await json(response, { error: error instanceof Error ? error.message : "Request failed" }, 400);
  }
});

async function main() {
  server.listen(port, "127.0.0.1", () => {
    console.log(`Dashboard available at http://127.0.0.1:${port}`);
  });
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
