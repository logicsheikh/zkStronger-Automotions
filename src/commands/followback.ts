import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.js';
import { isSuspiciousFollowTarget } from '../guardrails.js';
import type { State, XUser } from '../types.js';

export interface FollowBackClient {
  getMe(): Promise<{ id: string; username: string }>;
  getMyFollowerIds(userId: string, limit?: number): Promise<Set<string>>;
  getMyFollowingIds(userId: string): Promise<Set<string>>;
  getUsersByIds(ids: string[]): Promise<XUser[]>;
}

export interface FollowBackResult {
  candidates: Array<{ userId: string; username: string; name: string; followers: number }>;
  queueFile: string | undefined;
  approvalTemplate: string | undefined;
}

/**
 * Builds a follow-back review queue from accounts that already follow @zkStronger.
 * Read-only: no follows are executed. Never copies another account's followers.
 */
export async function buildFollowBackQueue(
  client: FollowBackClient,
  config: Config,
  state: State,
  dateKey: string,
  now: Date = new Date(),
): Promise<FollowBackResult> {
  if (config.maxSuggestionsPerDay <= 0) return { candidates: [], queueFile: undefined, approvalTemplate: undefined };

  const me = await client.getMe();
  const [followers, following] = await Promise.all([
    client.getMyFollowerIds(me.id, config.maxFollowerScan),
    client.getMyFollowingIds(me.id),
  ]);
  const alreadySuggested = new Set(state.suggestedUserIds);
  const candidateIds = [...followers]
    .filter((id) => id !== me.id && !following.has(id) && !alreadySuggested.has(id))
    .slice(0, 30);
  const users = await client.getUsersByIds(candidateIds);

  const candidates = users
    .filter((u) => !isSuspiciousFollowTarget(u, now))
    .map((u) => ({
      userId: u.id,
      username: u.username,
      name: u.name,
      followers: u.public_metrics?.followers_count ?? 0,
    }))
    .slice(0, config.maxSuggestionsPerDay);

  if (candidates.length === 0) return { candidates: [], queueFile: undefined, approvalTemplate: undefined };

  const queueDir = path.join(config.dataDir, 'queue');
  fs.mkdirSync(queueDir, { recursive: true });
  const queueFile = path.join(queueDir, `follow-back-${dateKey}.md`);
  const lines = [
    `# @${config.handle} — follow-back review queue (${dateKey})`,
    '',
    'Accounts that already follow @zkStronger, excluding accounts you follow and previously suggested accounts.',
    '**No follows were executed.** Review and approve manually (or copy IDs into data/approved-follows.json for the gated Enterprise executor).',
    '',
    '| Account | Followers | Link |',
    '| --- | ---: | --- |',
    ...candidates.map((c) => `| @${c.username} (${c.name.replace(/\|/g, '/')}) | ${c.followers} | https://x.com/${c.username} |`),
    '',
  ];
  fs.writeFileSync(queueFile, lines.join('\n'), 'utf8');

  const approvalTemplate = path.join(queueDir, `follow-back-approval-${dateKey}.json`);
  fs.writeFileSync(approvalTemplate, `${JSON.stringify(candidates.map((c) => c.userId), null, 2)}\n`, 'utf8');
  return { candidates, queueFile, approvalTemplate };
}
