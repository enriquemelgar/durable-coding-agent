import type { CiProvider, PipelineEvent } from "./types.js";

export type PipelineEventHandler = (event: PipelineEvent) => Promise<void> | void;

export class CiWatcher {
  private readonly providers = new Map<string, CiProvider>();
  private readonly seen = new Set<string>();

  constructor(
    providers: readonly CiProvider[],
    private readonly onEvent: PipelineEventHandler,
  ) {
    for (const provider of providers) this.providers.set(provider.name, provider);
  }

  async handleWebhook(
    providerName: string,
    headers: Record<string, string | undefined>,
    body: string,
  ): Promise<{ accepted: boolean; event?: PipelineEvent }> {
    const provider = this.providers.get(providerName);
    if (!provider) return { accepted: false };
    if (!(await provider.verifyWebhook(headers, body))) return { accepted: false };

    const event = await provider.parseWebhook(headers, body);
    if (!event) return { accepted: true };
    if (this.seen.has(event.id)) return { accepted: true, event };

    this.seen.add(event.id);
    await this.onEvent(event);
    return { accepted: true, event };
  }
}
