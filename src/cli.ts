import { runDaily } from './commands/daily.js';
import { runDiscover } from './commands/discover.js';
import { runFollowAllowlist } from './commands/follow.js';
import { runPreflight } from './commands/preflight.js';
import { runPublish } from './commands/publish.js';

const USAGE = `zkStronger automotions — safe X API v2 automations

Usage: node dist/src/cli.js <command> [options]

Commands:
  daily       Daily post + curated follow review queue (dry-run by default)
  publish     Publish one approved post  --text "..."
  discover    Generate follow review queue only (never follows)
  follow      Enterprise allowlist-only auto-follow (<=5/day, disabled by default)
  preflight   Validate config, content policy, and X API identity

Safety flags (env):
  X_LIVE=1                 Enable real writes (default: dry-run)
  AUTOMOTION_PAUSED=1      Kill switch
  X_ENTERPRISE_FOLLOW=1    Enable allowlist-only follow executor (Enterprise only)

Read README.md for setup and X API policy notes.
`;

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  const textArg = args.find((a) => a.startsWith('--text='))?.slice('--text='.length)
    ?? (() => {
      const idx = args.indexOf('--text');
      return idx >= 0 ? args[idx + 1] : undefined;
    })();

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
    case 'follow': {
      console.log(JSON.stringify(await runFollowAllowlist(), null, 2));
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
