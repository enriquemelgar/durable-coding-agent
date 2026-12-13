import { timingSafeEqual } from "node:crypto";
import type { CiProvider, PipelineEvent, PipelineStatus } from "../../ci-core/src/index.js";

function status(value: unknown): PipelineStatus {
  if (value === "success") return "passed";
  if (value === "failed") return "failed";
  if (value === "canceled" || value === "cancelled") return "canceled";
  if (value === "running" || value === "pending") return "running";
  if (value === "created") return "created";
  return "unknown";
}

export class GitLabProvider implements CiProvider {
  readonly name = "gitlab" as const;

  constructor(private readonly webhookToken = process.env.GITLAB_WEBHOOK_TOKEN) {}

  async verifyWebhook(headers: Record<string, string | undefined>): Promise<boolean> {
    if (!this.webhookToken) return false;
    const received = headers["x-gitlab-token"];
    if (!received) return false;
    const expected = Buffer.from(this.webhookToken, "utf8");
    const actual = Buffer.from(received, "utf8");
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }

  async parseWebhook(_headers: Record<string, string | undefined>, body: string): Promise<PipelineEvent | null> {
    const payload = JSON.parse(body) as any;
    if (payload.object_kind !== "pipeline" || !payload.object_attributes) return null;

    const pipeline = payload.object_attributes;
    const project = payload.project ?? {};
    return {
      id: `gitlab:${project.id ?? project.path_with_namespace}:${pipeline.id}:${pipeline.status}`,
      provider: "gitlab",
      projectId: String(project.id ?? project.path_with_namespace ?? "unknown"),
      projectUrl: project.web_url,
      pipelineId: String(pipeline.id),
      commitSha: pipeline.sha,
      branch: pipeline.ref,
      status: status(pipeline.status),
      occurredAt: pipeline.finished_at ?? pipeline.updated_at ?? new Date().toISOString(),
      url: pipeline.url ?? project.web_url,
      raw: payload,
    };
  }
}
