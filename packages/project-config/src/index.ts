import { access, readFile } from "node:fs/promises";
import { resolve } from "node:path";

export interface ProjectConfig {
  name: string;
  repository?: string;
  testFramework?: string;
  testCommand: string;
  reportType?: string;
  reportPath?: string;
  repairEnabled: boolean;
  repairAllowedPaths: string[];
  requireRepairApproval: boolean;
  maxFailureRate: number;
  maxFlakyTests: number;
}

const defaults = (root: string): ProjectConfig => ({ name: root.split("/").pop() || root, testCommand: "npm test", repairEnabled: true, repairAllowedPaths: ["tests/**", "test/**", "spec/**"], requireRepairApproval: true, maxFailureRate: 0, maxFlakyTests: 0 });

export function validateProjectConfig(config: ProjectConfig): string[] {
  const errors: string[] = [];
  if (!config.name.trim()) errors.push("name is required");
  if (!config.testCommand.trim()) errors.push("testCommand is required");
  if (!config.repairAllowedPaths.length) errors.push("repair.allowedPaths must contain at least one path");
  if (config.repairEnabled && !config.requireRepairApproval) errors.push("repair.requireApproval must remain true for safe repairs");
  if (!Number.isFinite(config.maxFailureRate) || config.maxFailureRate < 0 || config.maxFailureRate > 100) errors.push("quality.maxFailureRate must be between 0 and 100");
  if (!Number.isInteger(config.maxFlakyTests) || config.maxFlakyTests < 0) errors.push("quality.maxFlakyTests must be a non-negative integer");
  return errors;
}

export function evaluateQualityGates(config: ProjectConfig, statistics: Array<{ failurePercentage: number; flaky: boolean }>) {
  const failures = statistics.filter(item => item.failurePercentage > config.maxFailureRate);
  const flaky = statistics.filter(item => item.flaky);
  return { passed: failures.length === 0 && flaky.length <= config.maxFlakyTests, failures: failures.length, flaky: flaky.length, maxFailureRate: config.maxFailureRate, maxFlakyTests: config.maxFlakyTests };
}

export async function loadProjectConfig(root: string): Promise<ProjectConfig> {
  const config = defaults(root); const path = resolve(root, ".pi", "project.yml");
  try { await access(path); } catch { return config; }
  const lines = (await readFile(path, "utf8")).split(/\r?\n/); let section = "";
  for (const raw of lines) {
    const line = raw.replace(/#.*/, ""); if (!line.trim()) continue;
    const sectionMatch = line.match(/^([A-Za-z][\w-]*):\s*$/); if (sectionMatch) { section = sectionMatch[1]; continue; }
    const item = line.match(/^\s*-\s*(.+?)\s*$/); if (item && section === "repair") { config.repairAllowedPaths.push(item[1].replace(/^['"]|['"]$/g, "")); continue; }
    const match = line.match(/^\s*([A-Za-z][\w-]*):\s*(.*?)\s*$/); if (!match) continue;
    const key = match[1]; const value = match[2].replace(/^['"]|['"]$/g, "");
    if (section === "repair") { if (key === "enabled") config.repairEnabled = value !== "false"; if (key === "requireApproval") config.requireRepairApproval = value !== "false"; if (key === "maxFailureRate") config.maxFailureRate = Number(value); if (key === "maxFlakyTests") config.maxFlakyTests = Number(value); continue; }
    if (key === "name") config.name = value; if (key === "repository") config.repository = value; if (key === "testFramework") config.testFramework = value; if (key === "testCommand") config.testCommand = value; if (key === "path" && section === "report") config.reportPath = value; if (key === "type" && section === "report") config.reportType = value; if (key === "allowedPaths" && value.startsWith("[")) config.repairAllowedPaths = value.slice(1, -1).split(",").map(item => item.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
  }
  return config;
}

export function pathIsAllowed(path: string, patterns: string[]): boolean {
  const normalized = path.replaceAll("\\", "/");
  return patterns.some(pattern => { const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("**", ".*").replaceAll("*", "[^/]*"); return new RegExp(`^${escaped}$`).test(normalized); });
}
