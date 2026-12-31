import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runDaily } from '../src/commands/daily.js';
import { runFollowAllowlist } from '../src/commands/follow.js';
import { buildFollowBackQueue } from '../src/commands/followback.js';
import { buildReactQueue } from '../src/commands/react-queue.js';
import { discoverFollowSuggestions, scoreCandidate } from '../src/discovery.js';
import { isAppOnlyBearer, loadConfig } from '../src/config.js';
import { emptyState, loadState } from '../src/state.js';
import { XClient } from '../src/x-api.js';
import type { XPost, XUser } from '../src/types.js';

function tempDataDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'zkstronger-test-'));
}

function fakeClient(options: {
  posts?: XPost[];
  users?: XUser[];
  me?: XUser;
  following?: Set<string>;
} = {}) {
  const me = options.me ?? { id: '100', username: 'zkStronger', name: 'zkStronger' };
  return {
    searchRecentPosts: async () => options.posts ?? [],
    getUsersByIds: async () => options.users ?? [],
    getMyFollowingIds: async () => options.following ?? new Set(),
    getMe: async () => me,
  };
}

test('dry-run daily makes zero network calls and records audit', async () => {
  const dataDir = tempDataDir();
  const report = await runDaily({ dateKey: '2026-12-31', env: { AUTOMOTION_DATA_DIR: dataDir, X_BEARER_TOKEN: 'unused-token' } });
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.post.status, 'dry-run');
  assert.equal(report.discovery.status, 'dry-run');
  assert.ok(report.post.text && report.post.text.length <= 280);
  const state = loadState(dataDir);
  assert.equal(state.lastPostDate, '2026-12-31');
  assert.ok(state.audit.some((e) => e.action === 'post'));
  assert.ok(fs.existsSync(path.join(dataDir, 'reports', '2026-12-31.json')));
});

test('kill switch blocks daily run', async () => {
  const dataDir = tempDataDir();
  await assert.rejects(
    runDaily({ dateKey: '2026-12-31', env: { AUTOMOTION_DATA_DIR: dataDir, AUTOMOTION_PAUSED: '1' } }),
    /kill switch/,
  );
});

test('discovery scores relevant active builders and writes a review queue (no follows)', async () => {
  const dataDir = tempDataDir();
  const config = loadConfig({ AUTOMOTION_DATA_DIR: dataDir });
  const now = new Date('2026-12-31T00:00:00Z');
  const posts: XPost[] = Array.from({ length: 4 }, (_, i) => ({
    id: String(200 + i),
    text: 'Working on a Circom Groth16 circuit today',
    author_id: '555',
    created_at: now.toISOString(),
  }));
  const users: XUser[] = [
    { id: '555', username: 'zkbuilder', name: 'ZK Builder', description: 'Circom engineer', created_at: '2023-01-01T00:00:00Z' },
    { id: '666', username: 'spambot', name: 'Spam', description: 'airdrop follow back!', created_at: '2023-01-01T00:00:00Z' },
  ];
  const result = await discoverFollowSuggestions(fakeClient({ posts, users }), config, emptyState(), '2026-12-31', now);
  assert.equal(result.suggestions.length, 1);
  assert.equal(result.suggestions[0]?.username, 'zkbuilder');
  assert.ok(result.queueFile && fs.existsSync(result.queueFile));
  const md = fs.readFileSync(result.queueFile, 'utf8');
  assert.match(md, /No accounts were followed automatically/);
});

