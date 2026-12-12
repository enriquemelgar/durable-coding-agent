import type {
  CreatedTestCase,
  TestCaseDraft,
  TestCaseTarget,
} from "../../test-management-core/src/index.js";

export class ZephyrClient implements TestCaseTarget {
  constructor(
    private readonly baseUrl = process.env.ZEPHYR_BASE_URL,
    private readonly apiToken = process.env.ZEPHYR_API_TOKEN,
    private readonly projectKey = process.env.ZEPHYR_PROJECT_KEY,
  ) {}

  async findByExternalId(externalId: string): Promise<CreatedTestCase | null> {
    // The exact search endpoint differs between Zephyr Scale and Zephyr Essential.
    // Configure ZEPHYR_SEARCH_PATH for the selected Zephyr product.
    const path = process.env.ZEPHYR_SEARCH_PATH;
    if (!path) return null;
    const response = await this.request(`${path}?externalId=${encodeURIComponent(externalId)}`);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Zephyr search failed with HTTP ${response.status}`);
    const data = await response.json() as any;
    const item = Array.isArray(data) ? data[0] : data?.values?.[0] ?? data;
    return item?.id ? { id: String(item.id), url: item.url, externalId } : null;
  }

  async createTestCase(testCase: TestCaseDraft): Promise<CreatedTestCase> {
    if (!this.baseUrl || !this.apiToken || !this.projectKey) {
      throw new Error("ZEPHYR_BASE_URL, ZEPHYR_API_TOKEN, and ZEPHYR_PROJECT_KEY are required");
    }

    const path = process.env.ZEPHYR_CREATE_PATH ?? "/testcases";
    const response = await this.request(path, {
      method: "POST",
      body: JSON.stringify({
        projectKey: this.projectKey,
        name: testCase.title,
        objective: testCase.objective,
        precondition: testCase.preconditions.join("\n"),
        testScript: {
          type: "STEP_BY_STEP",
          steps: testCase.steps.map((step) => ({
            description: step.action,
            expectedResult: step.expectedResult,
          })),
        },
          externalId: testCase.externalId,
        folder: testCase.folder,
      }),
    });

    if (!response.ok) throw new Error(`Zephyr create failed with HTTP ${response.status}`);
    const created = await response.json() as any;
    return {
      id: String(created.id ?? created.key),
      url: created.url,
      externalId: testCase.externalId,
      folder: testCase.folder ?? created.folder?.name ?? created.folder,
    };
  }

  private async request(path: string, init: RequestInit = {}) {
    if (!this.baseUrl || !this.apiToken) {
      throw new Error("ZEPHYR_BASE_URL and ZEPHYR_API_TOKEN are required");
    }

    return fetch(`${this.baseUrl.replace(/\/$/, "")}/${path.replace(/^\//, "")}`, {
      ...init,
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        authorization: `Bearer ${this.apiToken}`,
        ...init.headers,
      },
    });
  }
}
