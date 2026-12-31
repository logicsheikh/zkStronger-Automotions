import { loadConfig } from '../config.js';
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
  checks.push({
    name: 'access token',
    status: config.bearerToken || (config.refreshToken && config.clientId && config.clientSecret) ? 'ok' : 'warn',
    detail: config.refreshToken && config.clientId && config.clientSecret
      ? 'auto-refresh configured (X_REFRESH_TOKEN + client credentials)'
      : config.bearerToken ? `configured (${config.bearerToken.length} chars, static)` : 'not set',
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
