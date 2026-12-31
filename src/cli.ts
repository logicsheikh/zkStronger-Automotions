import { loadConfig, utcDateKey } from './config.js';
import { runDaily } from './commands/daily.js';
import { runDiscover } from './commands/discover.js';
import { runFollowAllowlist } from './commands/follow.js';
import { buildFollowBackQueue } from './commands/followback.js';
import { runOAuthComplete, runOAuthInit } from './commands/oauth.js';
import { runPreflight } from './commands/preflight.js';
import { runPublish } from './commands/publish.js';
import { buildReactQueue } from './commands/react-queue.js';
import { loadState, appendAudit } from './state.js';
import { XClient } from './x-api.js';

const USAGE = `zkStronger automotions — safe X API v2 automations

Usage: node dist/src/cli.js <command> [options]

Commands:
  daily       Daily post + curated follow review queue (dry-run by default)
  publish     Publish one approved post  --text "..."
  discover    Generate zk-builder follow review queue (never follows)
  followback  Generate follow-back queue from your own followers (read-only)
  react-queue Generate zk post reaction review queue (manual reactions only)
  follow      Enterprise allowlist-only auto-follow (<=5/day, disabled by default)
  oauth-init  Print X OAuth2 authorize URL + PKCE verifier (local only)
  oauth-complete --code <code> --verifier <verifier>  (local only)
  preflight   Validate config, content policy, and X API identity

Safety flags (env):
  X_LIVE=1                 Enable real writes (default: dry-run)
  AUTOMOTION_PAUSED=1      Kill switch
  X_ENTERPRISE_FOLLOW=1    Enable allowlist-only follow executor (Enterprise only)

Read README.md for setup and X API policy notes.
`;

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const argValue = (name: string): string | undefined =>
    args.find((a) => a.startsWith(`--${name}=`))?.slice(`--${name}=`.length)
    ?? (() => {
      const idx = args.indexOf(`--${name}`);
      return idx >= 0 ? args[idx + 1] : undefined;
    })();
  const textArg = argValue('text');

  switch (command) {
    case 'daily': {
      console.log(JSON.stringify(await runDaily(), null, 2));
      break;
    }
    case 'publish': {
      console.log(JSON.stringify(await runPublish({ text: textArg }), null, 2));
      break;
    }
    case 'discover': {
      console.log(JSON.stringify(await runDiscover(), null, 2));
      break;
    }
    case 'followback': {
      const config = loadConfig();
      const dateKey = utcDateKey();
      const state = loadState(config.dataDir);
      const result = await buildFollowBackQueue(new XClient(config), config, state, dateKey);
      appendAudit(config.dataDir, {
        date: dateKey,
        action: 'discover',
        mode: config.live ? 'live' : 'dry-run',
        status: 'ok',
        detail: `${result.candidates.length} follow-back candidates (0 follows executed)`,
      });
      console.log(JSON.stringify(result, null, 2));
      break;
    }
    case 'react-queue': {
      const config = loadConfig();
      const dateKey = utcDateKey();
      const state = loadState(config.dataDir);
      const result = await buildReactQueue(new XClient(config), config, state, dateKey);
      console.log(JSON.stringify(result, null, 2));
      break;
    }
    case 'follow': {
      console.log(JSON.stringify(await runFollowAllowlist(), null, 2));
      break;
    }
    case 'oauth-init': {
      const result = runOAuthInit();
      console.log('Open this URL in a browser signed in as @zkStronger:\n');
      console.log(result.authorizeUrl);
      console.log(`\nExpected state: ${result.state}`);
      console.log(`Save this verifier for oauth-complete: ${result.codeVerifier}`);
      console.log(`\nYour Worker callback (${result.redirectUri}) must display the ?code= query parameter for you to copy.`);
      break;
    }
    case 'oauth-complete': {
      const code = argValue('code');
      const verifier = argValue('verifier');
      if (!code || !verifier) throw new Error('Usage: oauth-complete --code <code> --verifier <verifier>');
      const result = await runOAuthComplete({ code, verifier });
      console.log('Set these with gh secret set via stdin (avoid shell history; do NOT paste into chat):');
      console.log(`  printf %s '${result.accessToken}' | gh secret set X_ACCESS_TOKEN`);
      if (result.refreshToken) console.log(`  printf %s '${result.refreshToken}' | gh secret set X_REFRESH_TOKEN`);
      break;
    }
    case 'preflight':
    case 'check': {
      const result = await runPreflight();
      for (const c of result.checks) console.log(`[${c.status.toUpperCase()}] ${c.name}: ${c.detail}`);
      if (!result.ok) process.exitCode = 1;
      break;
    }
    default:
      console.log(USAGE);
      if (command) process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  console.error(`ERROR: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
