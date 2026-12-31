/**
 * OAuth 2.0 callback helper for @zkStronger automotions.
 * Displays the short-lived authorization code/state from X's redirect so it can
 * be pasted into `node dist/src/cli.js oauth-complete --code ... --verifier ...`.
 * Holds no secrets and performs no token exchange.
 */
const escapeHtml = (value) =>
  value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== '/callback') {
      return new Response(
        `zkStronger automotions callback helper. Open /callback?code=... after authorizing @zkStronger.\n`,
        { headers: { 'content-type': 'text/plain; charset=utf-8' } },
      );
    }

    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const error = url.searchParams.get('error');
    const body = error
      ? `<h1>Authorization failed</h1><p>${escapeHtml(error)}</p>`
      : code
        ? `<h1>Authorization code received</h1>
<p>Run locally (do not paste this code into chat):</p>
<pre>node dist/src/cli.js oauth-complete --code ${escapeHtml(code)} --verifier &lt;your-verifier&gt;</pre>
${state ? `<p>State: <code>${escapeHtml(state)}</code></p>` : ''}
<p>This code expires in ~30 seconds. It is single-use.</p>`
        : `<h1>Waiting for authorization</h1><p>Start with <code>node dist/src/cli.js oauth-init</code> and open the printed URL.</p>`;

    return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><title>zkStronger OAuth callback</title><body>${body}</body></html>`, {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
    });
  },
};
