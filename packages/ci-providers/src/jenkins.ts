import type { CiProvider, PipelineEvent, PipelineStatus } from "../../ci-core/src/index.js";

function status(value: unknown): PipelineStatus {
  if (value === "SUCCESS") return "passed";
  if (value === "FAILURE") return "failed";
  if (value === "ABORTED") return "canceled";
  if (value === "BUILDING") return "running";
  return "unknown";
}

export class JenkinsProvider implements CiProvider {
  readonly name = "jenkins" as const;

  constructor(private readonly webhookToken = process.env.JENKINS_WEBHOOK_TOKEN) {}

  async verifyWebhook(headers: Record<string, string | undefined>): Promise<boolean> {
    return !this.webhookToken || headers["x-jenkins-token"] === this.webhookToken;
  }

  async parseWebhook(_headers: Record<string, string | undefined>, body: string): Promise<PipelineEvent | null> {
    const payload = JSON.parse(body) as any;
    const build = payload.build ?? payload;
    if (build.number === undefined) return null;

    return {
      id: `jenkins:${payload.name ?? "job"}:${build.number}:${build.result ?? build.building}`,
      provider: "jenkins",
      projectId: String(payload.name ?? payload.job?.name ?? "unknown"),
      projectUrl: payload.url,
      pipelineId: String(build.number),
      commitSha: payload.scm?.commit,
      branch: payload.scm?.branch,
      status: status(build.result ?? (build.building ? "BUILDING" : undefined)),
      occurredAt: payload.timestamp
        ? new Date(payload.timestamp).toISOString()
        : new Date().toISOString(),
      url: payload.url,
      raw: payload,
    };
  }
}
