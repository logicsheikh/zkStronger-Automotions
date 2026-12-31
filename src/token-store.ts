import fs from 'node:fs';
import path from 'node:path';
import libsodium from 'libsodium-wrappers';

export interface TokenRecord {
  clientId: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
}

const REFRESH_SKEW_MS = 5 * 60 * 1000;

function cachePath(dataDir: string): string {
  return path.join(dataDir, 'oauth2-token.json');
}

/** Read cached token pair for this OAuth app, if still valid past the refresh skew. */
export function readTokenRecord(dataDir: string, clientId: string): TokenRecord | undefined {
  try {
    const record = JSON.parse(fs.readFileSync(cachePath(dataDir), 'utf8')) as Partial<TokenRecord>;
    if (
      record.clientId !== clientId ||
      typeof record.accessToken !== 'string' ||
      typeof record.refreshToken !== 'string' ||
      typeof record.expiresAt !== 'number'
    ) {
      return undefined;
    }
    if (record.expiresAt <= Date.now() + REFRESH_SKEW_MS) return undefined;
    return record as TokenRecord;
  } catch {
    return undefined;
  }
}

/** Persist a rotated token pair so subsequent steps in the same job don't spend the single-use refresh token twice. */
export function writeTokenRecord(dataDir: string, record: TokenRecord): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const target = cachePath(dataDir);
  const tmp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  fs.renameSync(tmp, target);
}

/**
 * Update the X_REFRESH_TOKEN Actions secret after X rotates it (single-use tokens).
 * Uses the workflow's GITHUB_TOKEN when `actions: write` is permitted, or a
 * fine-grained PAT supplied via `X_GH_PAT` / `GH_TOKEN`.
 */
export async function rotateGitHubRefreshSecret(
  refreshToken: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const token = env['X_GH_PAT'] || env['GH_TOKEN'] || env['GITHUB_TOKEN'];
  const repo = env['GITHUB_REPOSITORY'];
  if (!token || !repo) {
    console.warn('X OAuth2 refresh token rotated; update the X_REFRESH_TOKEN secret before the next run');
    return false;
  }
  const apiBase = env['GITHUB_API_URL'] || 'https://api.github.com';
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'Content-Type': 'application/json',
  };
  try {
    await libsodium.ready;
    const keyResponse = await fetch(`${apiBase}/repos/${repo}/actions/secrets/public-key`, {
      headers,
      signal: AbortSignal.timeout(10_000),
    });
    if (!keyResponse.ok) {
      console.warn(`Cannot auto-rotate X_REFRESH_TOKEN (public-key HTTP ${keyResponse.status}); update it manually`);
      return false;
    }
    const { key_id: keyId, key } = (await keyResponse.json()) as { key_id: string; key: string };
    const sealed = libsodium.crypto_box_sealed(
      new TextEncoder().encode(refreshToken),
      Buffer.from(key, 'base64'),
    );
    const putResponse = await fetch(`${apiBase}/repos/${repo}/actions/secrets/X_REFRESH_TOKEN`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ encrypted_value: Buffer.from(sealed).toString('base64'), key_id: keyId }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!putResponse.ok) {
      console.warn(`Cannot auto-rotate X_REFRESH_TOKEN (PUT HTTP ${putResponse.status}); update it manually`);
      return false;
    }
    console.log('[OK] X_REFRESH_TOKEN secret auto-rotated');
    return true;
  } catch (error) {
    console.warn(`Cannot auto-rotate X_REFRESH_TOKEN (${String(error)}); update it manually`);
    return false;
  }
}
