import path from 'node:path';

export interface Config {
  readonly handle: string;
  readonly bearerToken: string | undefined;
  readonly refreshToken: string | undefined;
  readonly clientId: string | undefined;
  readonly clientSecret: string | undefined;
  readonly apiKey: string | undefined;
  readonly apiSecret: string | undefined;
  readonly accessTokenKey: string | undefined;
  readonly accessTokenSecret: string | undefined;
  readonly userId: string | undefined;
  readonly apiBase: string;
  readonly live: boolean;
  readonly paused: boolean;
  readonly enterpriseFollow: boolean;
  readonly maxPostsPerDay: number;
  readonly maxSuggestionsPerDay: number;
  readonly maxFollowerScan: number;
  readonly maxEnterpriseFollowsPerDay: number;
  readonly minFollowSpacingMinutes: number;
  readonly searchMaxResults: number;
  readonly dataDir: string;
}

/**
 * X secrets are sometimes copied from docs as `"token"`, `Bearer <token>`, or
 * URL-encoded text (%3D for =). Normalize before building Authorization headers
 * so we never send `Bearer Bearer ...`, quotes, or stray whitespace.
 */
export function normalizeCredential(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  let value = raw.trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }
  while (/^bearer\s+/i.test(value)) value = value.replace(/^bearer\s+/i, '').trim();
  value = value.replace(/\s+/g, '');
  if (/%[0-9a-f]{2}/i.test(value)) {
    try {
      const decoded = decodeURIComponent(value);
      if (/^[A-Za-z0-9._~+/-]+=*$/.test(decoded)) value = decoded;
    } catch {
      // keep original if not valid percent-encoding
    }
  }
  return value || undefined;
}

function intEnv(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const apiBase = env['X_API_BASE'] ?? 'https://api.x.com/2';
  if (!/^https:\/\//.test(apiBase)) {
    throw new Error('X_API_BASE must be an https:// URL');
  }

  return {
    handle: 'zkStronger',
    bearerToken: normalizeCredential(env['X_ACCESS_TOKEN']) || normalizeCredential(env['X_BEARER_TOKEN']),
    refreshToken: normalizeCredential(env['X_REFRESH_TOKEN']),
    clientId: normalizeCredential(env['X_CLIENT_ID']),
    clientSecret: normalizeCredential(env['X_CLIENT_SECRET']),
    apiKey: normalizeCredential(env['X_API_KEY']),
    apiSecret: normalizeCredential(env['X_API_SECRET']),
    accessTokenKey: normalizeCredential(env['X_ACCESS_TOKEN_KEY']),
    accessTokenSecret: normalizeCredential(env['X_ACCESS_TOKEN_SECRET']),
    userId: env['X_USER_ID']?.trim() || undefined,
    apiBase: apiBase.replace(/\/+$/, ''),
    live: env['X_LIVE'] === '1',
    paused: env['AUTOMOTION_PAUSED'] === '1',
    enterpriseFollow: env['X_ENTERPRISE_FOLLOW'] === '1',
    maxPostsPerDay: intEnv('X_MAX_POSTS_PER_DAY', 1, 0, 2),
    maxSuggestionsPerDay: intEnv('X_MAX_SUGGESTIONS_PER_DAY', 10, 0, 10),
    maxFollowerScan: intEnv('X_MAX_FOLLOWER_SCAN', 200, 50, 1000),
    maxEnterpriseFollowsPerDay: 5,
    minFollowSpacingMinutes: intEnv('X_MIN_FOLLOW_SPACING_MINUTES', 15, 5, 60),
    searchMaxResults: 50,
    dataDir: path.resolve(env['AUTOMOTION_DATA_DIR'] ?? 'data'),
  };
}

/** X app-only OAuth 2.0 Bearer tokens start with "AAAA" and cannot perform writes. */
export function isAppOnlyBearer(config: Config): boolean {
  const hasOAuth1 = Boolean(config.apiKey && config.apiSecret && config.accessTokenKey && config.accessTokenSecret);
  const hasOAuth2Refresh = Boolean(config.refreshToken && config.clientId);
  return !hasOAuth1 && !hasOAuth2Refresh && Boolean(config.bearerToken?.startsWith('AAAA'));
}

export function hasCredentials(config: Config): boolean {
  return Boolean(
    (config.apiKey && config.apiSecret && config.accessTokenKey && config.accessTokenSecret) ||
      config.bearerToken ||
      (config.refreshToken && config.clientId),
  );
}

export function utcDateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}
