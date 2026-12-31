import crypto from 'node:crypto';
import { loadConfig } from '../config.js';
import { buildAuthorizeUrl, DEFAULT_REDIRECT_URI, exchangeAuthorizationCode } from '../oauth.js';

export interface OAuthInitResult {
  authorizeUrl: string;
  codeVerifier: string;
  state: string;
  redirectUri: string;
}

/** Step 1 of authorizing the app for @zkStronger (run locally, never in Actions). */
export function runOAuthInit(env: NodeJS.ProcessEnv = process.env): OAuthInitResult {
  if (env['GITHUB_ACTIONS'] === 'true') throw new Error('Run oauth-init locally, not in GitHub Actions');
  const config = loadConfig(env);
  if (!config.clientId) throw new Error('X_CLIENT_ID is required');
  const codeVerifier = crypto.randomBytes(48).toString('base64url');
  const state = crypto.randomBytes(16).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  const redirectUri = env['X_REDIRECT_URI']?.trim() || DEFAULT_REDIRECT_URI;
  return {
    authorizeUrl: buildAuthorizeUrl({ clientId: config.clientId, redirectUri, state, codeChallenge }),
    codeVerifier,
    state,
    redirectUri,
  };
}

/** Step 2: exchange the code from the callback for a token pair bound to this OAuth app. */
export async function runOAuthComplete(options: {
  code: string;
  verifier: string;
  env?: NodeJS.ProcessEnv;
}): Promise<{ accessToken: string; refreshToken: string | undefined; expiresIn: number | undefined }> {
  const env = options.env ?? process.env;
  if (env['GITHUB_ACTIONS'] === 'true') throw new Error('Set tokens via gh secret set, never run oauth-complete in Actions');
  const config = loadConfig(env);
  const redirectUri = env['X_REDIRECT_URI']?.trim() || DEFAULT_REDIRECT_URI;
  const result = await exchangeAuthorizationCode({
    config,
    code: options.code,
    codeVerifier: options.verifier,
    redirectUri,
  });
  return { accessToken: result.accessToken, refreshToken: result.refreshToken, expiresIn: result.expiresIn };
}
