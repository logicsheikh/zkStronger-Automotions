import type { Config } from './config.js';
import { refreshAccessToken } from './oauth.js';
import { buildOAuth1Header } from './oauth1.js';
import { readTokenRecord, rotateGitHubRefreshSecret, writeTokenRecord } from './token-store.js';
import type { XApiErrorBody, XPost, XUser } from './types.js';

export class XApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly codes: number[];
  readonly resetAt?: number;

  constructor(status: number, body: XApiErrorBody, headers: Headers) {
    const detail = body.detail ?? body.title ?? body.errors?.map((e) => e.message).filter(Boolean).join('; ') ?? 'unknown X API error';
    const reset = headers.get('x-rate-limit-reset');
    super(`X API ${status}: ${detail}${reset ? ` (rate limit resets at ${new Date(Number(reset) * 1000).toISOString()})` : ''}`);
    this.name = 'XApiError';
    this.status = status;
    this.code = body.type;
    this.codes = (body.errors ?? []).map((e) => e.code).filter((c): c is number => typeof c === 'number');
    this.resetAt = reset ? Number(reset) : undefined;
  }
}

export class XClient {
  private readonly config: Config;
  private tokenPromise: Promise<string> | undefined;

  constructor(config: Config) {
    this.config = config;
  }

  get isDryRun(): boolean {
    return !this.config.live;
  }

  private resolveToken(): Promise<string> {
    if (this.tokenPromise) return this.tokenPromise;
    this.tokenPromise = (async () => {
      if (this.config.refreshToken && this.config.clientId) {
        const cached = readTokenRecord(this.config.dataDir, this.config.clientId);
        if (cached) return cached.accessToken;
        try {
          const refreshed = await refreshAccessToken({ ...this.config, refreshToken: this.config.refreshToken });
          const nextRefresh = refreshed.refreshToken ?? this.config.refreshToken;
          writeTokenRecord(this.config.dataDir, {
            clientId: this.config.clientId,
            accessToken: refreshed.accessToken,
            refreshToken: nextRefresh,
            expiresAt: Date.now() + (refreshed.expiresIn ?? 7200) * 1000,
          });
          if (nextRefresh !== this.config.refreshToken) {
            await rotateGitHubRefreshSecret(nextRefresh);
          }
          return refreshed.accessToken;
        } catch (error) {
          if (!this.config.bearerToken) throw error;
          console.warn(`OAuth refresh failed (${String(error)}); falling back to static X_ACCESS_TOKEN`);
          return this.config.bearerToken;
        }
      }
      if (!this.config.bearerToken) {
        throw new Error('X_ACCESS_TOKEN is not set (or configure X_REFRESH_TOKEN + X_CLIENT_ID + X_CLIENT_SECRET)');
      }
      return this.config.bearerToken;
    })();
    return this.tokenPromise;
  }

  private async request<T>(method: string, resource: string, body?: unknown): Promise<T | undefined> {
    const url = `${this.config.apiBase}${resource}`;
    const c = this.config;
    const oauth1 =
      c.apiKey && c.apiSecret && c.accessTokenKey && c.accessTokenSecret
        ? { consumerKey: c.apiKey, consumerSecret: c.apiSecret, token: c.accessTokenKey, tokenSecret: c.accessTokenSecret }
        : undefined;

    const headers: Record<string, string> = {
      Authorization: oauth1
        ? buildOAuth1Header({ method, url, credentials: oauth1 })
        : `Bearer ${await this.resolveToken()}`,
      Accept: 'application/json',
    };
    if (body !== undefined) headers['Content-Type'] = 'application/json';

    const response = await fetch(url, {
      method,
      headers,
      body: body === undefined ? null : JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });

    if (!response.ok) {
      let parsed: XApiErrorBody = {};
      try {
        parsed = (await response.json()) as XApiErrorBody;
      } catch {
        // non-JSON error body
      }
      const error = new XApiError(response.status, parsed, response.headers);
      if (response.status === 403) {
        error.message += ' — note: follow/like/quote/unsolicited-reply writes are Enterprise-only on self-serve since 2026-04-20';
      }
      throw error;
    }

    if (response.status === 204) return undefined;
    return (await response.json()) as T;
  }

  /** Works with both app-only Bearer tokens and user context tokens. */
  async getMe(): Promise<XUser> {
    const data = await this.request<{ data: XUser }>(
      'GET',
      `/users/by/username/${encodeURIComponent(this.config.handle)}`,
    );
    if (!data?.data) throw new Error(`GET /users/by/username/${this.config.handle} returned no user`);
    return data.data;
  }

  async getUsersByIds(ids: string[]): Promise<XUser[]> {
    if (ids.length === 0) return [];
    const unique = [...new Set(ids)].slice(0, 100);
    const query = new URLSearchParams({ ids: unique.join(',') });
    const data = await this.request<{ data?: XUser[] }>('GET', `/users?${query.toString()}`);
    return data?.data ?? [];
  }

  async getMyFollowerIds(userId: string, limit = 200): Promise<Set<string>> {
    const ids = new Set<string>();
    let nextToken: string | undefined;
    while (ids.size < limit) {
      const params: Record<string, string> = { max_results: String(Math.min(1000, limit - ids.size + 10)) };
      if (nextToken) params['next_token'] = nextToken;
      const data = await this.request<{ data?: Array<{ id: string }>; meta?: { next_token?: string } }>(
        'GET',
        `/users/${encodeURIComponent(userId)}/followers?${new URLSearchParams(params).toString()}`,
      );
      for (const u of data?.data ?? []) {
        if (ids.size >= limit) break;
        ids.add(u.id);
      }
      nextToken = data?.meta?.next_token;
      if (!nextToken) break;
    }
    return ids;
  }

  async getMyFollowingIds(userId: string): Promise<Set<string>> {
    const ids = new Set<string>();
    let paginationToken: string | undefined;
    for (let page = 0; page < 5; page += 1) {
      const params: Record<string, string> = { max_results: '1000' };
      if (paginationToken) params['next_token'] = paginationToken;
      const data = await this.request<{ data?: Array<{ id: string }>; meta?: { next_token?: string } }>(
        'GET',
        `/users/${encodeURIComponent(userId)}/following?${new URLSearchParams(params).toString()}`,
      );
      for (const u of data?.data ?? []) ids.add(u.id);
      paginationToken = data?.meta?.next_token;
      if (!paginationToken) break;
    }
    return ids;
  }

  async searchRecentPosts(query: string, maxResults = 50): Promise<XPost[]> {
    const params = new URLSearchParams({
      query,
      max_results: String(Math.min(Math.max(maxResults, 10), 100)),
      'tweet.fields': 'author_id,created_at,public_metrics',
    });
    const data = await this.request<{ data?: XPost[] }>('GET', `/tweets/search/recent?${params.toString()}`);
    return data?.data ?? [];
  }

  async createPost(text: string): Promise<{ id: string; text: string }> {
    if (this.isDryRun) {
      return { id: `dry-run-${Date.now()}`, text };
    }
    const data = await this.request<{ data: { id: string; text: string } }>('POST', '/tweets', { text });
    if (!data?.data?.id) throw new Error('POST /tweets returned no post id');
    return data.data;
  }

  /** Enterprise-only endpoint; use exclusively with explicit human approval. */
  async followUser(myUserId: string, targetUserId: string): Promise<{ following: boolean }> {
    if (this.isDryRun) return { following: true };
    const data = await this.request<{ data?: { following?: boolean } }>(
      'POST',
      `/users/${encodeURIComponent(myUserId)}/following`,
      { target_user_id: targetUserId },
    );
    return { following: data?.data?.following === true };
  }
}
