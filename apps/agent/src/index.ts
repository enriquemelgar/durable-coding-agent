import "dotenv/config";

import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { mkdir, stat } from "node:fs/promises";
import { resolve } from "node:path";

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
import { loadProjectConfig, validateProjectConfig } from "../../../packages/project-config/src/index.js";
import { DurableDomainStore } from "../../../packages/domain/src/index.js";
import {
  createTestManagementExtension,
  JiraClient,
  ZephyrClient,
} from "../../../packages/test-management-integrations/src/index.js";

const context = BACKGROUND_CONTEXT;
const providerId = process.env.PI_PROVIDER ?? "openai-codex";
const modelId = process.env.PI_MODEL ?? (providerId === "anthropic" ? "claude-sonnet-4-5" : "gpt-5.6-luna");

function installProvider(models: ReturnType<typeof createModels>) {
  if (providerId === "anthropic") models.setProvider(anthropicProvider());
  else if (providerId === "radius") models.setProvider(radiusProvider({ gateway: process.env.RADIUS_GATEWAY }));
  else if (providerId === "openai-codex") models.setProvider(openaiCodexProvider());
  else throw new Error(`Unsupported PI_PROVIDER: ${providerId}`);
}

async function loginWithProvider(models: ReturnType<typeof createModels>) {
  const terminal = createInterface({ input, output });

  try {
    await models.login(providerId, "oauth", {
      prompt: async (request: any) => {
        if (request.type === "select") {
          const choices = request.options
            .map((option: any, index: number) => `${index + 1}. ${option.label}`)
            .join("\n");
          console.log(`${request.message}\n${choices}`);

          const answer = await terminal.question("Select an option: ");
          const selected = request.options[Number(answer) - 1];
          return selected?.id ?? answer;
        }

        return terminal.question(`${request.message}: `);
      },
      notify: (event: any) => {
        if (event.type === "auth_url") {
          console.log(`\nOpen this URL in your browser:\n${event.url}\n`);
        } else if (event.type === "info" || event.type === "progress") {
          console.log(event.message);
        } else if (event.type === "device_code") {
          console.log(`Open ${event.verificationUri} and enter ${event.userCode}`);
        }
      },
    });
  } finally {
    terminal.close();
  }
}

async function runProject(
  models: ReturnType<typeof createModels>,
  registry: ReturnType<typeof createRegistry>,
  projectPath: string,
  prompt: string,
) {
  const projectDir = resolve(projectPath);
  const projectInfo = await stat(projectDir);
  const projectConfig = await loadProjectConfig(projectDir);
  const configErrors = validateProjectConfig(projectConfig);
  if (configErrors.length) throw new Error(`Invalid .pi/project.yml: ${configErrors.join("; ")}`);

  if (!projectInfo.isDirectory()) {
    throw new Error(`Project path is not a directory: ${projectDir}`);
  }

  // Each project gets an independent durable conversation and recovery log.
  const stateDir = resolve(projectDir, ".pi");
  await mkdir(stateDir, { recursive: true });

  const storage = await openNodeSqliteStorage(
    resolve(stateDir, "agent.sqlite"),
  );

  const env = ({ cwd }: { cwd?: string }) =>
    new NodeExecutionEnv({ cwd: cwd ?? projectDir });

  const harness = await Harness.open(
    storage,
    { models, registry, env },
    context,
  );

  try {
    harness.resume();

    const root = await harness.root(context, {
      agent: {
        model: {
          provider: providerId,
          modelId,
        },
        cwd: projectDir,
        instructions:
          "You are a careful coding agent. Inspect the repository before editing. " +
          "Read AGENTS.md and the relevant files in skills/ before acting. " +
          "Use the coding tools, explain important changes, and run relevant tests. " +
          "For test cases, read Jira first, ground every step in exact evidence, and never invent UI controls. " +
          "Use plan_test_coverage after drafting cases to classify unit, API, integration, E2E, or manual coverage and record automation tasks. " +
          "Use publish_zephyr_test_cases only after validation passes. " +
          `Project configuration: framework=${projectConfig.testFramework ?? "unspecified"}, test command=${projectConfig.testCommand}, repair approval required=${projectConfig.requireRepairApproval}.`, 
      },
    });

    const submission = await root.submit(
      {
        type: "input",
        content: prompt,
        requestId: `project:${projectDir}:${Date.now()}`,
      },
      context,
    );

    const result = await submission.wait(context);

    if (result.status !== "done" || result.type !== "input") {
      throw new Error(`Agent did not finish: ${JSON.stringify(result)}`);
    }

    const answer = await root.commit(
      (tx) => tx.entry(AssistantEntry, result.answer),
      context,
    );

    console.log(JSON.stringify(answer?.model?.[0] ?? answer, null, 2));
  } finally {
    await harness.close(context);
  }
}

async function main() {
  const [projectPath = ".", ...promptParts] = process.argv.slice(2);
  const prompt =
    promptParts.join(" ") ||
    "Inspect this project and report its structure. Fix any obvious issue you find.";

  const models = createModels();
  installProvider(models);

  if (!(await models.getAuth(providerId))) {
    await loginWithProvider(models);
  }

  const registry = createRegistry();
  registry.install(CodingTools);
  registry.install(
    createTestManagementExtension(
      new JiraClient(),
      new ZephyrClient(),
      {
        repositoryRoot: resolve(projectPath),
        evidenceCorpus: {
          ui: process.env.TEST_EVIDENCE_UI,
        },
        domainStore: new DurableDomainStore(resolve(projectPath, ".pi", "domain.jsonl")),
      },
    ),
  );

  await runProject(models, registry, projectPath, prompt);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
