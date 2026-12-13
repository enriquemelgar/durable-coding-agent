import { createHash } from "node:crypto";
import type { PipelineEvidence, TestExecutionRecord, TestOutcome } from "./types.js";

export function parsePipelineEvidence(
  evidence: PipelineEvidence,
): TestExecutionRecord[] {
  const testType = evidence.testType ?? inferTestType(evidence);
  const parsed = testType === "ansible"
    ? parseAnsible(evidence)
    : testType === "locust" || testType === "jmeter"
      ? parseLoadTest(evidence)
      : evidence.source === "playwright-json"
        ? parsePlaywrightJson(evidence)
        : evidence.source === "junit"
          ? parseJunit(evidence)
          : parseText(evidence);

  return parsed.map((item, index) => {
    const normalized = normalizeError(item.errorMessage ?? item.testName);
    const fingerprint = createHash("sha256")
      .update(`${testType}\n${item.testName}\n${normalized}`)
      .digest("hex")
      .slice(0, 20);

    return {
      id: `${evidence.provider}:${evidence.pipelineId}:${fingerprint}:${index}`,
      fingerprint,
      testName: item.testName,
      testType,
      outcome: item.outcome,
      errorMessage: item.errorMessage,
      evidence: {
        ...evidence,
        text: boundEvidence(evidence.text),
      },
      recordedAt: evidence.occurredAt,
    };
  });
}

type Parsed = { testName: string; outcome: TestOutcome; errorMessage?: string };

function parsePlaywrightJson(evidence: PipelineEvidence): Parsed[] {
  let report: any;
  try {
    report = JSON.parse(evidence.text);
  } catch {
    return parseText(evidence);
  }

  const results: Parsed[] = [];
  const visitSuite = (suite: any, parents: string[] = []) => {
    for (const spec of suite.specs ?? []) {
      const testName = [...parents, suite.title, spec.title].filter(Boolean).join(" › ");
      for (const test of spec.tests ?? []) {
        const last = test.results?.[test.results.length - 1];
        const outcome: TestOutcome = last?.status === "passed"
          ? "passed"
          : last?.status === "skipped"
            ? "skipped"
            : "failed";
        const errorMessage = last?.error?.message ?? last?.errors?.[0]?.message;
        results.push({ testName, outcome, errorMessage });
      }
    }
    for (const child of suite.suites ?? []) visitSuite(child, [...parents, suite.title].filter(Boolean));
  };

  for (const suite of report.suites ?? []) visitSuite(suite);
  return results.length ? results : parseText(evidence);
}

function parseJunit(evidence: PipelineEvidence): Parsed[] {
  const results: Parsed[] = [];
  const testcasePattern = /<testcase\b([^>]*)>([\s\S]*?)<\/testcase>/gi;
  let match: RegExpExecArray | null;

  while ((match = testcasePattern.exec(evidence.text)) !== null) {
    const attributes = match[1];
    const body = match[2];
    const name = attributes.match(/\bname="([^"]*)"/)?.[1] ?? "unknown test";
    const failure = body.match(/<(failure|error)\b[^>]*>([\s\S]*?)<\/(failure|error)>/i);
    const skipped = /<skipped\b/i.test(body);
    results.push({
      testName: name,
      outcome: skipped ? "skipped" : failure ? "failed" : "passed",
      errorMessage: failure ? stripXml(failure[2]) : undefined,
    });
  }

  return results.length ? results : parseText(evidence);
}

function parseText(evidence: PipelineEvidence): Parsed[] {
  const lines = evidence.text.split(/\r?\n/);
  const results: Parsed[] = [];
  let currentTest = "unknown Playwright test";

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const test = line.match(/(?:›|✘|✗|FAIL)\s+(.+)/i);
    if (test) currentTest = test[1].trim();

    if (/test failed|error:|timeout of \d+ms exceeded|expect\(.+\)\./i.test(line)) {
      const excerpt = lines.slice(Math.max(0, index - 2), Math.min(lines.length, index + 5)).join("\n");
      results.push({
        testName: currentTest,
        outcome: "failed",
        errorMessage: excerpt.trim(),
      });
    }
  }

  return results.length
    ? results
    : [{ testName: "pipeline failure", outcome: "failed", errorMessage: boundEvidence(evidence.text) }];
}

function inferTestType(evidence: PipelineEvidence) {
  const value = `${evidence.artifactName ?? ""} ${evidence.text}`.toLowerCase();
  if (value.includes("ansible") || value.includes("fatal: [")) return "ansible" as const;
  if (value.includes("cypress")) return "cypress" as const;
  if (value.includes("bruno")) return "bruno" as const;
  if (value.includes("rest-assured") || value.includes("restassured")) return "rest-assured" as const;
  if (value.includes("locust")) return "locust" as const;
  if (value.includes("jmeter") || value.includes("jtl")) return "jmeter" as const;
  if (value.includes("playwright")) return "playwright" as const;
  return "unknown" as const;
}

function parseAnsible(evidence: PipelineEvidence): Parsed[] {
  const results: Parsed[] = [];
  for (const line of evidence.text.split(/\r?\n/)) {
    const failed = line.match(/fatal: \[[^\]]+\]: FAILED!.*?(?:msg[=:] ?)?(.*)$/i);
    if (failed) results.push({ testName: "ansible task", outcome: "failed", errorMessage: failed[1].trim() || line.trim() });
  }
  return results.length ? results : parseText(evidence);
}

function parseLoadTest(evidence: PipelineEvidence): Parsed[] {
  const rows = evidence.text.split(/\r?\n/).filter(Boolean);
  const failed = rows.filter((row) => /(?:false|failure|failed|error)/i.test(row));
  return failed.length
    ? failed.map((row, index) => ({ testName: `load test sample ${index + 1}`, outcome: "failed" as const, errorMessage: row }))
    : [{ testName: "load test", outcome: "passed", errorMessage: undefined }];
}

function normalizeError(value: string): string {
  return value
    .replace(/https?:\/\/\S+/g, "<url>")
    .replace(/[A-Za-z]:?[/\\][\w./\\-]+/g, "<path>")
    .replace(/\b\d+(?:\.\d+)?ms\b/g, "<duration>")
    .replace(/\bline \d+\b/gi, "line <number>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 2000);
}

function boundEvidence(value: string): string {
  return value.length > 12_000 ? `${value.slice(0, 12_000)}\n[truncated]` : value;
}

function stripXml(value: string): string {
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}
