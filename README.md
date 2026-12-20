# TogglePulse

## Use it with your own data

On the hosted app, select **Your workspace**. Create a flag or import a versioned `flags.json`, then edit the name, description and tags, environment state, percentage rollout, kill switches, and ordered targeting rules. New flags start disabled at 0 percent in every environment. Importing a file replaces the whole workspace, so the app first states how many flags and rules are replaced and asks you to confirm. Changes save in IndexedDB. Sample reset is separate. Stale tabs must reload before saving so they cannot silently overwrite newer changes. Export a backup before clearing browser data; storage is unencrypted and may be evicted.

The Pages app makes no requests to other hosts and needs no account or API key. Files are never uploaded. A same-origin Content Security Policy is injected only in the Pages build. A scoped manifest and versioned cache include the app, worker, and self-hosted fonts; after a successful visit it works offline and can be installed through your browser's app menu. The app page is fetched from the network first and the cached copy is used only when offline. When a new version has installed in the background, a notice says "A new version is ready." and a **Reload** button switches to it; nothing reloads on its own, so unsaved input is never lost.

Use the single **Export** control with each of its three formats:

1. **flags.json**: `{ "version": 1, "bucketing": "sha256-32be-mod100", "flags": [...] }`. Each flag includes key, name, description, tags, and complete `production`, `staging`, and `development` configs. Each config includes `enabled`, `killSwitchActive`, `rolloutPercentage`, and ordered `rules`. Import this file to keep editing in another browser. Unknown fields are stripped; invalid files preserve saved flags. A [synthetic example](fixtures/flags.json) is included. Rollout percentages must be whole numbers from 0 to 100; a value such as 0.1 is rejected with a message naming the flag and environment. (A workspace saved by an earlier version with a fractional rollout opens with the value rounded up to the whole percent it already served, and says so.) Limit: 4 MiB, 200 flags, 50 rules per environment, 20 values per rule. Files of at least 256 KiB parse in a worker.
2. **evaluate.js**: a standalone ES module with no package dependencies. It uses built-in WebCrypto and UTF-8 encoding, so evaluation is asynchronous and requires a secure browser context (HTTPS or localhost), or a modern runtime with WebCrypto. The editor's **Try it** panel imports this exact module; no generated code is evaluated in the page.
3. **test-vectors.json**: the exact flags snapshot, sample contexts, rule probes, and expected results. It also carries `conformance` groups, each with its own small flags file: users whose bucket equals the rollout percent and just below it at 0, 1, 50, 99 and 100 percent, a matching and a non-matching case for every operator (including missing attributes), and SemVer prerelease cases, so a port with the wrong comparison fails. The file's `notes` repeat that the evaluator needs `crypto.subtle`. It travels with the evaluator so consumers can check behavior before using their own contexts. Export again after changing flags; vectors describe that snapshot, not future edits.

```js
import { evaluate } from './evaluate.js';
// Load your validated flags.json through your application's normal configuration path.
const result = await evaluate(flags, 'checkout_beta', 'production', {
  userId: 'visitor-42', attributes: { role: 'beta_tester', country: 'EE' }
});
```

The evaluator expects the validated schema above. Buckets are the first unsigned big-endian 32 bits of SHA-256(`userId + ':' + flagKey`), modulo 100. Environment is not in the hash, so the same user and flag have the same bucket in every environment. Compare that integer against the rollout percentage. Kill switch wins, then disabled state, then the first matching rule, then rollout. Unknown flags or environments return false. Rules compare string values case-insensitively; missing attributes never match, even for negative operators. `SEMVER_GTE` follows SemVer 2.0.0 precedence: numeric major.minor.patch (missing parts are 0, one leading `v` is allowed), a prerelease ranks below the same version without one, prerelease identifiers compare numerically when numeric and lexically otherwise (numeric below alphanumeric, a shorter set below a longer one), and build metadata is ignored. Text compares case-insensitively like every other operator. A version that is not valid SemVer, on either side, never matches. Rule drafts take effect only after **Save rules**. Changing the kill switch, rollout or enabled state keeps an unsaved draft; switching flag or environment asks before discarding it. Rule values are entered one per line: any line ending is accepted, each value is trimmed, blank lines are dropped and exact duplicates are removed.

