import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";

import {
  CoverageHistory,
  TestCreationHistory,
  suggestCoverage,
  validateTestCases,
  type AutomationTask,
  type RequirementSource,
  type TestCaseDraft,
  type TestCaseTarget,
} from "../../test-management-core/src/index.js";
import { DurableDomainStore } from "../../domain/src/index.js";

const execFileAsync = promisify(execFile);

type TestManagementToolOptions = {
  evidenceCorpus?: Partial<Record<"ui", string>>;
  repositoryRoot?: string;
  domainStore?: DurableDomainStore;
};

export function createTestManagementExtension(
  jira: RequirementSource,
  zephyr: TestCaseTarget,
  options: TestManagementToolOptions = {},
) {
  const getRequirement = defineTool({
    name: "get_jira_requirement",
    description: "Read a Jira issue and its acceptance criteria",
    parameters: obj({ issueKey: str() }),
    replay: "safe" as const,
    async execute(args: { issueKey: string }) {
      const requirement = await jira.getRequirement(args.issueKey);
      await options.domainStore?.append({ type: "requirement", id: requirement.externalId, source: "jira", title: requirement.title, status: "retrieved" });
      return {
        output: [{ type: "text" as const, text: JSON.stringify(requirement, null, 2) }],
      };
    },
  });

  const planTestCoverage = defineTool({
    name: "plan_test_coverage",
    description:
      "Judge each Jira-derived test case as unit, API, integration, E2E, or manual and record automation tasks. " +
      "Use exact evidence and never invent an interface.",
    parameters: obj({ issueKey: str(), draftsJson: str(), tasksJson: str() }),
    replay: "safe" as const,
    async execute(args: { issueKey: string; draftsJson: string; tasksJson: string }) {
      const requirement = await jira.getRequirement(args.issueKey);
      const drafts = JSON.parse(args.draftsJson) as TestCaseDraft[];
      const suggestions = drafts.map((draft) => suggestCoverage(requirement, draft));
      let tasks: AutomationTask[] = [];
      if (args.tasksJson.trim()) tasks = JSON.parse(args.tasksJson) as AutomationTask[];
      const now = new Date().toISOString();
      const plan = {
        id: `jira:${args.issueKey}:coverage`,
        sourceRequirementId: requirement.externalId,
        testCaseExternalIds: drafts.map((draft) => draft.externalId),
        recommendations: suggestions,
        tasks: tasks.map((task) => ({ ...task, updatedAt: task.updatedAt || now })),
        createdAt: now,
        updatedAt: now,
      };
      if (options.repositoryRoot) {
        await new CoverageHistory(`${options.repositoryRoot}/.pi/coverage-history.jsonl`).record(plan);
      }
      for (const task of plan.tasks) await options.domainStore?.append({ type: "automation_task", id: task.id, testCaseId: task.testCaseExternalIds[0], kind: task.kind, status: task.status, title: task.title });
      return { output: [{ type: "text" as const, text: JSON.stringify(plan, null, 2) }] };
    },
  });

  const publishTestCases = defineTool({
    name: "publish_zephyr_test_cases",
    description:
      "Validate grounded test-case drafts against Jira and create them in Zephyr. " +
      "Every step must include an exact evidence quote.",
    parameters: obj({
      issueKey: str(),
      draftsJson: str(),
    }),
    async execute(args: { issueKey: string; draftsJson: string }) {
      const requirement = await jira.getRequirement(args.issueKey);
      let drafts: TestCaseDraft[];

      try {
        drafts = JSON.parse(args.draftsJson) as TestCaseDraft[];
      } catch {
        return {
          output: [{ type: "text" as const, text: "Rejected: draftsJson is not valid JSON." }],
          isError: true,
        };
      }

      if (!Array.isArray(drafts)) {
        return {
          output: [{ type: "text" as const, text: "Rejected: draftsJson must be an array." }],
          isError: true,
        };
      }

      const repositoryQuotes = drafts.flatMap((draft) =>
        draft.steps
          .filter((step) => step.evidence.source === "repository")
          .map((step) => step.evidence.quote),
      );
      const verifiedRepositoryQuotes: string[] = [];
      for (const quote of repositoryQuotes) {
        if (options.repositoryRoot && await existsInRepository(options.repositoryRoot, quote)) {
          verifiedRepositoryQuotes.push(quote);
        }
      }

      const issues = validateTestCases(requirement, drafts, {
        repository: verifiedRepositoryQuotes.join("\n"),
        ui: options.evidenceCorpus?.ui,
      });
      if (issues.length > 0) {
        return {
          output: [{
            type: "text" as const,
            text: JSON.stringify({ created: [], rejected: issues }, null, 2),
          }],
          isError: true,
        };
      }

      const created = [];
      const newlyCreated = [];
      for (const draft of drafts) {
        const existing = await zephyr.findByExternalId(draft.externalId);
        if (existing) {
          created.push(existing);
        } else {
          const item = await zephyr.createTestCase(draft);
          created.push(item);
          newlyCreated.push({ draft, item });
        }
      }

      for (const item of created) await options.domainStore?.append({ type: "test_case", id: item.id, requirementId: args.issueKey, source: "zephyr", title: item.externalId, externalId: item.externalId, status: "created" });

      if (options.repositoryRoot && newlyCreated.length) {
        const history = new TestCreationHistory(`${options.repositoryRoot}/.pi/test-creation-history.jsonl`);
        await history.record(newlyCreated.map(({ draft, item }) => ({
          externalId: draft.externalId,
          testCaseId: item.id,
          folder: item.folder ?? draft.folder ?? "Uncategorized",
          sourceRequirementId: draft.sourceRequirementId,
          createdAt: new Date().toISOString(),
        })));
      }

      return {
        output: [{ type: "text" as const, text: JSON.stringify({ created }, null, 2) }],
      };
    },
  });

  return defineExtension({
    name: "test-management",
    tools: [getRequirement, planTestCoverage, publishTestCases],
  });
}

async function existsInRepository(root: string, quote: string): Promise<boolean> {
  try {
    await execFileAsync("git", ["-C", root, "grep", "-I", "-F", "-e", quote, "--"], {
      maxBuffer: 1024 * 1024,
    });
    return true;
  } catch {
    return false;
  }
}
