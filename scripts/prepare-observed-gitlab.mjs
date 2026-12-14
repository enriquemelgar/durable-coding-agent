import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { join, resolve } from "node:path";

const exec = promisify(execFile);
const projects = JSON.parse(process.env.OBSERVED_GITLAB_PROJECTS ?? "{}");
const token = process.env.GITLAB_API_TOKEN;
if (!token) throw new Error("GITLAB_API_TOKEN is required");
if (!projects || typeof projects !== "object" || Array.isArray(projects)) throw new Error("OBSERVED_GITLAB_PROJECTS must be a JSON object mapping project paths to clone URLs");

const root = resolve(process.env.OBSERVED_PROJECT_ROOT ?? ".pi/observed");
const mappings = {};
await mkdir(root, { recursive: true });
for (const [projectPath, cloneUrl] of Object.entries(projects)) {
  if (typeof cloneUrl !== "string" || !/^https?:\/\//.test(cloneUrl)) throw new Error(`Invalid clone URL for ${projectPath}`);
  const destination = join(root, projectPath);
  await mkdir(resolve(destination, ".."), { recursive: true });
  try {
    await readFile(join(destination, ".git", "HEAD"));
    await exec("git", ["-C", destination, "fetch", "--depth", "50", "origin"]);
    await exec("git", ["-C", destination, "reset", "--hard", "origin/HEAD"]);
  } catch {
    await exec("git", ["-c", `http.extraHeader=PRIVATE-TOKEN: ${token}`, "clone", "--depth", "50", cloneUrl, destination]);
  }
  mappings[projectPath] = destination;
}
await mkdir(".pi", { recursive: true });
await writeFile(".pi/observer.env", `GITLAB_PROJECT_PATHS=${JSON.stringify(JSON.stringify(mappings))}\n`);
console.log(`Prepared ${Object.keys(mappings).length} GitLab project(s)`);
