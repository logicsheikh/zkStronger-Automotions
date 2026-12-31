# zkStronger Automotions

Safe, policy-compliant daily X automations for [@zkStronger](https://x.com/zkStronger), built around zero-knowledge / Circom content and conservative growth.

## What is automated

| Automotion | Schedule | Behaviour |
| --- | --- | --- |
| Daily educational post | 09:17 UTC | One curated, text-only zk/Circom post (≤280 chars, no links or @mentions), deduplicated via state |
| Active zk builder discovery | Daily | Search recent zk/Circom posts, score relevance + activity, write a curated **follow review queue** (≤10/day) for you to follow manually in the X app |
| Follow-back candidate queue | Daily | Read `@zkStronger`'s own followers (Owned Reads), subtract accounts you already follow + suspicious accounts, write `data/queue/follow-back-YYYY-MM-DD.md` and an approval template (≤10/day) |
| Reaction review queue | Daily | Find relevant zk/Circom posts and write `data/queue/react-queue-YYYY-MM-DD.md` for **manual** likes/reposts/replies (≤10/day) |
| Approved follow-back executor | Every 15 min + manual dispatch | Enterprise-only, ≤5/day, ≥15 min deterministic wait between follows, honors `x-rate-limit-reset`, **only** numeric IDs you explicitly approve in `data/approved-follows.json`; no random targets, no unfollows, no churn |
| Manual approved post | Manual dispatch | Publish one reviewed post via `--text` |
| Preflight / CI | Every push & PR | Typecheck, unit tests, content policy validation, dry-run daily |

**Scheduled workflows run live automatically with no manual triggering** (controlled by `AUTOMOTION_PAUSED=1` as the kill switch and `vars.X_DAILY_LIVE=0` to make schedules dry-run). Manual `workflow_dispatch` runs default to dry-run unless you tick `live`.

Note: GitHub can delay cron runs during peak load and automatically disables scheduled workflows after 60 days of repository inactivity — check the Actions tab occasionally.

## Why there is no "200 random active users/day auto-follow"

This is deliberate, not a missing feature:

1. **Technically blocked:** X removed `POST /2/users/:id/following` (and likes/quote-posts) from all self-serve API tiers on **2026-04-20**; it is Enterprise-only now (~$42k+/month).
2. **Policy violation:** X's automation rules prohibit following or unfollowing "in a bulk, aggressive, or indiscriminate manner," plus follow churn and tools claiming to grow followers. The 400/day follow limit is a technical ceiling, not permission.
3. **Account risk:** Enforcement escalates from rate limits and feature limitations (blocking posting/reposting) to account locks and suspension. Browser/cookie scripting of x.com is explicitly prohibited and can cause permanent suspension.

Random mass-following isn't "safe with the right timing" — pacing or randomizing to avoid detection is evasion, not safety. The compliant alternative implemented here is **relevance-scoped discovery + human-approved, low-volume follow-back** through the official API only.

## Setup

1. Create an X developer app at [console.x.com](https://console.x.com) (pay-per-use credits; no free tier since Feb 2026).
2. Use an X OAuth 2.0 app of type **Web app, automated app or bot → Confidential client** with scopes `tweet.read`, `tweet.write`, `users.read`, `offline.access`, and authorize `@zkStronger` using the helper below. Tokens are app-bound: access + refresh tokens must come from the same app as `X_CLIENT_ID` / `X_CLIENT_SECRET`. Refresh tokens are **single-use**; when you see the rotation warning in Actions logs, update `X_REFRESH_TOKEN`.
3. Add repository secrets and variables:

   | Name | Type | Value |
   | --- | --- | --- |
   | `X_API_KEY`, `X_API_SECRET`, `X_ACCESS_TOKEN_KEY`, `X_ACCESS_TOKEN_SECRET` | Secrets | **Recommended:** OAuth 1.0a User Context tokens from console.x.com — long-lived, no callback code, no token refresh. Takes precedence when all four are set |
   | `X_ACCESS_TOKEN` | Secret | OAuth 2.0 **user** access token fallback (`X_BEARER_TOKEN` also accepted; expires ~2h). An `AAAA...` app-only Bearer token can only read — queues work, posting is skipped |
   | `X_REFRESH_TOKEN`, `X_CLIENT_ID`, `X_CLIENT_SECRET` | Secrets | Optional: automatic OAuth2 refresh (`offline.access` scope; single-use refresh tokens) |
   | `X_USER_ID` | Variable | Numeric ID of `@zkStronger` (optional; resolved via `/2/users/me`) |
   | `AUTOMOTION_PAUSED` | Variable | `1` to pause all automations, `0` otherwise |

4. Nothing else is required — the scheduled workflows run live automatically. Set the `AUTOMOTION_PAUSED` variable to `1` to stop everything, or `X_DAILY_LIVE=0` to keep scheduled runs in dry-run.

### Costs (pay-per-use, checked Dec 2026)

- Plain text post: **$0.015** (links raise a post to **$0.20** — hence links are forbidden in `validatePostText`).
- Reading posts: **$0.005** per post returned; reading users: **$0.010** per user; own followers/following (Owned Reads): **$0.001** per user. All three daily queues together are roughly **$1.10/day** when live; dry-run spends nothing.

## Local usage

```bash
npm install
npm test
npm run preflight               # config + policy checks
npm run daily                   # dry-run by default
X_LIVE=1 npm run daily          # publish + discover (uses X_ACCESS_TOKEN / refresh secrets)
node dist/src/cli.js publish --text "A zk tip..."
node dist/src/cli.js follow     # dry-run of approved allowlist; needs X_ENTERPRISE_FOLLOW=1
```

To use the gated auto-follow executor, copy approved numeric user IDs into `data/approved-follows.json` (see `data/approved-follows.example.json`); the daily `data/queue/follow-back-approval-YYYY-MM-DD.json` template makes this easy. Only accounts that genuinely follow/interact with `@zkStronger` should be approved. Automated likes and copying other accounts' follower lists are prohibited by X rules, so the `data/queue/react-queue-YYYY-MM-DD.md` and follow queues are for human review.

## Cloudflare Worker (OAuth callback helper)

`wrangler.jsonc` deploys `worker/index.js` to **`zkstronger-automotions.workers.dev`**, exposing `/callback` to display the short-lived `?code=` from X's OAuth redirect so you can complete `oauth-complete`. It stores no secrets.

Cloudflare Workers Builds settings that match this repo:

- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- Root directory: `/`

### OAuth setup (confidential client)

```bash
X_CLIENT_ID=... X_CLIENT_SECRET=... npm run build && node dist/src/cli.js oauth-init
# open the printed authorize URL as @zkStronger; copy the code shown on /callback
X_CLIENT_ID=... X_CLIENT_SECRET=... node dist/src/cli.js oauth-complete --code <code> --verifier <verifier>
# pipe the printed tokens into gh secret set X_ACCESS_TOKEN / X_REFRESH_TOKEN
```

The app must be **Web app, automated app or bot → Confidential client** with callback URI registered exactly as `https://zkstronger-automotions.likhonsheikh-9c4.workers.dev/callback`. Tokens are app-bound, so they must come from the same app as `X_CLIENT_ID` / `X_CLIENT_SECRET`.

## Data & audit trail

- `data/state.json` — deduplication, daily caps, audit log (90-day retention)
- `data/reports/YYYY-MM-DD.json` — machine-readable daily report
- `data/queue/follow-suggestions-YYYY-MM-DD.md`, `follow-back-YYYY-MM-DD.md`, `react-queue-YYYY-MM-DD.md` — human-review queues
- GitHub Actions uploads reports as artifacts and commits the queue/state on scheduled runs

## Safety guardrails

- Dry-run mode for every write; explicit `X_LIVE=1` required
- `AUTOMOTION_PAUSED=1` global kill switch
- Max 1 post/day (2 hard ceiling), no links, no @mentions, anti-spam text validation
- Max 10 follow suggestions/day, no automated follows from discovery
- Follow executor: Enterprise flag + approval list + ≤5/day cap + ≥15 min spacing + duplicate-follow prevention + no unfollows
- Official X API v2 only — no browser automation, cookie replay, or scraping
- Rate-limit errors surfaced with `x-rate-limit-reset` and converted into automatic cooldown; deterministic pacing only, no detection-evasion jitter
- Least-privilege OAuth scopes recommended: `tweet.read`, `tweet.write`, `users.read`, `offline.access` (extra scopes such as `dm.write` or `like.write` are unnecessary and increase account risk)

## Setting secrets safely

For the simplest unattended setup, generate **OAuth 1.0a User Context** tokens for `@zkStronger` in console.x.com (your app's "Keys and tokens" tab) and set the four secrets via stdin:

```bash
printf %s '<API Key>'            | gh secret set X_API_KEY
printf %s '<API Key Secret>'     | gh secret set X_API_SECRET
printf %s '<Access Token>'       | gh secret set X_ACCESS_TOKEN_KEY
printf %s '<Access Token Secret>'| gh secret set X_ACCESS_TOKEN_SECRET
```

Never paste tokens into chat, issues, or commits. OAuth 2.0 fallback setup:

```bash
gh secret set X_ACCESS_TOKEN
gh secret set X_REFRESH_TOKEN
gh secret set X_CLIENT_ID
gh secret set X_CLIENT_SECRET
gh variable set X_USER_ID --body "<numeric user id>"
gh variable set AUTOMOTION_PAUSED --body "0"
```

The scheduled follow workflow is live by default but does nothing until you add approved IDs in `data/approved-follows.json` (and have an Enterprise app). To pause it, use `AUTOMOTION_PAUSED=1`.
