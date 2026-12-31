import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config.js';
import { isSuspiciousFollowTarget } from './guardrails.js';
import type { FollowSuggestion, State, XPost, XUser } from './types.js';

export interface DiscoveryClient {
  searchRecentPosts(query: string, maxResults?: number): Promise<XPost[]>;
  getUsersByIds(ids: string[]): Promise<XUser[]>;
  getMyFollowingIds(userId: string): Promise<Set<string>>;
  getMe(): Promise<XUser>;
}

const SEARCH_QUERY = '(circom OR snarkjs OR groth16 OR plonk OR "zero knowledge" OR zkSNARK) lang:en -is:retweet';
const RELEVANCE_KEYWORDS = ['circom', 'snarkjs', 'groth16', 'plonk', 'halo2', 'noir', 'zk', 'zero knowledge', 'zksnark', 'zkp', 'circuit', 'cryptography', 'rollup', 'privacy'];
const BUILDER_KEYWORDS = ['builder', 'engineer', 'developer', 'researcher', 'cryptographer'];

export function scoreCandidate(
  user: XUser,
  recentPosts: XPost[],
  now: Date = new Date(),
): { score: number; reasons: string[] } | null {
  const suspicious = isSuspiciousFollowTarget(user, now);
  if (suspicious) return null;

  const bio = (user.description ?? '').toLowerCase();
  const corpus = [bio, ...recentPosts.map((p) => p.text.toLowerCase())].join(' ');
  const bioHits = RELEVANCE_KEYWORDS.filter((k) => bio.includes(k));
  const corpusHits = RELEVANCE_KEYWORDS.filter((k) => corpus.includes(k));
  if (corpusHits.length === 0) return null;

  const reasons: string[] = [];
  let score = Math.min(bioHits.length, 3) * 3;
  if (bioHits.length > 0) reasons.push(`zk keywords in bio: ${bioHits.slice(0, 3).join(', ')}`);
  if (corpusHits.length > 0) reasons.push(`active in zk discussion (${corpusHits.slice(0, 3).join(', ')})`);
  score += Math.min(recentPosts.length, 5);
  if (BUILDER_KEYWORDS.some((k) => bio.includes(k))) {
    score += 2;
    reasons.push('builder/researcher bio');
  }
  if (score < 5) return null;
  return { score, reasons };
}

export interface DiscoveryResult {
  suggestions: FollowSuggestion[];
  queueFile: string | undefined;
}

/**
 * Produces a review queue of relevant, active zk accounts.
 * IMPORTANT: this never follows anyone. Following must be a deliberate human action
 * in the X app (or the gated Enterprise allowlist command), because X prohibits
 * bulk, aggressive, or indiscriminate automated following.
 */
export async function discoverFollowSuggestions(
  client: DiscoveryClient,
  config: Config,
  state: State,
  dateKey: string,
  now: Date = new Date(),
): Promise<DiscoveryResult> {
  if (config.maxSuggestionsPerDay <= 0) return { suggestions: [], queueFile: undefined };

  const me = await client.getMe();
  const alreadyFollowing = await client.getMyFollowingIds(me.id);
  const previouslySuggested = new Set(state.suggestedUserIds);
  const posts = await client.searchRecentPosts(SEARCH_QUERY, config.searchMaxResults);

  const counts = new Map<string, XPost[]>();
  for (const post of posts) {
    if (!post.author_id || post.author_id === me.id) continue;
    const list = counts.get(post.author_id) ?? [];
    list.push(post);
    counts.set(post.author_id, list);
  }

  const candidateIds = [...counts.keys()].slice(0, 30);
  const users = await client.getUsersByIds(candidateIds);
  const suggestions: FollowSuggestion[] = [];

  for (const user of users) {
    if (user.id === me.id || alreadyFollowing.has(user.id) || previouslySuggested.has(user.id)) continue;
    const rated = scoreCandidate(user, counts.get(user.id) ?? [], now);
    if (!rated) continue;
    suggestions.push({
      userId: user.id,
      username: user.username,
      name: user.name,
      score: rated.score,
      reasons: rated.reasons,
      recentPostCount: counts.get(user.id)?.length ?? 0,
      bio: (user.description ?? '').replace(/\s+/g, ' ').slice(0, 160),
    });
  }

  suggestions.sort((a, b) => b.score - a.score || a.username.localeCompare(b.username));
  const capped = suggestions.slice(0, config.maxSuggestionsPerDay);
  if (capped.length === 0) return { suggestions: [], queueFile: undefined };

  const queueDir = path.join(config.dataDir, 'queue');
  fs.mkdirSync(queueDir, { recursive: true });
  const queueFile = path.join(queueDir, `follow-suggestions-${dateKey}.md`);
  const lines = [
    `# @${config.handle} — follow review queue (${dateKey})`,
    '',
    'Curated from recent zk/Circom discussion. **No accounts were followed automatically.**',
    'Review each candidate and follow manually in the X app only if you genuinely want their posts.',
    '',
    '| Account | Score | Why | Link |',
    '| --- | ---: | --- | --- |',
    ...capped.map((s) => `| @${s.username} (${s.name.replace(/\|/g, '/')}) | ${s.score} | ${s.reasons.join('; ')} | https://x.com/${s.username} |`),
    '',
  ];
  fs.writeFileSync(queueFile, lines.join('\n'), 'utf8');
  return { suggestions: capped, queueFile };
}
