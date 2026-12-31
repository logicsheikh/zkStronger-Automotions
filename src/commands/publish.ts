import { loadConfig, utcDateKey } from '../config.js';
import { assertNotPaused, canPostToday, validatePostText } from '../guardrails.js';
import { appendAudit, loadState, saveState } from '../state.js';
import { XClient } from '../x-api.js';

export interface PublishOptions {
  text?: string;
  dateKey?: string;
  env?: NodeJS.ProcessEnv;
}

export async function runPublish(options: PublishOptions = {}): Promise<{ status: string; id?: string; reason?: string }> {
  const config = loadConfig(options.env);
  assertNotPaused(config);
  const dateKey = options.dateKey ?? utcDateKey();
  const text = options.text?.trim();
  if (!text) throw new Error('Provide --text "..." (or run the daily command)');
  const check = validatePostText(text);
  if (!check.ok) throw new Error(`Refusing to publish: ${check.reason}`);

  const state = loadState(config.dataDir);
  if (!canPostToday(state, dateKey, config.maxPostsPerDay)) {
    return { status: 'skipped', reason: `daily cap (${config.maxPostsPerDay}) reached` };
  }

  const client = new XClient(config);
  const result = await client.createPost(text);
  state.lastPostDate = dateKey;
  saveState(config.dataDir, state);
  appendAudit(config.dataDir, {
    date: dateKey,
    action: 'post',
    mode: config.live ? 'live' : 'dry-run',
    status: 'ok',
    detail: `manual publish: ${text.slice(0, 120)}`,
    id: config.live ? result.id : undefined,
  });
  return { status: config.live ? 'published' : 'dry-run', id: config.live ? result.id : undefined };
}