test('follow-back queue is built from own followers minus already-followed and suspicious accounts', async () => {
  const dataDir = tempDataDir();
  const config = loadConfig({ AUTOMOTION_DATA_DIR: dataDir });
  const now = new Date('2026-12-31T00:00:00Z');
  const user = (id: string, username: string, description = 'Circom engineer'): XUser => ({
    id, username, name: username, description, created_at: '2024-01-01T00:00:00Z',
  });
  const client = {
    getMe: async () => ({ id: '100', username: 'zkStronger' }),
    getMyFollowerIds: async () => new Set(['100', '201', '202', '203']),
    getMyFollowingIds: async () => new Set(['202']),
    getUsersByIds: async () => [user('201', 'follower1'), user('203', 'spambot', 'airdrop giveaway!')],
  };
  const result = await buildFollowBackQueue(client, config, emptyState(), '2026-12-31', now);
  assert.deepEqual(result.candidates.map((c) => c.username), ['follower1']);
  assert.ok(result.queueFile && fs.existsSync(result.queueFile));
  assert.ok(result.approvalTemplate && fs.existsSync(result.approvalTemplate));
  assert.match(fs.readFileSync(result.queueFile, 'utf8'), /No follows were executed/);
});

test('react queue lists relevant posts only and never reacts automatically', async () => {
  const dataDir = tempDataDir();
  const config = loadConfig({ AUTOMOTION_DATA_DIR: dataDir });
  const now = new Date('2026-12-31T00:00:00Z');
  const posts: XPost[] = [
    { id: '9001', author_id: '301', text: 'A detailed thread about Groth16 trusted setup ceremonies and how 1-of-N trust works in practice today.' },
    { id: '9002', author_id: '302', text: 'AIRDROP GIVEAWAY follow back to win free tokens now!!!' },
    { id: '9003', author_id: '100', text: 'My own post about zero knowledge proofs and Circom constraints in detail.' },
  ];
  const users: XUser[] = [
    { id: '301', username: 'zkdev', name: 'ZK Dev', description: 'Circom engineer', created_at: '2024-01-01T00:00:00Z' },
    { id: '302', username: 'bait', name: 'Bait', description: 'airdrop', created_at: '2024-01-01T00:00:00Z' },
  ];
  const client = {
    getMe: async () => ({ id: '100' }),
    searchRecentPosts: async () => posts,
    getUsersByIds: async () => users,
  };
  const result = await buildReactQueue(client, config, emptyState(), '2026-12-31', now);
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0]?.username, 'zkdev');
  assert.ok(result.queueFile && fs.existsSync(result.queueFile));
  assert.match(fs.readFileSync(result.queueFile, 'utf8'), /manual/);
});

test('scoreCandidate rejects low-relevance accounts', () => {
  const user: XUser = { id: '777', username: 'random', name: 'Random', description: 'cooking and travel' };
  assert.equal(scoreCandidate(user, [{ id: '1', text: 'Nice dinner tonight' }]), null);
});

test('XClient dry-run never needs credentials or network', async () => {
  const client = new XClient(loadConfig({ X_LIVE: '0' }));
  const posted = await client.createPost('Dry-run test');
  assert.match(posted.id, /^dry-run-/);
  assert.deepEqual(await client.followUser('1', '2'), { following: true });
});

test('config accepts X_ACCESS_TOKEN and optional OAuth2 refresh credentials', () => {
  const config = loadConfig({
    X_ACCESS_TOKEN: 'access-value',
    X_REFRESH_TOKEN: 'refresh-value',
    X_CLIENT_ID: 'client-id',
    X_CLIENT_SECRET: 'client-secret',
  });
  assert.equal(config.bearerToken, 'access-value');
  assert.equal(config.refreshToken, 'refresh-value');
});

