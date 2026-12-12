import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import { obj, str } from "@earendil-works/pi-schema";

import {
  validateTestCases,
  type RequirementSource,
  type TestCaseDraft,
  type TestCaseTarget,
} from "../../test-management-core/src/index.js";

const execFileAsync = promisify(execFile);

type TestManagementToolOptions = {
  evidenceCorpus?: Partial<Record<"ui", string>>;
  repositoryRoot?: string;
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
      return {
        output: [{ type: "text" as const, text: JSON.stringify(requirement, null, 2) }],
      };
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
      for (const draft of drafts) {
        const existing = await zephyr.findByExternalId(draft.externalId);
        created.push(existing ?? await zephyr.createTestCase(draft));
      }

      return {
        output: [{ type: "text" as const, text: JSON.stringify({ created }, null, 2) }],
      };
    },
  });

  return defineExtension({
    name: "test-management",
    tools: [getRequirement, publishTestCases],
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
