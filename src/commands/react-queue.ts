import fs from 'node:fs';
import path from 'node:path';
import type { Config } from '../config.js';
import { isSuspiciousFollowTarget } from '../guardrails.js';
import type { State, XPost, XUser } from '../types.js';

export interface ReactQueueClient {
  getMe(): Promise<{ id: string }>;
  searchRecentPosts(query: string, maxResults?: number): Promise<XPost[]>;
  getUsersByIds(ids: string[]): Promise<XUser[]>;
}

export interface ReactQueueResult {
  posts: Array<{ postId: string; username: string; excerpt: string; url: string }>;
  queueFile: string | undefined;
}

const SEARCH_QUERY = '(circom OR snarkjs OR groth16 OR plonk OR "zero knowledge" OR zkSNARK) lang:en -is:retweet -is:reply';
const BAIT = /airdrop|giveaway|follow\s*(?:for|4)\s*follow|follow\s*back|dm\s*me/i;

/**
 * Read-only queue of relevant posts for human reactions (like / repost / reply)
 * in the X app. Automated likes and unsolicited replies are prohibited by X rules,
 * and the like endpoint is Enterprise-only since 2026-04-20.
 */
export async function buildReactQueue(
  client: ReactQueueClient,
  config: Config,
  state: State,
  dateKey: string,
  now: Date = new Date(),
): Promise<ReactQueueResult> {
  if (config.maxSuggestionsPerDay <= 0) return { posts: [], queueFile: undefined };
  const me = await client.getMe();
  const recent = await client.searchRecentPosts(SEARCH_QUERY, config.searchMaxResults);
  const candidates = recent.filter(
    (p) => p.author_id && p.author_id !== me.id && p.text.trim().length >= 40 && !BAIT.test(p.text) && !state.suggestedUserIds.includes(p.id),
  );
  const authors = await client.getUsersByIds([...new Set(candidates.map((p) => p.author_id ?? ''))].filter(Boolean).slice(0, 30));
  const safeAuthors = new Map(authors.filter((u) => !isSuspiciousFollowTarget(u, now)).map((u) => [u.id, u.username]));

  const posts = candidates
    .filter((p) => safeAuthors.has(p.author_id ?? ''))
    .slice(0, config.maxSuggestionsPerDay)
    .map((p) => {
      const username = safeAuthors.get(p.author_id ?? '') ?? 'unknown';
      return {
        postId: p.id,
        username,
        excerpt: p.text.replace(/\s+/g, ' ').slice(0, 200),
        url: `https://x.com/${username}/status/${p.id}`,
      };
    });

  if (posts.length === 0) return { posts: [], queueFile: undefined };

  const queueDir = path.join(config.dataDir, 'queue');
  fs.mkdirSync(queueDir, { recursive: true });
  const queueFile = path.join(queueDir, `react-queue-${dateKey}.md`);
  const lines = [
    `# @${config.handle} — reaction review queue (${dateKey})`,
    '',
    'Relevant zk/Circom posts for **manual** likes, reposts, or replies in the X app.',
    'No automated reactions were performed (automated likes and unsolicited replies violate X rules).',
    '',
    ...posts.map((p) => `- [ ] @${p.username} — "${p.excerpt}" — ${p.url}`),
    '',
  ];
  fs.writeFileSync(queueFile, lines.join('\n'), 'utf8');
  return { posts, queueFile };
}
