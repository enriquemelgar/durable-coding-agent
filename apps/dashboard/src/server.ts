import "dotenv/config";

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, extname, resolve } from "node:path";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { createModels } from "@earendil-works/pi-ai";
import { openaiCodexProvider } from "@earendil-works/pi-ai/providers/openai-codex";
import { createRegistry, Harness } from "@earendil-works/pi-durable";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { openNodeSqliteStorage } from "@earendil-works/pi-durable/storage/sqlite/node";

import { TestHistory } from "../../../packages/test-analysis/src/index.js";

const context = BACKGROUND_CONTEXT;
const port = Number(process.env.DASHBOARD_PORT ?? 3000);
const publicDir = resolve(dirname(new URL(import.meta.url).pathname), "../public");
const projects = (process.env.PI_PROJECTS ?? process.env.PI_PROJECT ?? process.cwd())
  .split(",")
  .map((project) => resolve(project.trim()))
  .filter(Boolean);

function projectFor(value: string | null): string {
  const project = resolve(value ?? projects[0]);
  if (!projects.includes(project)) throw new Error("Project is not configured");
  return project;
}

async function conversationView(projectDir: string) {
  const models = createModels();
  models.setProvider(openaiCodexProvider());
  const registry = createRegistry();
  registry.install(CodingTools);
  const storage = await openNodeSqliteStorage(resolve(projectDir, ".pi", "agent.sqlite"));
  const harness = await Harness.open(
    storage,
    { models, registry, env: ({ cwd }) => new NodeExecutionEnv({ cwd: cwd ?? projectDir }) },
    context,
  );

  try {
    const root = await harness.root(context);
    const watch = await root.watch(context);
    const value = watch.value;
    await watch.stop();
    return value;
  } finally {
    await harness.close(context);
  }
}

async function json(response: import("node:http").ServerResponse, value: unknown, status = 200) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
    if (url.pathname === "/api/projects") {
      await json(response, { projects: projects.map((path) => ({ id: path, name: path.split("/").pop(), path })) });
      return;
    }

    if (url.pathname === "/api/statistics") {
      const project = projectFor(url.searchParams.get("project"));
      const history = new TestHistory(resolve(project, ".pi", "ci-history.jsonl"));
      await json(response, { project, statistics: await history.statistics() });
      return;
    }

    if (url.pathname === "/api/conversation") {
      const project = projectFor(url.searchParams.get("project"));
      await json(response, { project, conversation: await conversationView(project) });
      return;
    }

    const file = url.pathname === "/" ? "/index.html" : url.pathname;
    const contents = await readFile(resolve(publicDir, `.${file}`));
    const contentType = extname(file) === ".css" ? "text/css" : "text/html; charset=utf-8";
    response.writeHead(200, { "content-type": contentType });
    response.end(contents);
  } catch (error) {
    await json(response, { error: error instanceof Error ? error.message : "Request failed" }, 400);
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Dashboard available at http://127.0.0.1:${port}`);
});
