import { hasCredentials, isAppOnlyBearer, loadConfig } from '../config.js';
import { DAILY_POSTS } from '../content.js';
import { validatePostText } from '../guardrails.js';
import { XClient } from '../x-api.js';

export async function runPreflight(env: NodeJS.ProcessEnv = process.env): Promise<{
  ok: boolean;
  checks: Array<{ name: string; status: 'ok' | 'warn' | 'fail'; detail: string }>;
}> {
  const config = loadConfig(env);
  const checks: Array<{ name: string; status: 'ok' | 'warn' | 'fail'; detail: string }> = [];

  checks.push({ name: 'mode', status: config.live ? 'warn' : 'ok', detail: config.live ? 'X_LIVE=1 (real writes enabled)' : 'dry-run (no writes)' });
  checks.push({ name: 'kill switch', status: config.paused ? 'fail' : 'ok', detail: config.paused ? 'AUTOMOTION_PAUSED=1' : 'active' });
  const oauth1 = config.apiKey && config.apiSecret && config.accessTokenKey && config.accessTokenSecret;
  checks.push({
    name: 'auth',
    status: oauth1 || config.bearerToken || (config.refreshToken && config.clientId) ? 'ok' : 'warn',
    detail: oauth1
      ? 'OAuth 1.0a user context (long-lived tokens from console.x.com)'
      : config.refreshToken && config.clientId
        ? 'OAuth 2.0 auto-refresh configured'
        : config.bearerToken
          ? `OAuth 2.0 static token (${config.bearerToken.length} chars; expires ~2h)`
          : 'not set',
  });
  checks.push({
    name: 'write capability',
    status: isAppOnlyBearer(config) || !hasCredentials(config) ? 'warn' : 'ok',
    detail: isAppOnlyBearer(config)
      ? 'app-only Bearer token: reads work, posting requires OAuth 1.0a user context secrets (X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN_KEY, X_ACCESS_TOKEN_SECRET)'
      : hasCredentials(config) ? 'user context / OAuth1 configured' : 'no credentials set',
  });
  checks.push({ name: 'daily post cap', status: 'ok', detail: `${config.maxPostsPerDay}/day` });
  checks.push({ name: 'follow suggestions cap', status: 'ok', detail: `${config.maxSuggestionsPerDay}/day (manual follow only)` });
  checks.push({ name: 'auto-follow executor', status: config.enterpriseFollow ? 'warn' : 'ok', detail: config.enterpriseFollow ? 'Enterprise allowlist-only, <=5/day' : 'disabled' });

  const invalid = DAILY_POSTS.map((text, i) => ({ i, check: validatePostText(text) })).filter((x) => !x.check.ok);
  checks.push({
    name: 'content policy',
    status: invalid.length === 0 ? 'ok' : 'fail',
    detail: invalid.length === 0 ? `${DAILY_POSTS.length} curated posts pass (<=280 chars, no links/mentions/spam)` : invalid.map((x) => `#${x.i}: ${x.check.ok ? '' : x.check.reason}`).join('; '),
  });

  if (config.bearerToken) {
    try {
      const client = new XClient(config);
      const me = await client.getMe();
      checks.push({ name: 'X API identity', status: 'ok', detail: `@${me.username} (id ${me.id})` });
    } catch (error) {
      checks.push({ name: 'X API identity', status: 'fail', detail: String(error) });
    }
  }

  return { ok: checks.every((c) => c.status !== 'fail'), checks };
}
