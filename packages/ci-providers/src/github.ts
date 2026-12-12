import { createHmac, timingSafeEqual } from "node:crypto";

import type { CiProvider, PipelineEvent, PipelineStatus } from "../../ci-core/src/index.js";

function status(conclusion: unknown, action: unknown): PipelineStatus {
  if (conclusion === "success") return "passed";
  if (conclusion === "failure") return "failed";
  if (conclusion === "cancelled") return "canceled";
  if (action === "queued" || action === "in_progress") return "running";
  return "unknown";
}

export class GitHubProvider implements CiProvider {
  readonly name = "github" as const;

  constructor(private readonly webhookSecret = process.env.GITHUB_WEBHOOK_SECRET) {}

  async verifyWebhook(
    headers: Record<string, string | undefined>,
    body: string,
  ): Promise<boolean> {
    if (!this.webhookSecret) return true;

    const signature = headers["x-hub-signature-256"];
    if (!signature?.startsWith("sha256=")) return false;

    const expected = createHmac("sha256", this.webhookSecret)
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
    if (headers["x-github-event"] !== "workflow_run") return null;
    const payload = JSON.parse(body) as any;
    const run = payload.workflow_run;
    if (!run) return null;

    return {
      id: `github:${run.id}:${run.updated_at ?? run.status}`,
      provider: "github",
      projectId: payload.repository?.full_name ?? String(payload.repository?.id ?? "unknown"),
      projectUrl: payload.repository?.html_url,
      pipelineId: String(run.id),
      commitSha: run.head_sha,
      branch: run.head_branch,
      status: status(run.conclusion, run.status),
      occurredAt: run.updated_at ?? new Date().toISOString(),
      url: run.html_url,
      raw: payload,
    };
  }
}
