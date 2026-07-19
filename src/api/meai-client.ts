import type {
  ApiResponse,
  ApiToken,
  KeyData,
  PaginatedTokens,
  UserData,
  CreateTokenPayload,
  UpdateTokenPayload,
} from "./meai-types.js";

export interface MeAIClientConfig {
  baseUrl: string;
  sessionCookie: string;
  userId: number;
}

export class MeAIClient {
  private readonly baseUrl: string;
  private readonly sessionCookie: string;
  private readonly userId: number;

  constructor(config: MeAIClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, "");
    this.sessionCookie = config.sessionCookie;
    this.userId = config.userId;
  }

  private get headers(): Record<string, string> {
    return {
      accept: "application/json, text/plain, */*",
      "content-type": "application/json",
      "new-api-user": String(this.userId),
    };
  }

  private get cookie(): string {
    return `session=${this.sessionCookie}`;
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<ApiResponse<T>> {
    const url = `${this.baseUrl}${path}`;
    const init: RequestInit = {
      method,
      headers: { ...this.headers, cookie: this.cookie },
      body: body ? JSON.stringify(body) : undefined,
    };
    const resp = await fetch(url, init);
    const json = (await resp.json()) as ApiResponse<T> | { error: unknown };
    if ("error" in json) throw new Error(`API error: ${JSON.stringify(json.error)}`);
    return json;
  }

  async createToken(payload: CreateTokenPayload): Promise<ApiResponse> {
    return this.request("POST", "/api/token/", payload);
  }

  async getKey(id: number): Promise<ApiResponse<KeyData>> {
    return this.request("POST", `/api/token/${id}/key`);
  }

  async listTokens(page = 1, pageSize = 20): Promise<ApiResponse<PaginatedTokens>> {
    return this.request("GET", `/api/token/?p=${page}&size=${pageSize}`);
  }

  async getToken(id: number): Promise<ApiResponse<ApiToken>> {
    return this.request("GET", `/api/token/${id}`);
  }

  async updateToken(payload: UpdateTokenPayload): Promise<ApiResponse<ApiToken>> {
    return this.request("PUT", "/api/token/", payload);
  }

  async setTokenStatus(id: number, status: number): Promise<ApiResponse<ApiToken>> {
    return this.request("PUT", "/api/token/?status_only=true", { id, status });
  }

  async deleteToken(id: number): Promise<ApiResponse> {
    return this.request("DELETE", `/api/token/${id}`);
  }

  async searchTokens(keyword: string, page = 1, pageSize = 20): Promise<ApiResponse<PaginatedTokens>> {
    return this.request("GET", `/api/token/search?keyword=${encodeURIComponent(keyword)}&token=&p=${page}&size=${pageSize}`);
  }

  async createTokenWithKey(name: string, quotaTokens: number): Promise<{ id: number; key: string }> {
    await this.createToken({
      name,
      remain_quota: quotaTokens,
      expired_time: -1,
      unlimited_quota: false,
      model_limits_enabled: false,
      model_limits: "",
      cross_group_retry: false,
      group: "default",
      allow_ips: "",
    });

    const search = await this.searchTokens(name);
    if (!search.data || search.data.total === 0) {
      throw new Error(`Token "${name}" created but not found via search`);
    }
    const token = search.data.items[0];

    const keyResp = await this.getKey(token.id);
    if (!keyResp.data) throw new Error(`Failed to retrieve key for token ${token.id}`);

    return { id: token.id, key: keyResp.data.key };
  }

  async getSelf(): Promise<ApiResponse<UserData>> {
    return this.request("GET", "/api/user/self");
  }
}
