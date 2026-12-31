import { utcDateKey, type Config } from './config.js';
import type { State } from './types.js';

const SPAM_PATTERNS = [
  /follow\s*(?:for|4)\s*follow/i,
  /follow\s*back/i,
  /\bdm\s*me\b/i,
  /airdrop/i,
  /giveaway/i,
  /guaranteed\s*followers/i,
  /buy\s*followers/i,
];

/** Conservative X weighted character count for text without URLs. */
export function weightedLength(text: string): number {
  let weight = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    const isWide =
      cp > 0xffff ||
      (cp >= 0x1100 && cp <= 0x115f) ||
      (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) ||
      (cp >= 0xac00 && cp <= 0xd7a3) ||
      (cp >= 0xf900 && cp <= 0xfaff) ||
      (cp >= 0xfe10 && cp <= 0xfe19) ||
      (cp >= 0xfe30 && cp <= 0xfe6f) ||
      (cp >= 0xff00 && cp <= 0xff60) ||
      (cp >= 0xffe0 && cp <= 0xffe6);
    weight += isWide ? 2 : 1;
  }
  return weight;
}

export function validatePostText(text: string): { ok: true } | { ok: false; reason: string } {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { ok: false, reason: 'post text is empty' };
  if (weightedLength(trimmed) > 280) return { ok: false, reason: `post exceeds 280 weighted characters (${weightedLength(trimmed)})` };
  if (/https?:\/\/|www\.|t\.co\//i.test(trimmed)) {
    return { ok: false, reason: 'links are forbidden (avoid $0.20/post API cost and spam signals)' };
  }
  if (/@[A-Za-z0-9_]{1,15}\b/.test(trimmed)) {
    return { ok: false, reason: 'unsolicited @mentions are forbidden' };
  }
  if ((trimmed.match(/#/g) ?? []).length > 3) {
    return { ok: false, reason: 'at most 3 hashtags allowed' };
  }
  if (SPAM_PATTERNS.some((p) => p.test(trimmed))) {
    return { ok: false, reason: 'text matches engagement-bait / spam patterns' };
  }
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(trimmed)) {
    return { ok: false, reason: 'control characters are forbidden' };
  }
  return { ok: true };
}

export function assertNotPaused(config: Config): void {
  if (config.paused) throw new Error('AUTOMOTION_PAUSED=1: automation is paused by kill switch');
}

export function canPostToday(state: State, dateKey: string, maxPostsPerDay: number): boolean {
  if (maxPostsPerDay <= 0) return false;
  if (state.lastPostDate !== dateKey) return true;
  const postedToday = state.audit.filter((e) => e.date === dateKey && e.action === 'post' && e.status === 'ok').length;
  return postedToday < maxPostsPerDay;
}

export function isSuspiciousFollowTarget(user: {
  description?: string;
  created_at?: string;
  protected?: boolean;
  public_metrics?: { followers_count: number; tweet_count: number };
}, now: Date = new Date()): string | null {
  if (user.protected) return 'protected account';
  const bio = user.description ?? '';
  if (SPAM_PATTERNS.some((p) => p.test(bio))) return 'spam/engagement-bait keywords in bio';
  if (user.created_at) {
    const ageDays = (now.getTime() - new Date(user.created_at).getTime()) / 86_400_000;
    if (ageDays < 30) return 'account younger than 30 days';
  }
  const metrics = user.public_metrics;
  if (metrics && metrics.followers_count > 0 && metrics.tweet_count > 0 && metrics.followers_count / metrics.tweet_count > 200) {
    return 'abnormal follower-to-post ratio';
  }
  return null;
}

/** Minimum deterministic wait between follows to stay well inside X rate limits. */
export function followWaitMinutes(state: State, minMinutes: number, now: Date = new Date()): number {
  if (!state.lastFollowAt) return 0;
  const elapsedMinutes = (now.getTime() - new Date(state.lastFollowAt).getTime()) / 60_000;
  return Math.max(0, minMinutes - elapsedMinutes);
}

export function assertEnterpriseFollowAllowed(
  config: Config,
  state: State,
  targetUserId: string,
  dateKey: string = utcDateKey(),
): { ok: true } | { ok: false; reason: string } {
  if (!config.enterpriseFollow) {
    return { ok: false, reason: 'X_ENTERPRISE_FOLLOW is disabled (follow writes are Enterprise-only since 2026-04-20)' };
  }
  if (!state.approvedFollowIds.includes(targetUserId)) {
    return { ok: false, reason: 'target is not in data/approved-follows.json; random following is prohibited' };
  }
  if (state.audit.some((e) => e.action === 'follow' && e.status === 'ok' && e.id === targetUserId)) {
    return { ok: false, reason: 'target was already followed; duplicate follows / churn are prohibited' };
  }
  const followsToday = state.audit.filter((e) => e.date === dateKey && e.action === 'follow' && e.status === 'ok').length;
  if (followsToday >= config.maxEnterpriseFollowsPerDay) {
    return { ok: false, reason: `daily Enterprise follow cap reached (${config.maxEnterpriseFollowsPerDay}/day)` };
  }
  return { ok: true };
}