The workspace is a static-file editor, not a live service: it does not push changes to applications or provide runtime telemetry. Contexts and test results stay in memory. Flag files and rules are readable by anyone who receives them; keep secrets and authorization checks elsewhere. The existing sample console and optional Express service remain available.

TogglePulse is a feature flag service. Teams use it to turn features on for a percentage of users, target specific groups with rules, and switch a feature off in one environment with a kill switch, without redeploying. It has an Express API with SQLite storage and a React console for managing flags and testing what a user would get.

[![CI](https://github.com/Taan1el/togglepulse/actions/workflows/ci.yml/badge.svg)](https://github.com/Taan1el/togglepulse/actions/workflows/ci.yml)
[![Pages](https://github.com/Taan1el/togglepulse/actions/workflows/pages.yml/badge.svg)](https://github.com/Taan1el/togglepulse/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Live demo:** https://taan1el.github.io/togglepulse/

The demo runs entirely in your browser. The same evaluation and validation code the server uses runs against a fixed set of sample flags held in memory, so it needs no backend. Reloading the page or choosing "Reset sample data" returns to the starting data.

## Screenshots

![Toggle matrix with flags as rows, environments as columns and the detail drawer](docs/screenshots/01-dashboard.png)

More screenshots: [flag settings with rules and the kill switch](docs/screenshots/02-flag-settings.png), [the evaluation tester with a result](docs/screenshots/03-evaluation-tester.png), [the console at phone width, with each flag stacked over its three environments](docs/screenshots/04-mobile.png), [the change history in the drawer after a rollout change and a kill switch](docs/screenshots/05-change-history.png).

## Features

- **Percentage rollouts** per environment (`production`, `staging`, `development`). A user's bucket is a number from 0 to 99 derived from a SHA-256 hash, and the flag is on when the bucket is below the rollout percentage.
- **Targeting rules** with the operators `EQUALS`, `NOT_EQUALS`, `IN`, `NOT_IN`, `CONTAINS`, `STARTS_WITH` and `SEMVER_GTE`. Rules are checked in order and the first match decides.
- **Kill switch** per flag and environment. It forces the flag off and keeps the stored rollout and rules, so releasing it resumes the previous configuration.
- **Evaluation endpoint** that returns the result, the reason and the bucket, and records each evaluation in an audit table with per-flag counters.
- **Change history** for every flag. Creating a flag, changing its rollout, enabled state or kill switch, and deleting it each write a change record in the same transaction as the change, with the value before and after for each field. A request that changes nothing records nothing, and the history of a deleted flag is kept.
- **Console** on a dark ground: a command bar to filter flags, a toggle matrix with one row per flag and one column per environment (kill switch toggle, rollout percentage and state in every cell), a pinned group for flags with an engaged kill switch, and a right-side drawer with the rollout slider, the read-only rules table, the kill switch, the evaluation tester and the ten latest changes to the selected flag.
- **GitHub Pages demo** with deterministic sample data.

## Getting started

### Prerequisites
- Node.js 22.5 or newer (`node:sqlite` needs 22.5+). CI runs on Node 22 and 24.
- npm 10 or newer

### Install
```bash
git clone https://github.com/Taan1el/togglepulse.git
cd togglepulse
npm install
```

### Run
```bash
npm run dev
```
This starts the API on port 4000 and the Vite dev server on port 5173. Open **http://localhost:5173**. On first start the server creates `data/togglepulse.db` in its working directory and seeds four sample flags.

### Environment variables
No variable is required for the defaults above.

| Variable | Used by | Default | Purpose |
|---|---|---|---|
| `PORT` | server | `4000` | Port the Express server listens on. See `server/.env.example`. |
| `VITE_API_TARGET` | client, dev only | `http://localhost:4000` | Where the Vite dev server proxies `/api` when the server uses another port. See `client/.env.example`. |

`VITE_DEMO_MODE` is set by `npm run build:pages` itself and should not be set by hand.

### Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Server (tsx watch) and client (Vite) together |
| `npm run lint` | Type-check server and client (`tsc --noEmit`) |
| `npm test` | Server and client test suites |
| `npm run build` | Compile the server to `server/dist` and bundle the client to `client/dist` |
| `npm run build:pages` | Bundle the client in demo mode with the `/togglepulse/` base path |
| `npm start --workspace=server` | Run the compiled server (after `npm run build`) |

## How it works

### Evaluation order

For one flag, one environment and one user context, the first rule that applies decides:

1. No configuration for that environment name: off (`DEFAULT_OFF`).
2. Kill switch on: off (`KILL_SWITCH`).
3. Environment disabled: off (`DISABLED`).
4. Targeting rules, in order: the first match returns that rule's `serveValue` (`RULE_MATCH`).
5. Percentage rollout: on when `bucket < rolloutPercentage` (`ROLLOUT_BUCKET`).

Rule comparisons are case-insensitive. `userId` can be used as a rule attribute; other attributes come from the request's `attributes` object. A missing attribute never matches, including for `NOT_EQUALS` and `NOT_IN`.

### Bucketing and stickiness

```
bucket = first 4 bytes of SHA-256("<userId>:<flagKey>") read as a big-endian unsigned integer, modulo 100
```

- The result depends only on the user ID and the flag key. It does not depend on the rollout percentage, on the server, or on any stored assignment, so the same user gets the same bucket on every evaluation and every node.
- Raising a percentage from 10 to 25 keeps everyone who was in at 10 and adds more users; lowering it removes users from the top down. This holds as long as the flag key and the rules do not change. A matching rule, a kill switch or a disabled environment takes priority over the bucket.
- Different flag keys hash differently, so being early in one rollout says nothing about another.
- Buckets are close to evenly spread, but with a small number of users the enabled share can differ noticeably from the percentage.
- No assignment is stored. Each evaluation does record an audit row and increments the flag's counter.

### Project layout

```
shared/    Types, evaluation logic, a synchronous SHA-256, validation and sample data.
           Used by the server and by the browser demo.
server/    Express app: routes, controller, FlagService, repository, SQLite schema and seed
client/    React 19 + Vite console, demo data layer (src/services/demoApi.ts), tests
docs/      Architecture decision records and screenshots
```

The client imports its data functions from `client/src/services/index.ts`, which uses the real API normally and the in-browser adapter in the Pages build.

## API reference

Base path `/api`. Responses are `{ "success": true, "data": ... }` or `{ "success": false, "code": "...", "error": "..." }`.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Service health check |
| `GET` | `/api/flags` | List flags, newest update first |
| `POST` | `/api/flags` | Create a flag |
| `GET` | `/api/flags/:key` | Get one flag with its environments and rules |
| `PATCH` | `/api/flags/:key/rollout` | Update `rolloutPercentage`, `enabled` or `killSwitchActive` for an `environment` |
| `POST` | `/api/flags/:key/killswitch` | Body `{ "environment": "production", "active": true }` |
| `POST` | `/api/flags/:key/evaluate` | Body `{ "environment": "production", "context": { "userId": "u1", "attributes": { "country": "EE" } } }` |
| `DELETE` | `/api/flags/:key` | Delete a flag and its evaluation audit rows; its change history is kept |
| `GET` | `/api/flags/:key/stats` | Counts of evaluations, true results and kill switch results |
| `GET` | `/api/audits` | Recent evaluations, optionally `?flagKey=` and `?limit=` (default 50, at most 500) |
| `GET` | `/api/changes` | Configuration changes, newest first, optionally `?flagKey=` and `?limit=` (a whole number from 1 to 500, default 50; anything else is a 400) |

### Creating a flag

`key` and `name` are required. The key is trimmed, lowercased, and every character other than letters, digits, `_` and `-` becomes `_`. `tags` must be an array. `environments` may contain `production`, `staging` and `development` objects with `enabled`, `killSwitchActive` (booleans), `rolloutPercentage` (a whole number from 0 to 100; a fraction such as 0.1 is a 400 because buckets are whole percents) and `rules`. Each rule needs a unique string `id`, an `attribute`, an `operator` from the list above, an array of string `values` and a boolean `serveValue`. Omitted fields default to enabled, kill switch off, no rules, and 0% in production and 100% in staging and development. The rollout endpoint takes whole percents too, clamps whole numbers outside 0 to 100 instead of rejecting them, and only accepts the three environment names. A flag stored by an earlier version with a fractional rollout still loads and evaluates as before.

Rules can only be set when a flag is created. There is no endpoint or console control for editing them afterwards.

### Change history

`GET /api/changes?flagKey=checkout_v2&limit=2` returns records like these. `action` is `created`, `updated` or `deleted`; `environment` and `changes` are filled for updates only, and `changes` lists `enabled`, `killSwitchActive` and `rolloutPercentage` in that order when they changed. A clamped rollout is recorded as the value that was stored.

```json
[
  {
    "id": "chg_4f1c2a9b7d03",
    "flagKey": "checkout_v2",
    "action": "updated",
    "environment": "production",
    "changes": [{ "field": "rolloutPercentage", "from": 35, "to": 60 }],
    "timestamp": "2026-12-11T11:13:05.214Z"
  },
  {
    "id": "chg_9a03b6e1c254",
    "flagKey": "checkout_v2",
    "action": "created",
    "environment": null,
    "changes": [],
    "timestamp": "2026-10-01T08:56:00.000Z"
  }
]
```

The Pages demo keeps the same records in memory, starting with one `created` record per sample flag.

### Errors

| HTTP status | Code | Meaning |
|---|---|---|
| 400 | `VALIDATION_ERROR` | The request failed validation |
| 400 | `INVALID_JSON` | The body is not valid JSON |
| 404 | `NOT_FOUND` | The flag or the route does not exist |
| 500 | `INTERNAL_ERROR` | Unexpected failure; the message is generic and details stay in the server log |

## Testing

```bash
npm test
```

- Server (Vitest and supertest, in-memory SQLite): routes, validation, error contract, rule operators, evaluation precedence, kill switch behavior, change records for every write and the `/api/changes` limit rules, bucketing against `node:crypto`, and the rollout superset property.
- Client (Vitest and Testing Library): the console flows (matrix, environment cells, filter, rollout, kill switch, tester, change history, create and delete) against a mocked `fetch`, the demo data layer and its change history, the demo bar, and the count helper.
- Accessibility: the client suite also runs automated axe checks (WCAG 2 A and AA rules) on the flag matrix, the detail drawer and the new flag dialog. jsdom cannot compute colors, so color contrast is checked outside the test suite.

No test waits on real timers.

## Deployment

### Docker

```bash
docker compose up --build
```

The image builds the server and the client, runs as the unprivileged `node` user, and serves the built client and the API on **http://localhost:4000**. The compose file keeps the SQLite database in the `togglepulse-data` volume mounted at `/app/data`.

### GitHub Pages

`.github/workflows/pages.yml` builds `npm run build:pages` on every push to `main` and uploads `client/dist`. The deploy job is skipped while the repository is private and publishes to `https://taan1el.github.io/togglepulse/` once it is public.

## Design notes and limitations

- The interface follows a utilitarian layout: one crimson accent, flat meters with the value printed next to them, status shown as a dot plus text, and no gradients or animation.
- There is no authentication. Anyone who can reach the API can change flags, so run it behind your own access control.
- It is a single-node service backed by one SQLite file. Running several instances would need a shared database.
- Every evaluation writes an audit row and the table is never pruned.
- Change records cover creating and deleting a flag and its rollout, enabled state and kill switch. They do not say who made a change, because there is no authentication, and like evaluation audit rows they are never pruned.
- Clients are not notified of changes. Each evaluation reads the current stored configuration.
- Evaluation latency has not been measured, so no figure is claimed.
- The demo keeps its data in memory only.

## Roadmap

- Edit targeting rules in the API and the console.
- API keys for write requests.
- Prune old evaluation audit rows and change records.
- Record who made each configuration change once write requests need an API key.
- Client libraries for evaluating flags from application code.

## License

MIT. See [LICENSE](LICENSE).
