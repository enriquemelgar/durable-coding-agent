type Project = { id: string; name: string };
type Statistics = { testName: string; testType: string; fingerprint: string; totalRuns: number; failedRuns: number; passedRuns: number; lastOutcome: string; flaky: boolean; lastSeen: string; recentEvidence?: Array<{ text?: string }> };
type ChatJob = { id?: string; phase: string; message: string; error?: string };

const $ = <T extends HTMLElement>(selector: string) => document.querySelector(selector) as T;
const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" }[c] ?? c));
const textFrom = (content: unknown) => Array.isArray(content) ? content.filter((item: any) => item?.type === "text").map((item: any) => item.text).join("") : typeof content === "string" ? content : "";

class DashboardApi {
  async get<T>(path: string): Promise<T> { const response = await fetch(path); const data = await response.json() as any; if (!response.ok) throw new Error(data.error ?? "Request failed"); return data as T; }
  async post<T>(path: string, body: unknown): Promise<T> { const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const data = await response.json() as any; if (!response.ok) throw new Error(data.error ?? "Request failed"); return data as T; }
}

class DashboardViewModel {
  project = ""; testType = "all"; health = "all"; projects: Project[] = []; statistics: Statistics[] = []; qualityGates: any = {}; creation: any[] = []; coverage: any = {}; repairs: any[] = []; conversation: any[] = [];
  constructor(readonly api: DashboardApi) {}
  query() { return `?project=${encodeURIComponent(this.project)}&testType=${encodeURIComponent(this.testType)}&health=${encodeURIComponent(this.health)}`; }
  async loadProjects() { const data = await this.api.get<{ projects: Project[] }>("/api/projects"); this.projects = data.projects; this.project = this.projects[0]?.id ?? ""; await this.refresh(); }
  async refresh() {
    if (!this.project) return;
    const query = this.query();
    const [stats, creation, coverage, repairs, conversation] = await Promise.all([
      this.api.get<{ statistics: Statistics[]; qualityGates: any }>(`/api/statistics${query}`),
      this.api.get<{ statistics: any[] }>(`/api/test-creation-statistics${query}`),
      this.api.get<{ statistics: any }>(`/api/coverage-statistics${query}`),
      this.api.get<{ repairs: any[] }>(`/api/repairs${query}`),
      this.api.get<{ conversation: { entries: any[] } }>(`/api/conversation${query}`),
    ]);
    this.statistics = stats.statistics; this.qualityGates = stats.qualityGates; this.creation = creation.statistics; this.coverage = coverage.statistics; this.repairs = repairs.repairs; this.conversation = conversation.conversation?.entries ?? [];
  }
}

