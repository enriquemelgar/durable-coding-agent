import { createHmac, timingSafeEqual } from "node:crypto";

import type { CiProvider, PipelineEvent, PipelineStatus } from "../../ci-core/src/index.js";

function status(conclusion: unknown, action: unknown): PipelineStatus {
  if (conclusion === "success") return "passed";
  if (conclusion === "failure") return "failed";
  if (conclusion === "cancelled") return "canceled";
  if (action === "queued" || action === "in_progress") return "running";
  return "unknown";
}

export interface GitHubProviderOptions {
  defaultSecret?: string;
  secretsByRepository?: Record<string, string>;
}

export class GitHubProvider implements CiProvider {
  readonly name = "github" as const;

  constructor(private readonly options: GitHubProviderOptions = {
    defaultSecret: process.env.GITHUB_WEBHOOK_SECRET,
  }) {}

  private secretFor(body: string): string | undefined {
    let repository: string | undefined;
    try {
      const payload = JSON.parse(body) as any;
      repository = payload.repository?.full_name;
    } catch {
      return undefined;
    }
    return (repository && this.options.secretsByRepository?.[repository]) ?? this.options.defaultSecret;
  }

  async verifyWebhook(
    headers: Record<string, string | undefined>,
    body: string,
  ): Promise<boolean> {
    const webhookSecret = this.secretFor(body);
    if (!webhookSecret) return false;

    const signature = headers["x-hub-signature-256"];
    if (!signature?.startsWith("sha256=")) return false;

    const expected = createHmac("sha256", webhookSecret)
      .update(body, "utf8")
      .digest("hex");
    const received = signature.slice("sha256=".length);
    if (!/^[0-9a-f]{64}$/i.test(received)) return false;

    return timingSafeEqual(
      Buffer.from(received, "hex"),
      Buffer.from(expected, "hex"),
    );
  }

  async parseWebhook(headers: Record<string, string | undefined>, body: string): Promise<PipelineEvent | null> {
    const eventName = headers["x-github-event"];
    const payload = JSON.parse(body) as any;
    const repository = payload.repository?.full_name ?? String(payload.repository?.id ?? "unknown");
    if (eventName === "pull_request") {
      const pull = payload.pull_request;
      if (!pull) return null;
      const action = payload.action;
      const pullStatus = action === "closed" ? (pull.merged ? "passed" : "canceled") : "running";
      return { id: `github:pr:${pull.number}:${pull.updated_at ?? action}`, provider: "github", projectId: repository, projectUrl: payload.repository?.html_url, pipelineId: `pr-${pull.number}`, commitSha: pull.head?.sha, branch: pull.head?.ref, status: pullStatus, occurredAt: pull.updated_at ?? new Date().toISOString(), url: pull.html_url, raw: { ...payload, durableEvent: "pull_request" } };
    }
    if (eventName !== "workflow_run") return null;
    const run = payload.workflow_run;
    if (!run) return null;
    return { id: `github:${run.id}:${run.updated_at ?? run.status}`, provider: "github", projectId: repository, projectUrl: payload.repository?.html_url, pipelineId: String(run.id), commitSha: run.head_sha, branch: run.head_branch, status: status(run.conclusion, run.status), occurredAt: run.updated_at ?? new Date().toISOString(), url: run.html_url, raw: payload };
  }
}
