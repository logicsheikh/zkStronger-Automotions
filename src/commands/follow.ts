import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, utcDateKey, type Config } from '../config.js';
import { assertEnterpriseFollowAllowed, assertNotPaused, followWaitMinutes } from '../guardrails.js';
import { appendAudit, loadState, saveState } from '../state.js';
import type { FollowSuggestion, State } from '../types.js';
import { XApiError, XClient } from '../x-api.js';

/**
 * The ONLY automated follow path in this repo.
 *
 * Hard preconditions:
 *  - X_ENTERPRISE_FOLLOW=1 (X removed follow writes from all self-serve API tiers on 2026-04-20)
 *  - X_LIVE=1 (dry-run by default)
 *  - Target must appear in data/approved-follows.json as a human-approved user ID
 *  - <= 5 follows/day, >= 15 min between follows, no unfollows, no churn, no random targets
 *
 * Waiting is deterministic spacing + honoring x-rate-limit-reset (never jitter to evade detection).
 */
export function readApprovedFollows(dataDir: string): string[] {
  const file = path.join(dataDir, 'approved-follows.json');
  if (!fs.existsSync(file)) return [];
  const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(parsed)) throw new Error('approved-follows.json must be a JSON array of numeric user IDs');
  return parsed
    .filter((x): x is string => typeof x === 'string' && /^\d{1,19}$/.test(x))
    .map((x) => x);
}

interface FollowTransport {
  followUser(myUserId: string, targetUserId: string): Promise<{ following: boolean }>;
  getMe?(): Promise<{ id: string }>;
}

export interface FollowResult {
  attempted: number;
  followed: string[];
  blocked: Array<{ userId: string; reason: string }>;
  waitMinutes: number;
  mode: 'live' | 'dry-run';
}

export async function runFollowAllowlist(options: {
  dateKey?: string;
  env?: NodeJS.ProcessEnv;
  client?: FollowTransport;
  now?: Date;
} = {}): Promise<FollowResult> {
  const config: Config = loadConfig(options.env);
  assertNotPaused(config);
  const dateKey = options.dateKey ?? utcDateKey();
  const now = options.now ?? new Date();
  const state: State = loadState(config.dataDir);
  const approved = readApprovedFollows(config.dataDir);
  state.approvedFollowIds = approved;
  const client: FollowTransport = options.client ?? new XClient(config);
  const result: FollowResult = { attempted: 0, followed: [], blocked: [], waitMinutes: 0, mode: config.live ? 'live' : 'dry-run' };

  let myUserId = config.userId;
  if (!myUserId && config.live && client.getMe) {
    myUserId = (await client.getMe()).id;
  }

  for (const userId of [...new Set(approved)]) {
    const check = assertEnterpriseFollowAllowed(config, state, userId, dateKey);
    if (!check.ok) {
      result.blocked.push({ userId, reason: check.reason });
      continue;
    }
    const wait = followWaitMinutes(state, config.minFollowSpacingMinutes, now);
    if (wait > 0) {
      result.waitMinutes = wait;
      result.blocked.push({ userId, reason: `auto-wait: next follow allowed in ${wait.toFixed(1)} min` });
      break; // deterministic spacing; the next scheduled run picks up remaining IDs
    }
    if (!myUserId) {
      result.blocked.push({ userId, reason: 'X_USER_ID is required (or X_BEARER_TOKEN for /2/users/me)' });
      break;
    }
    result.attempted += 1;
    try {
      await client.followUser(myUserId, userId);
      result.followed.push(userId);
      state.lastFollowAt = now.toISOString();
      state.audit.push({
        timestamp: now.toISOString(),
        date: dateKey,
        action: 'follow',
        mode: result.mode,
        status: 'ok',
        detail: 'approved allowlist follow-back',
        id: userId,
      });
    } catch (error) {
      if (error instanceof XApiError && error.status === 429 && error.resetAt) {
        state.lastFollowAt = new Date(error.resetAt * 1000).toISOString();
        result.blocked.push({ userId, reason: `rate limited; auto-wait until ${state.lastFollowAt}` });
        break;
      }
      result.blocked.push({ userId, reason: String(error) });
      appendAudit(config.dataDir, {
        date: dateKey,
        action: 'follow',
        mode: result.mode,
        status: 'error',
        detail: String(error),
        id: userId,
      });
    }
  }

  saveState(config.dataDir, state);
  return result;
}

/** Export follow suggestions into an approval-ready allowlist template (human must edit/approve). */
export function exportApprovalTemplate(suggestions: FollowSuggestion[], dataDir: string): string {
  const file = path.join(dataDir, 'approved-follows.template.json');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(suggestions.map((s) => s.userId), null, 2)}\n`, 'utf8');
  return file;
}
