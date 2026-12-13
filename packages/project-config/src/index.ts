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
}

const defaults = (root: string): ProjectConfig => ({
  name: root.split("/").pop() || root,
  testCommand: "npm test",
  repairEnabled: true,
  repairAllowedPaths: ["tests/**", "test/**", "spec/**"],
  requireRepairApproval: true,
});

export async function loadProjectConfig(root: string): Promise<ProjectConfig> {
  const config = defaults(root);
  const path = resolve(root, ".pi", "project.yml");
  try { await access(path); } catch { return config; }
  const lines = (await readFile(path, "utf8")).split(/\r?\n/);
  let section = "";
  for (const raw of lines) {
    const line = raw.replace(/#.*/, "");
    if (!line.trim()) continue;
    const sectionMatch = line.match(/^([A-Za-z][\w-]*):\s*$/);
    if (sectionMatch) { section = sectionMatch[1]; continue; }
    const item = line.match(/^\s*-\s*(.+?)\s*$/);
    if (item && section === "repair") { config.repairAllowedPaths.push(item[1].replace(/^['"]|['"]$/g, "")); continue; }
    const match = line.match(/^\s*([A-Za-z][\w-]*):\s*(.*?)\s*$/);
    if (!match) continue;
    const key = match[1]; const value = match[2].replace(/^['"]|['"]$/g, "");
    if (section === "repair") {
      if (key === "enabled") config.repairEnabled = value !== "false";
      if (key === "requireApproval") config.requireRepairApproval = value !== "false";
      continue;
    }
    if (key === "name") config.name = value;
    if (key === "repository") config.repository = value;
    if (key === "testFramework") config.testFramework = value;
    if (key === "testCommand") config.testCommand = value;
    if (key === "path" && section === "report") config.reportPath = value;
    if (key === "type" && section === "report") config.reportType = value;
    if (key === "allowedPaths" && value.startsWith("[")) config.repairAllowedPaths = value.slice(1, -1).split(",").map(item => item.trim().replace(/^['"]|['"]$/g, "")).filter(Boolean);
  }
  return config;
}

export function pathIsAllowed(path: string, patterns: string[]): boolean {
  const normalized = path.replaceAll("\\", "/");
  return patterns.some(pattern => {
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("**", ".*").replaceAll("*", "[^/]*");
    return new RegExp(`^${escaped}$`).test(normalized);
  });
}
