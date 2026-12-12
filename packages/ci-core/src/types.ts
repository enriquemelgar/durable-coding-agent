export type CiProviderName = "gitlab" | "github" | "jenkins";

export type PipelineStatus = "created" | "running" | "passed" | "failed" | "canceled" | "unknown";

export interface PipelineEvent {
  id: string;
  provider: CiProviderName;
  projectId: string;
  projectUrl?: string;
  pipelineId: string;
  commitSha?: string;
  branch?: string;
  status: PipelineStatus;
  occurredAt: string;
  url?: string;
  raw?: unknown;
}

export interface CiProvider {
  readonly name: CiProviderName;
  verifyWebhook(headers: Record<string, string | undefined>, body: string): Promise<boolean>;
  parseWebhook(headers: Record<string, string | undefined>, body: string): Promise<PipelineEvent | null>;
}
