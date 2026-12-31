import crypto from 'node:crypto';

export interface OAuth1Credentials {
  consumerKey: string;
  consumerSecret: string;
  token: string;
  tokenSecret: string;
}

/** RFC 3986 percent-encoding (OAuth 1.0a requires unreserved chars only). */
function pct(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

export function computeOAuth1Signature(options: {
  method: string;
  url: string;
  credentials: OAuth1Credentials;
  timestamp: string;
  nonce: string;
}): string {
  const { method, url, credentials, timestamp, nonce } = options;
  const parsed = new URL(url);
  const params: Array<[string, string]> = [];
  for (const [key, value] of parsed.searchParams.entries()) params.push([key, value]);
  params.push(
    ['oauth_consumer_key', credentials.consumerKey],
    ['oauth_nonce', nonce],
    ['oauth_signature_method', 'HMAC-SHA1'],
    ['oauth_timestamp', timestamp],
    ['oauth_token', credentials.token],
    ['oauth_version', '1.0'],
  );
  params.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const base = [
    method.toUpperCase(),
    pct(`${parsed.protocol}//${parsed.host}${parsed.pathname}`),
    pct(params.map(([k, v]) => `${pct(k)}=${pct(v)}`).join('&')),
  ].join('&');
  const key = `${pct(credentials.consumerSecret)}&${pct(credentials.tokenSecret)}`;
  return crypto.createHmac('sha1', key).update(base).digest('base64');
}

/** Build an OAuth 1.0a User Context Authorization header for X API v2. */
export function buildOAuth1Header(options: {
  method: string;
  url: string;
  credentials: OAuth1Credentials;
  timestamp?: string;
  nonce?: string;
}): string {
  const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000).toString();
  const nonce = options.nonce ?? crypto.randomBytes(16).toString('hex');
  const signature = computeOAuth1Signature({ ...options, timestamp, nonce });
  const c = options.credentials;
  const params = [
    `oauth_consumer_key="${pct(c.consumerKey)}"`,
    `oauth_nonce="${pct(nonce)}"`,
    `oauth_signature="${pct(signature)}"`,
    'oauth_signature_method="HMAC-SHA1"',
    `oauth_timestamp="${timestamp}"`,
    `oauth_token="${pct(c.token)}"`,
    'oauth_version="1.0"',
  ];
  return `OAuth ${params.join(', ')}`;
}
