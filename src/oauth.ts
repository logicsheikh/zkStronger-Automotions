import type { Config } from './config.js';

export interface RefreshedToken {
  accessToken: string;
  /** X refresh tokens are single-use; if different, update X_REFRESH_TOKEN secret. */
  refreshToken?: string;
  expiresIn?: number;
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
