import "dotenv/config";

import { createServer } from "node:http";

import { CiWatcher, type PipelineEvent } from "../../../packages/ci-core/src/index.js";
import {
  GitHubProvider,
  GitLabProvider,
  JenkinsProvider,
} from "../../../packages/ci-providers/src/index.js";

const port = Number(process.env.PORT ?? 8787);
const agentWebhookUrl = process.env.PI_AGENT_WEBHOOK_URL;

async function notifyAgent(event: PipelineEvent) {
  console.log(JSON.stringify({ type: "pipeline_event", event }));

  if (!agentWebhookUrl) return;

  const response = await fetch(agentWebhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "pipeline_event",
      event,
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
    new GitHubProvider(),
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
