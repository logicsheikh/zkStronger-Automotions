import fs from 'node:fs';
import path from 'node:path';
import { hasCredentials, isAppOnlyBearer, loadConfig, utcDateKey } from '../config.js';
import { selectDailyPost } from '../content.js';
import { discoverFollowSuggestions } from '../discovery.js';
import { assertNotPaused, canPostToday, validatePostText } from '../guardrails.js';
import { buildFollowBackQueue } from './followback.js';
import { buildReactQueue } from './react-queue.js';
import { loadState, pruneState, saveState } from '../state.js';
import type { AuditEntry, DailyReport } from '../types.js';
import { XClient } from '../x-api.js';

export interface DailyOptions {
  dateKey?: string;
  env?: NodeJS.ProcessEnv;
}

export async function runDaily(options: DailyOptions = {}): Promise<DailyReport> {
  const config = loadConfig(options.env);
  assertNotPaused(config);
  const dateKey = options.dateKey ?? utcDateKey();
  const mode = config.live ? 'live' : 'dry-run';
  const state = loadState(config.dataDir);
  const client = new XClient(config);
  const audit: AuditEntry[] = [];

  const report: DailyReport = {
    date: dateKey,
    mode,
    handle: config.handle,
    post: { status: 'skipped', reason: 'not attempted' },
    discovery: { status: 'skipped', suggestions: [], reason: 'not attempted' },
    followBack: { status: 'skipped', count: 0, reason: 'not attempted' },
    reactQueue: { status: 'skipped', count: 0, reason: 'not attempted' },
  };

  // 1) Curated, relevance-scoped follow review queue (never auto-follows).
  try {
    if (!config.live || !hasCredentials(config)) {
      report.discovery = {
        status: 'dry-run',
        suggestions: [],
        reason: config.live ? 'X credentials missing' : 'DRY_RUN: no read API credits spent',
      };
    } else {
      const result = await discoverFollowSuggestions(client, config, state, dateKey);
      report.discovery = {
        status: 'ok',
        suggestions: result.suggestions,
      };
      if (result.queueFile) {
        state.suggestedUserIds.push(...result.suggestions.map((s) => s.userId));
        state.suggestedUserIds = [...new Set(state.suggestedUserIds)].slice(-500);
      }
      audit.push({
        timestamp: new Date().toISOString(),
        date: dateKey,
        action: 'discover',
        mode,
        status: 'ok',
        detail: `${result.suggestions.length} follow suggestions queued for human review (0 follows executed)`,
      });
    }
  } catch (error) {
    report.discovery = { status: 'skipped', suggestions: [], reason: String(error) };
    audit.push({ timestamp: new Date().toISOString(), date: dateKey, action: 'discover', mode, status: 'error', detail: String(error) });
  }

  // 2) Follow-back review queue from @zkStronger's own followers (read-only).
  try {
    if (!config.live || !hasCredentials(config)) {
      report.followBack = {
        status: 'dry-run',
        count: 0,
        reason: config.live ? 'X credentials missing' : 'DRY_RUN: no read API credits spent',
      };
    } else {
      const result = await buildFollowBackQueue(client, config, state, dateKey);
      report.followBack = { status: 'ok', count: result.candidates.length };
      state.suggestedUserIds.push(...result.candidates.map((c) => c.userId));
      state.suggestedUserIds = [...new Set(state.suggestedUserIds)].slice(-500);
      audit.push({
        timestamp: new Date().toISOString(),
        date: dateKey,
        action: 'discover',
        mode,
        status: 'ok',
        detail: `${result.candidates.length} follow-back candidates queued (0 follows executed)`,
      });
    }
  } catch (error) {
    report.followBack = { status: 'skipped', count: 0, reason: String(error) };
    audit.push({ timestamp: new Date().toISOString(), date: dateKey, action: 'discover', mode, status: 'error', detail: `follow-back: ${String(error)}` });
  }

  // 3) Reaction review queue of relevant zk posts (read-only; manual reactions only).
  try {
    if (!config.live || !hasCredentials(config)) {
      report.reactQueue = {
        status: 'dry-run',
        count: 0,
        reason: config.live ? 'X credentials missing' : 'DRY_RUN: no read API credits spent',
      };
    } else {
      const result = await buildReactQueue(client, config, state, dateKey);
      report.reactQueue = { status: 'ok', count: result.posts.length };
      state.suggestedUserIds.push(...result.posts.map((p) => p.postId));
      state.suggestedUserIds = [...new Set(state.suggestedUserIds)].slice(-500);
      audit.push({
        timestamp: new Date().toISOString(),
        date: dateKey,
        action: 'discover',
        mode,
        status: 'ok',
        detail: `${result.posts.length} posts queued for manual reactions (0 reactions executed)`,
      });
    }
  } catch (error) {
    report.reactQueue = { status: 'skipped', count: 0, reason: String(error) };
    audit.push({ timestamp: new Date().toISOString(), date: dateKey, action: 'discover', mode, status: 'error', detail: `react-queue: ${String(error)}` });
  }

  // 4) Daily educational text-only post.
  if (!canPostToday(state, dateKey, config.maxPostsPerDay)) {
    report.post = { status: 'skipped', reason: `daily cap (${config.maxPostsPerDay}) already reached` };
  } else {
    const { index, text } = selectDailyPost(state, dateKey);
    const check = validatePostText(text);
    if (!check.ok) throw new Error(`Refusing to publish unsafe text: ${check.reason}`);

    if (config.live && isAppOnlyBearer(config)) {
      report.post = {
        status: 'skipped',
        reason: 'app-only Bearer token cannot post; add OAuth 1.0a user context secrets (X_API_KEY, X_API_SECRET, X_ACCESS_TOKEN_KEY, X_ACCESS_TOKEN_SECRET)',
      };
      audit.push({
        timestamp: new Date().toISOString(),
        date: dateKey,
        action: 'post',
        mode,
        status: 'skipped',
        detail: 'app-only Bearer token cannot post',
      });
    } else {
      try {
        const result = await client.createPost(text);
        state.usedPostIndices.push(index);
        state.lastPostDate = dateKey;
        report.post = {
          status: config.live ? 'published' : 'dry-run',
          text,
          id: config.live ? result.id : undefined,
        };
        audit.push({
          timestamp: new Date().toISOString(),
          date: dateKey,
          action: 'post',
          mode,
          status: 'ok',
          detail: text.slice(0, 120),
          id: config.live ? result.id : undefined,
        });
      } catch (error) {
        report.post = { status: 'skipped', reason: String(error) };
        audit.push({
          timestamp: new Date().toISOString(),
          date: dateKey,
          action: 'post',
          mode,
          status: 'error',
          detail: String(error),
        });
      }
    }
  }

  state.audit.push(...audit);
  state.lastRunAt = new Date().toISOString();
  saveState(config.dataDir, pruneState(state, new Date()));

  const reportsDir = path.join(config.dataDir, 'reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  fs.writeFileSync(path.join(reportsDir, `${dateKey}.json`), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}
