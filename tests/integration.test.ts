import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHmac } from "node:crypto";
import { GitHubProvider } from "../packages/ci-providers/src/github.js";
import { GitLabProvider } from "../packages/ci-providers/src/gitlab.js";
import { DurableDomainStore } from "../packages/domain/src/index.js";
import { loadProjectConfig, validateProjectConfig } from "../packages/project-config/src/index.js";

test("GitHub webhook parsing accepts valid signatures and check suites", async () => {
  const secret = "test-secret";
  const body = JSON.stringify({ repository: { full_name: "org/repo", html_url: "https://github.com/org/repo" }, check_suite: { id: 42, status: "completed", conclusion: "success", head_sha: "abc", updated_at: "2026-01-01T00:00:00Z", pull_requests: [{ number: 7 }] } });
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const provider = new GitHubProvider({ secretsByRepository: { "org/repo": secret } });
  assert.equal(await provider.verifyWebhook({ "x-hub-signature-256": signature }, body), true);
  const event = await provider.parseWebhook({ "x-github-event": "check_suite" }, body);
  assert.equal(event?.status, "passed");
  assert.equal((event?.raw as any).pullRequestNumber, 7);
});

test("GitLab pipeline webhooks use constant-time token verification", async () => {
  const provider = new GitLabProvider("gitlab-secret");
  const body = JSON.stringify({ object_kind: "pipeline", project: { id: 12, path_with_namespace: "group/repo", web_url: "https://gitlab.example/group/repo" }, object_attributes: { id: 9, status: "success", sha: "abc", ref: "main", finished_at: "2026-01-01T00:00:00Z" } });
  assert.equal(await provider.verifyWebhook({ "x-gitlab-token": "wrong" }), false);
  assert.equal(await provider.verifyWebhook({ "x-gitlab-token": "gitlab-secret" }), true);
  const event = await provider.parseWebhook({}, body);
  assert.equal(event?.provider, "gitlab");
  assert.equal(event?.status, "passed");
});

test("domain events are idempotent by type and id", async () => {
  const root = await mkdtemp(join(tmpdir(), "sdet-domain-"));
  try {
    const store = new DurableDomainStore(join(root, "domain.jsonl"));
    const event = { type: "execution" as const, id: "execution-1", provider: "github", pipelineId: "1", status: "passed", occurredAt: "2026-01-01T00:00:00Z" };
    await Promise.all([store.append(event), store.append(event)]);
    const lines = (await readFile(join(root, "domain.jsonl"), "utf8")).trim().split("\n");
    assert.equal(lines.length, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("project configuration rejects unsafe repair settings", async () => {
  const root = await mkdtemp(join(tmpdir(), "sdet-config-"));
  try {
    const config = await loadProjectConfig(root);
    config.repairEnabled = true;
    config.requireRepairApproval = false;
    assert.match(validateProjectConfig(config).join("\n"), /requireApproval/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
