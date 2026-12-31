import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig, utcDateKey } from '../src/config.js';
import { DAILY_POSTS, selectDailyPost } from '../src/content.js';
import {
  assertEnterpriseFollowAllowed,
  canPostToday,
  isSuspiciousFollowTarget,
  validatePostText,
  weightedLength,
} from '../src/guardrails.js';
import { emptyState } from '../src/state.js';

test('all curated posts obey the content policy', () => {
  assert.ok(DAILY_POSTS.length >= 15);
  for (const text of DAILY_POSTS) {
    assert.equal(validatePostText(text).ok, true, `invalid curated post: ${text}`);
  }
});

test('validatePostText rejects links, mentions, spam, and overlong text', () => {
  assert.equal(validatePostText('Hello zk builders').ok, true);
  assert.equal(validatePostText('Read https://example.com').ok, false);
  assert.equal(validatePostText('CC @someone').ok, false);
  assert.equal(validatePostText('Follow back for follow back').ok, false);
  assert.equal(validatePostText('x'.repeat(281)).ok, false);
  assert.equal(validatePostText('   ').ok, false);
});

test('weightedLength counts wide characters as 2', () => {
  assert.equal(weightedLength('abc'), 3);
  assert.equal(weightedLength('zk'), 2);
  assert.equal(weightedLength('知识'), 4);
});

test('selectDailyPost is deterministic and skips used posts', () => {
  const first = selectDailyPost({ usedPostIndices: [] }, '2026-12-31');
  assert.deepEqual(selectDailyPost({ usedPostIndices: [] }, '2026-12-31'), first);
  const next = selectDailyPost({ usedPostIndices: [first.index] }, '2026-12-31');
  assert.notEqual(next.index, first.index);
});

test('canPostToday enforces the daily cap', () => {
  const state = emptyState();
  const date = utcDateKey();
  assert.equal(canPostToday(state, date, 1), true);
  state.lastPostDate = date;
  state.audit.push({ timestamp: new Date().toISOString(), date, action: 'post', mode: 'dry-run', status: 'ok', detail: 'test' });
  assert.equal(canPostToday(state, date, 1), false);
  assert.equal(canPostToday(state, date, 2), true);
});

test('suspicious follow targets are filtered', () => {
  const now = new Date('2026-12-31T00:00:00Z');
  assert.ok(isSuspiciousFollowTarget({ protected: true }, now));
  assert.ok(isSuspiciousFollowTarget({ description: 'follow for follow!' }, now));
  assert.ok(isSuspiciousFollowTarget({ created_at: '2026-12-10T00:00:00Z' }, now));
  assert.equal(isSuspiciousFollowTarget({ description: 'Circom & Groth16 engineer', created_at: '2024-01-01T00:00:00Z' }, now), null);
});

test('auto-follow is locked down by default and capped when enabled', () => {
  const env = { X_ENTERPRISE_FOLLOW: '0' };
  const config = loadConfig(env);
  const state = emptyState();
  const date = utcDateKey();
  assert.equal(assertEnterpriseFollowAllowed(config, state, '123', date).ok, false);

  const enterprise = loadConfig({ X_ENTERPRISE_FOLLOW: '1' });
  assert.equal(assertEnterpriseFollowAllowed(enterprise, state, '123', date).ok, false, 'not on approval list');
  state.approvedFollowIds = ['123'];
  assert.equal(assertEnterpriseFollowAllowed(enterprise, state, '123', date).ok, true);
  for (let i = 0; i < 5; i += 1) {
    state.audit.push({ timestamp: new Date().toISOString(), date, action: 'follow', mode: 'live', status: 'ok', detail: 'test' });
  }
  assert.equal(assertEnterpriseFollowAllowed(enterprise, state, '123', date).ok, false, 'cap reached');
});