const Components = {
  cards(items: Array<[string, string | number]>) { return items.map(([label, value]) => `<article class="rounded-xl border border-slate-700 bg-slate-800 p-5 shadow-lg"><span class="text-xs uppercase tracking-wider text-slate-400">${esc(label)}</span><strong class="mt-2 block text-3xl text-cyan-300">${esc(value)}</strong></article>`).join(""); },
  failureInfo(stat: Statistics) { let report: any = {}; try { report = JSON.parse(stat.recentEvidence?.at(-1)?.text ?? "{}"); } catch {} const found: any[] = []; const walk = (value: any) => { if (!value || typeof value !== "object") return; if (value.error?.message || value.errorLocation || value.location) found.push(value); Object.values(value).forEach(walk); }; walk(report); const item = found[0] ?? {}; const location = item.errorLocation || item.location || {}; return { error: String(item.error?.message || item.message || stat.recentEvidence?.at(-1)?.text || "No error message captured").replace(/\s+/g, " ").slice(0, 280), line: location.line ? `${location.file ?? ""}:${location.line}:${location.column ?? ""}` : "line unavailable" }; },
  failures(stats: Statistics[]) { if (!stats.length) return `<div class="py-10 text-center text-slate-400">No test history yet.</div>`; return `<div class="overflow-auto"><table class="w-full text-left text-sm"><thead class="text-xs uppercase tracking-wider text-slate-400"><tr><th class="p-3">Test</th><th class="p-3">Error</th><th class="p-3">Health</th><th class="p-3">Runs</th></tr></thead><tbody>${stats.map(stat => { const info = Components.failureInfo(stat); const runs = (stat as any).runs ?? []; return `<tr class="border-t border-slate-700"><td class="p-3"><details><summary class="cursor-pointer"><strong>${esc(stat.testName)}</strong><small class="block font-mono text-xs text-slate-500">${esc(stat.testType)} · ${esc(stat.fingerprint)}</small></summary><div class="mt-3 min-w-[560px] rounded-lg border border-slate-700 bg-slate-950 p-3"><p class="mb-2 text-xs font-bold uppercase tracking-wider text-cyan-300">Pipeline history</p>${runs.length ? runs.slice().reverse().map((run: any) => `<div class="flex items-center gap-3 border-b border-slate-800 py-2 text-xs last:border-0"><span class="h-2 w-2 rounded-full ${run.outcome === 'passed' ? 'bg-emerald-300' : run.outcome === 'failed' ? 'bg-rose-300' : 'bg-amber-300'}"></span><b>${esc(run.outcome)}</b><span class="text-slate-400">${run.local ? 'LOCAL' : 'PIPELINE'}</span><code class="text-cyan-300">${esc(run.pipelineId)}</code><time class="ml-auto text-slate-500">${esc(new Date(run.recordedAt).toLocaleString())}</time></div>`).join('') : '<span class="text-slate-400">No individual pipeline runs recorded.</span>'}</div></details></td><td class="max-w-sm p-3"><span class="block truncate text-slate-200" title="${esc(info.error)}">${esc(info.error)}</span><small class="text-cyan-300">${esc(info.line)}</small></td><td class="p-3 font-semibold ${stat.flaky ? "text-amber-300" : stat.lastOutcome === "passed" ? "text-emerald-300" : "text-rose-300"}">${stat.flaky ? "FLAKY" : esc(stat.lastOutcome.toUpperCase())}</td><td class="p-3 text-slate-300">${stat.failedRuns} failed / ${stat.passedRuns} passed</td></tr>`; }).join("")}</tbody></table></div>`; },
  conversation(entries: any[]) { if (!entries.length) return `<div class="py-10 text-center text-slate-400">No conversation entries yet.</div>`; return entries.slice(-30).map(entry => { const model = entry.model?.[0] ?? {}; const role = model.role ?? (entry.kind === "pi.user" ? "user" : "step"); const text = textFrom(model.content); if (role === "user") return `<div class="mb-3 rounded-lg border-r-4 border-cyan-300 bg-slate-700 p-3"><b class="mb-1 block text-xs text-cyan-300">YOU</b>${esc(text || model.content || "Request")}</div>`; if (role === "assistant" && text) return `<div class="mb-3 rounded-lg border-l-4 border-emerald-300 bg-slate-900 p-3"><b class="mb-1 block text-xs text-emerald-300">PI DURABLE</b>${esc(text)}</div>`; return `<details class="mb-2 rounded-lg border border-slate-700 bg-slate-900 p-3"><summary class="cursor-pointer text-slate-300">${esc(entry.kind || "Conversation event")}</summary><pre class="mt-2 whitespace-pre-wrap text-xs text-slate-400">${esc(JSON.stringify(entry, null, 2))}</pre></details>`; }).join(""); },
  repairs(runs: any[]) { return runs.length ? runs.map(run => `<button data-repair-id="${esc(run.id)}" class="repair-card w-full rounded-lg border border-slate-700 bg-slate-900 p-4 text-left hover:border-cyan-300"><div class="flex justify-between gap-3"><strong>${esc(run.testName || run.id)}</strong><span class="text-xs uppercase text-cyan-300">${esc(run.phase.replaceAll("_", " "))}</span></div><div class="my-3 h-1.5 overflow-hidden rounded bg-slate-700"><i class="block h-full bg-cyan-300" style="width:${run.phase === "pr_created" ? 100 : 55}%"></i></div><p class="text-sm text-slate-300">${esc(run.phaseMessage || "Working on repair")}</p></button>`).join("") : `<div class="py-10 text-center text-slate-400">No repair runs yet.</div>`; },
};

