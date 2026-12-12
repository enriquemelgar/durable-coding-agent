import type { Requirement, RequirementSource } from "../../test-management-core/src/index.js";

export class JiraClient implements RequirementSource {
  constructor(
    private readonly baseUrl = process.env.JIRA_BASE_URL,
    private readonly email = process.env.JIRA_EMAIL,
    private readonly apiToken = process.env.JIRA_API_TOKEN,
  ) {}

  async getRequirement(issueKey: string): Promise<Requirement> {
    if (!this.baseUrl || !this.email || !this.apiToken) {
      throw new Error("JIRA_BASE_URL, JIRA_EMAIL, and JIRA_API_TOKEN are required");
    }

    const acceptanceField = process.env.JIRA_ACCEPTANCE_CRITERIA_FIELD;
    const fields = ["summary", "description", "issuetype", "project", acceptanceField].filter(Boolean).join(",");
    const response = await fetch(
      `${this.baseUrl.replace(/\/$/, "")}/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=${encodeURIComponent(fields)}`,
      {
        headers: {
          accept: "application/json",
          authorization: `Basic ${Buffer.from(`${this.email}:${this.apiToken}`).toString("base64")}`,
        },
      },
    );

    if (!response.ok) {
      throw new Error(`Jira request failed with HTTP ${response.status}`);
    }

    const issue = await response.json() as any;
    const description = toText(issue.fields?.description);
    const customAcceptanceCriteria = acceptanceField
      ? toText(issue.fields?.[acceptanceField])
      : "";
    const acceptanceCriteria = customAcceptanceCriteria
      ? extractList(customAcceptanceCriteria)
      : extractAcceptanceCriteria(description);

    return {
      externalId: issue.key ?? issueKey,
      title: issue.fields?.summary ?? issueKey,
      description,
      acceptanceCriteria,
      sourceUrl: `${this.baseUrl.replace(/\/$/, "")}/browse/${issue.key ?? issueKey}`,
    };
  }
}

function toText(value: any): string {
  if (typeof value === "string") return value;
  if (!value) return "";
  if (Array.isArray(value)) return value.map(toText).join(" ");
  if (typeof value === "object") {
    return [value.text, ...(value.content ?? [])].filter(Boolean).map(toText).join(" ");
  }
  return String(value);
}

function extractList(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*]\s*/, "").trim())
    .filter(Boolean);
}

function extractAcceptanceCriteria(description: string): string[] {
  const lines = description
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*[-*]\s*/, "").trim())
    .filter(Boolean);

  const start = lines.findIndex((line) => /acceptance criteria|acceptance tests/i.test(line));
  if (start < 0) return [];

  return lines.slice(start + 1).filter((line) => !/^\w[^:]{0,40}:$/.test(line));
}
