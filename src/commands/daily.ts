import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, utcDateKey } from '../config.js';
import { selectDailyPost } from '../content.js';
import { discoverFollowSuggestions } from '../discovery.js';
import { assertNotPaused, canPostToday, validatePostText } from '../guardrails.js';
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
  };

  // 1) Curated, relevance-scoped follow review queue (never auto-follows).
  try {
    if (!config.live || !config.bearerToken) {
      report.discovery = {
        status: 'dry-run',
        suggestions: [],
        reason: config.live ? 'X_BEARER_TOKEN missing' : 'DRY_RUN: no read API credits spent',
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

  // 2) Daily educational text-only post.
  if (!canPostToday(state, dateKey, config.maxPostsPerDay)) {
    report.post = { status: 'skipped', reason: `daily cap (${config.maxPostsPerDay}) already reached` };
  } else {
    const { index, text } = selectDailyPost(state, dateKey);
    const check = validatePostText(text);
    if (!check.ok) throw new Error(`Refusing to publish unsafe text: ${check.reason}`);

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
  }

  state.audit.push(...audit);
  state.lastRunAt = new Date().toISOString();
  saveState(config.dataDir, pruneState(state, new Date()));

  const reportsDir = path.join(config.dataDir, 'reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  fs.writeFileSync(path.join(reportsDir, `${dateKey}.json`), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}