class DashboardView {
  constructor(private readonly vm: DashboardViewModel) {}
  bind() {
    const project = $("#project") as HTMLSelectElement; const testType = $("#test-type") as HTMLSelectElement;
    project.addEventListener("change", async () => { this.vm.project = project.value; await this.vm.refresh(); this.render(); }); testType.addEventListener("change", async () => { this.vm.testType = testType.value; await this.vm.refresh(); this.render(); });
    document.querySelectorAll<HTMLInputElement>('input[name="health"]').forEach((input: HTMLInputElement) => input.addEventListener("change", async () => { this.vm.health = input.value; await this.vm.refresh(); this.render(); }));
    $("#refresh").addEventListener("click", async () => { await this.vm.refresh(); this.render(); }); $("#refresh-repairs").addEventListener("click", async () => { await this.vm.refresh(); this.render(); });
    document.querySelectorAll<HTMLElement>(".tab").forEach((tab: HTMLElement) => tab.addEventListener("click", () => { document.querySelectorAll(".tab").forEach(item => item.classList.remove("active")); tab.classList.add("active"); document.querySelectorAll(".view").forEach(item => item.classList.add("hidden")); $(`#${tab.dataset.view}-view`).classList.remove("hidden"); }));
    $("#chat-form").addEventListener("submit", (event: Event) => this.chat(event));
    $("#sign-in").addEventListener("click", () => this.openAuth());
    $("#auth-close").addEventListener("click", () => ($("#auth-dialog") as HTMLDialogElement).close());
  }
  render() { const project = $("#project") as HTMLSelectElement; project.innerHTML = this.vm.projects.map(item => `<option value="${esc(item.id)}">${esc(item.name)}</option>`).join(""); project.value = this.vm.project; $("#cards").innerHTML = Components.cards([["Tracked tests", this.vm.statistics.length], ["Recorded runs", this.vm.statistics.reduce((sum, item) => sum + item.totalRuns, 0)], ["Failures", this.vm.statistics.reduce((sum, item) => sum + item.failedRuns, 0)], ["Quality gate", this.vm.qualityGates.passed ? "PASS" : "BLOCK"]]); $("#failures").innerHTML = Components.failures(this.vm.statistics); $("#creation-stats").innerHTML = `<pre class="whitespace-pre-wrap text-slate-300">${esc(JSON.stringify(this.vm.creation, null, 2))}</pre>`; $("#coverage-stats").innerHTML = `<pre class="whitespace-pre-wrap text-slate-300">${esc(JSON.stringify(this.vm.coverage, null, 2))}</pre>`; $("#repairs").innerHTML = Components.repairs(this.vm.repairs); $("#repairs").querySelectorAll<HTMLElement>(".repair-card").forEach(card => card.addEventListener("click", () => { const run = this.vm.repairs.find(item => item.id === card.dataset.repairId); if (run) $("#repair-detail").innerHTML = `<span class="text-xs uppercase text-cyan-300">${esc(run.phase.replaceAll("_", " "))}</span><h3 class="mt-3 text-lg font-semibold text-slate-200">${esc(run.testName || run.id)}</h3><h4 class="mt-5 text-xs font-bold uppercase tracking-wider text-cyan-300">Evidence</h4><pre class="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-950 p-3 text-xs">${esc(run.diagnostic?.failureEvidence || "No failure evidence captured.")}</pre><h4 class="mt-5 text-xs font-bold uppercase tracking-wider text-cyan-300">Proposed fix</h4><p class="mt-2 text-slate-300">${esc(run.diagnostic?.proposedFix || run.explanation || "No proposed fix yet.")}</p>`; })); $("#conversation").innerHTML = Components.conversation(this.vm.conversation); }
  async openAuth() {
    const dialog = $("#auth-dialog") as HTMLDialogElement; dialog.showModal();
    const data = await this.vm.api.get<{ providers: Array<{ id: string; label: string; authenticated: boolean }> }>("/api/auth/providers");
    $("#auth-providers").innerHTML = data.providers.map(provider => `<button data-provider="${esc(provider.id)}" class="rounded-lg border border-slate-700 bg-slate-800 p-4 text-left hover:border-cyan-300"><strong>${esc(provider.label)}</strong><span class="mt-1 block text-xs ${provider.authenticated ? "text-emerald-300" : "text-slate-400"}">${provider.authenticated ? "Signed in" : "Sign in with subscription"}</span></button>`).join("");
    $("#auth-providers").querySelectorAll<HTMLButtonElement>("button").forEach(button => button.addEventListener("click", async () => {
      // Open synchronously from the user gesture; OAuth redirects are delivered later.
      const authWindow = window.open("about:blank", "pi-provider-auth", "popup,width=900,height=700");
      if (!authWindow) $("#auth-status").textContent = "Popup blocked. Allow popups for this dashboard and choose the provider again.";
      const result = await this.vm.api.post<{ jobId: string }>("/api/auth/login", { provider: button.dataset.provider });
      $("#auth-status").textContent = "Waiting for the provider sign-in flow…";
      let renderedPrompt = "";
      for (;;) {
        const job = await this.vm.api.get<any>(`/api/auth/status/${encodeURIComponent(result.jobId)}`);
        const open = job.events?.find((event: any) => event.type === "open");
        if (open?.url && authWindow && !authWindow.closed) authWindow.location.href = open.url;
        if (job.prompt) {
          const promptKey = JSON.stringify(job.prompt);
          if (promptKey !== renderedPrompt) {
            renderedPrompt = promptKey;
            const options = job.prompt.type === "select" ? `<select id="auth-value" class="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-3">${(job.prompt.options ?? []).map((option: any) => `<option value="${esc(option.id)}">${esc(option.label)}</option>`).join("")}</select>` : `<input id="auth-value" class="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 p-3" type="${job.prompt.type === "secret" ? "password" : "text"}">`;
            $("#auth-prompt").innerHTML = `<label class="block text-sm text-slate-300">${esc(job.prompt.message)}${options}</label><button id="auth-submit" class="mt-3 rounded-lg bg-blue-600 px-4 py-2">Continue</button>`;
            $("#auth-submit").addEventListener("click", async () => { const value = ($("#auth-value") as HTMLInputElement | HTMLSelectElement).value; await this.vm.api.post(`/api/auth/respond/${encodeURIComponent(result.jobId)}`, { value }); $("#auth-prompt").textContent = "Response submitted…"; }, { once: true });
          }
        }
        $("#auth-status").textContent = job.message;
        if (job.phase === "complete" || job.phase === "failed") { if (authWindow && !authWindow.closed && job.phase === "complete") authWindow.close(); if (job.error) $("#auth-status").textContent = job.error; break; }
        await new Promise(resolve => setTimeout(resolve, 700));
      }
    }));
  }
  async chat(event: Event) { event.preventDefault(); const field = $("#chat-message") as HTMLTextAreaElement; if (!field.value.trim()) return; const result = await this.vm.api.post<{ jobId: string }>("/api/chat", { project: this.vm.project, message: field.value.trim() }); field.value = ""; let job: ChatJob; do { await new Promise(resolve => setTimeout(resolve, 700)); job = await this.vm.api.get<ChatJob>(`/api/chat-status?id=${encodeURIComponent(result.jobId)}`); } while (!["done", "failed"].includes(job.phase)); await this.vm.refresh(); this.render(); }
}

const vm = new DashboardViewModel(new DashboardApi());
const view = new DashboardView(vm);
view.bind();
vm.loadProjects().then(() => view.render()).catch(error => { $("#failures").textContent = error.message; });
