import { loadConfig, utcDateKey } from '../config.js';
import { discoverFollowSuggestions } from '../discovery.js';
import { assertNotPaused } from '../guardrails.js';
import { appendAudit, loadState, saveState } from '../state.js';
import { XClient } from '../x-api.js';

export async function runDiscover(options: { dateKey?: string; env?: NodeJS.ProcessEnv } = {}) {
  const config = loadConfig(options.env);
  assertNotPaused(config);
  const dateKey = options.dateKey ?? utcDateKey();
  const state = loadState(config.dataDir);
  const client = new XClient(config);
  const result = await discoverFollowSuggestions(client, config, state, dateKey);
  if (result.queueFile) {
    state.suggestedUserIds.push(...result.suggestions.map((s) => s.userId));
    state.suggestedUserIds = [...new Set(state.suggestedUserIds)].slice(-500);
    saveState(config.dataDir, state);
  }
  appendAudit(config.dataDir, {
    date: dateKey,
    action: 'discover',
    mode: config.live ? 'live' : 'dry-run',
    status: 'ok',
    detail: `${result.suggestions.length} suggestions; 0 follows executed`,
  });
  return result;
}
