import type { Config } from './config.js';

export interface RefreshedToken {
  accessToken: string;
  /** X may rotate refresh tokens; if different, update X_REFRESH_TOKEN secret. */
  refreshToken?: string;
  expiresIn?: number;
}

/** Exchange an OAuth 2.0 refresh token for a fresh user access token. */
export async function refreshAccessToken(config: Config): Promise<RefreshedToken> {
  if (!config.refreshToken || !config.clientId || !config.clientSecret) {
    throw new Error('Refresh requires X_REFRESH_TOKEN, X_CLIENT_ID and X_CLIENT_SECRET secrets');
  }
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: config.refreshToken,
  });
  const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
  const response = await fetch(`${config.apiBase}/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basic}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  if (!response.ok) {
    throw new Error(`X OAuth2 token refresh failed (${response.status}); re-authorize the app in console.x.com`);
  }
  const json = (await response.json()) as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!json.access_token) throw new Error('X OAuth2 token refresh returned no access_token');
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresIn: json.expires_in,
  };
}
