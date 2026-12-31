import type { Config } from './config.js';

export interface RefreshedToken {
  accessToken: string;
  /** X refresh tokens are single-use; if different, update X_REFRESH_TOKEN secret. */
  refreshToken?: string;
  expiresIn?: number;
}

export const DEFAULT_REDIRECT_URI = 'https://zkstronger-automotions.likhonsheikh-9c4.workers.dev/callback';
export const DEFAULT_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'offline.access'];

export function buildAuthorizeUrl(options: {
  clientId: string;
  redirectUri: string;
  state: string;
  codeChallenge: string;
  scopes?: string[];
}): string {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: options.clientId,
    redirect_uri: options.redirectUri,
    scope: (options.scopes ?? DEFAULT_SCOPES).join(' '),
    state: options.state,
    code_challenge: options.codeChallenge,
    code_challenge_method: 'S256',
  });
  return `https://x.com/i/oauth2/authorize?${params.toString()}`;
}

/** Exchange an authorization code (PKCE) for a user token pair (confidential client). */
export async function exchangeAuthorizationCode(options: {
  config: Config;
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<RefreshedToken> {
  const { config, code, codeVerifier, redirectUri } = options;
  if (!config.clientId) throw new Error('X_CLIENT_ID is required');
  const body = new URLSearchParams({
    client_id: config.clientId,
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier,
  });
  const headers: Record<string, string> = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (config.clientSecret) {
    headers['Authorization'] = `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`;
  }
  const response = await fetch(`${config.apiBase}/oauth2/token`, {
    method: 'POST',
    headers,
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    let detail = response.statusText;
    try {
      const err = (await response.json()) as { error?: string; error_description?: string };
      detail = [err.error, err.error_description].filter(Boolean).join(': ') || detail;
    } catch {
      // non-JSON error body
    }
    throw new Error(`X OAuth2 code exchange failed (${response.status} ${detail})`);
  }
  const json = (await response.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!json.access_token) throw new Error('X OAuth2 code exchange returned no access_token');
  return { accessToken: json.access_token, refreshToken: json.refresh_token, expiresIn: json.expires_in };
}

/** Exchange an OAuth 2.0 refresh token for a fresh user access token. */
export async function refreshAccessToken(config: Config): Promise<RefreshedToken> {
  if (!config.refreshToken || !config.clientId) {
    throw new Error('Refresh requires X_REFRESH_TOKEN and X_CLIENT_ID secrets');
  }
  const body = new URLSearchParams({
    client_id: config.clientId,
    grant_type: 'refresh_token',
    refresh_token: config.refreshToken,
  });
  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded',
  };
  if (config.clientSecret) {
    headers['Authorization'] = `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`;
  }

  const response = await fetch(`${config.apiBase}/oauth2/token`, {
    method: 'POST',
    headers,
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    let detail = response.statusText;
    try {
      const err = (await response.json()) as { error?: string; error_description?: string };
      detail = [err.error, err.error_description].filter(Boolean).join(': ') || detail;
    } catch {
      // non-JSON error body
    }
    throw new Error(`X OAuth2 token refresh failed (${response.status} ${detail}); re-authorize the app in console.x.com if invalid_grant`);
  }
  const json = (await response.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!json.access_token) throw new Error('X OAuth2 token refresh returned no access_token');
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresIn: json.expires_in,
  };
}