test('app-only Bearer token is detected and getMe uses username lookup', async () => {
  const config = loadConfig({ X_BEARER_TOKEN: 'AAAAAAAAAAAAAAAAAAAAAJC2AwIAAAAAexample' });
  assert.equal(isAppOnlyBearer(config), true);
  assert.equal(
    isAppOnlyBearer(loadConfig({ X_API_KEY: 'a', X_API_SECRET: 'b', X_ACCESS_TOKEN_KEY: 'c', X_ACCESS_TOKEN_SECRET: 'd' })),
    false,
  );

  const originalFetch = globalThis.fetch;
  let calledUrl = '';
  globalThis.fetch = (async (url: string | URL | Request) => {
    calledUrl = String(url);
    return new Response(JSON.stringify({ data: { id: '100', username: 'zkStronger', name: 'zkStronger' } }), { status: 200 });
  }) as typeof fetch;
  try {
    const me = await new XClient(config).getMe();
    assert.equal(me.id, '100');
    assert.match(calledUrl, /\/users\/by\/username\/zkStronger$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('oauth-init builds a PKCE authorize URL for the registered callback', async () => {
  const { runOAuthInit } = await import('../src/commands/oauth.js');
  const result = runOAuthInit({ X_CLIENT_ID: 'my-client-id' });
  assert.match(result.authorizeUrl, /^https:\/\/x\.com\/i\/oauth2\/authorize\?/);
  assert.match(result.authorizeUrl, /code_challenge_method=S256/);
  assert.match(result.authorizeUrl, /offline\.access/);
  assert.equal(new URL(result.authorizeUrl).searchParams.get('redirect_uri'), 'https://zkstronger-automotions.likhonsheikh-9c4.workers.dev/callback');
  assert.throws(() => runOAuthInit({ X_CLIENT_ID: 'my-client-id', GITHUB_ACTIONS: 'true' }), /not in GitHub Actions/);
});

test('refreshAccessToken exchanges refresh token without logging secrets', async () => {
  const originalFetch = globalThis.fetch;
  let calledUrl = '';
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calledUrl = String(url);
    assert.match(String(init?.body ?? ''), /client_id=client-id/);
    return new Response(JSON.stringify({ access_token: 'fresh-token', expires_in: 7200 }), { status: 200 });
  }) as typeof fetch;
  try {
    const { refreshAccessToken } = await import('../src/oauth.js');
    const config = loadConfig({
      X_REFRESH_TOKEN: 'refresh-value',
      X_CLIENT_ID: 'client-id',
      X_CLIENT_SECRET: 'client-secret',
    });
    const result = await refreshAccessToken(config);
    assert.equal(result.accessToken, 'fresh-token');
    assert.match(calledUrl, /\/oauth2\/token$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('follow executor refuses all follows unless Enterprise + approval list are set', async () => {
  const dataDir = tempDataDir();
  fs.writeFileSync(path.join(dataDir, 'approved-follows.json'), '["999"]');
  const dry = await runFollowAllowlist({ dateKey: '2026-12-31', env: { AUTOMOTION_DATA_DIR: dataDir } });
  assert.equal(dry.followed.length, 0);
  assert.equal(dry.blocked.length, 1);
  assert.match(dry.blocked[0]?.reason ?? '', /X_ENTERPRISE_FOLLOW is disabled/);

  const dryEnterprise = await runFollowAllowlist({
    dateKey: '2026-12-31',
    env: { AUTOMOTION_DATA_DIR: dataDir, X_ENTERPRISE_FOLLOW: '1', X_USER_ID: '100' },
    now: new Date('2026-12-31T10:00:00Z'),
  });
  assert.deepEqual(dryEnterprise.followed, ['999']);

  // Next run 5 minutes later must auto-wait (deterministic spacing, no bulk).
  fs.writeFileSync(path.join(dataDir, 'approved-follows.json'), '["999","888"]');
  const tooSoon = await runFollowAllowlist({
    dateKey: '2026-12-31',
    env: { AUTOMOTION_DATA_DIR: dataDir, X_ENTERPRISE_FOLLOW: '1', X_USER_ID: '100' },
    now: new Date('2026-12-31T10:05:00Z'),
  });
  assert.deepEqual(tooSoon.followed, []);
  assert.ok(tooSoon.waitMinutes > 0);

  // After spacing elapses, the next approved ID is followed.
  const later = await runFollowAllowlist({
    dateKey: '2026-12-31',
    env: { AUTOMOTION_DATA_DIR: dataDir, X_ENTERPRISE_FOLLOW: '1', X_USER_ID: '100' },
    now: new Date('2026-12-31T10:16:00Z'),
  });
  assert.deepEqual(later.followed, ['888']);
});
