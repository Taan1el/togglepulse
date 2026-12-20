# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [1.3.0] - 2026-12-20

### Added
- `GET /livez` (the process is up) and `GET /readyz` (the database answers; 503 while shutting down). The container health check uses `/livez`, and `/api/health` stays.
- Flag responses carry a strong `ETag` for the flag's configuration. Rollout, kill switch and delete requests accept `If-Match` and answer 412 when the flag changed; the header stays optional.
- Rate limits on the admin routes and the bulk reads (`RATE_LIMIT_ADMIN_PER_MINUTE`, `RATE_LIMIT_BULK_PER_MINUTE`), with 429 and `Retry-After`. Evaluation is not limited.
- JSON logs on stdout with a request id (`X-Request-Id` is accepted and echoed), credential redaction and `LOG_LEVEL`.
- `TRUST_PROXY` (a hop count) and `CORS_ORIGINS` (exact origins) settings, checked when the server starts.
- A graceful shutdown on SIGTERM and SIGINT, with a 10 second limit.
- The workspace asks the browser to keep its data after the first save and says what the browser answered.
- An error summary that takes focus and links to the fields in both create forms.

### Changed
- Errors are `application/problem+json` with `type`, `title`, `status`, `detail` and `instance`; `success`, `code` and `error` are unchanged.
- Creating a flag or changing a rollout through the API or the demo rejects a fractional percentage such as 0.1 with a 400, the same rule the browser workspace already applies. Flags stored with a fractional rollout by an earlier version still load and evaluate unchanged.
- Request bodies must be `application/json` (415) and are limited per route (413). Bodies, queries and parameters are checked against closed shapes: unknown fields are rejected, and sizes are capped at the limits the browser workspace uses. A kill switch request without a boolean `active` is now a 400 instead of doing nothing.
- CORS is off unless `CORS_ORIGINS` lists origins. Before, every origin was allowed.
- SQLite connections set `synchronous=NORMAL` and a 5 second busy timeout, and the schema version is stored in `user_version`.
- The Dockerfile has a `HEALTHCHECK` against `/livez`, and the container check in CI tests the probes, security headers and a clean stop.

### Fixed
- When browser storage is full or refuses a save, the change stays on screen and exportable and a message says to export a backup and free space, instead of a raw browser error.
- After a dialog closes or a flag is deleted, focus goes to the control that opened the dialog or to the flag list instead of the page body.
- The client reads error responses that are not JSON, such as a proxy error page, as a short message with the status.
- The footer shows the real version instead of 1.0.0.

### Security
- Security headers on every response: HSTS, nosniff, a strict referrer policy, a Permissions-Policy that denies camera, microphone and geolocation, same-origin opener policy, no `X-Powered-By`, no-store on `/api`, and the Pages build's Content-Security-Policy.
- Error responses carry no stack traces, SQL or file paths.

## [1.2.0] - 2026-12-12

### Added
- `GET /api/changes` lists configuration changes, newest first, with optional `flagKey` and `limit` (1 to 500). Creating a flag, changing its rollout, enabled state or kill switch, and deleting it each record the fields that changed with the value before and after. A request that changes nothing records nothing, and a deleted flag keeps its history. The Pages demo records the same changes.
- The console drawer shows the ten latest changes to the selected flag, newest first, and reloads them after each change.

## [1.1.2] - 2026-11-17

### Fixed
- A workspace saved in this browser with a version rule that is not SemVer, such as `1.2.3.4`, opens again instead of failing to load. A notice names each such rule, the rule editor marks its value as invalid, and the rule never matches until the version is corrected. Other changes still save, while exporting flags.json or test-vectors.json asks for the fix first so the exported file can be imported again.

## [1.1.1] - 2026-11-14

### Fixed
- Version rules (`SEMVER_GTE`) follow SemVer 2.0.0 precedence in the editor, the exported evaluator and the server. Before, `2.5.0-beta2` compared as 2.5.2 and `1.0.0-rc10` as 1.0.10, and prereleases ranked above releases. Invalid versions never match.
- Rule values with blank lines, a trailing newline or Windows line endings no longer make Save fail with an index error. Values are trimmed and de-duplicated, and problems are reported by rule number.
- Fractional rollout values such as 0.1 are rejected on import with a message naming the flag and environment, because buckets are whole percents. A workspace saved with a fractional rollout still opens, rounded up to the percent it already served.
- Unsaved rule drafts survive kill switch, rollout and enabled changes, and the editor asks before switching flag or environment discards them.
- The name, description and tags of a local flag can now be edited.
- New local flags start disabled at 0 percent in every environment instead of 100 percent in staging and development.
- Importing flags.json asks before replacing the saved workspace and says how many flags and rules are replaced.
- The exported test vectors include rollout boundary buckets, non-matching cases for every operator and SemVer prerelease cases, and the exported files say the evaluator needs `crypto.subtle`.
- A new version of the offline app reaches open tabs: the page is fetched network first, the cache is filled with fresh copies, and a "Reload" notice appears when an update is ready.
- Downloads keep the file URL alive for ten seconds instead of releasing it immediately.
- The browser storage message names TogglePulse.

## [1.1.0] - 2026-10-31

### Added
- A test that checks every sideways scrolling table wrapper can be focused with the keyboard and has a name, so keyboard users can always scroll tables.
- Automated accessibility tests for the flag matrix, the detail drawer and the new flag dialog, using axe with the WCAG 2 A and AA rules. A test also checks that each kill switch is named by its flag and environment.

### Changed
- New visual identity: a dark switchboard. A search bar sits at the top, flags are rows and environments are columns, and every cell has its own kill switch toggle with the rollout percentage and state beside it.
- Flags with an engaged kill switch are pinned in their own group above the rest.
- The selected flag opens in a drawer on the right with the rollout slider, targeting rules, kill switch and evaluation tester. On phones each flag stacks over its three environments.
- Replaced the Sora, Geist and Geist Mono fonts with Manrope, Onest and Chivo Mono, and removed the stats strip.

## [1.0.0] - 2026-10-02

### Added
- A test that checks every sideways scrolling table wrapper can be focused with the keyboard and has a name, so keyboard users can always scroll tables.
- Express API for feature flags with production, staging and development environments, stored in Node's native SQLite (`node:sqlite`, WAL mode).
- Deterministic percentage rollouts: a user's bucket (0 to 99) comes from a SHA-256 hash of the user ID and flag key, so the same user always lands in the same bucket and raising the percentage only adds users.
- Targeting rules (`EQUALS`, `NOT_EQUALS`, `IN`, `NOT_IN`, `CONTAINS`, `STARTS_WITH`, `SEMVER_GTE`) that are checked before the rollout, and a per-environment kill switch that overrides everything else.
- An evaluation endpoint that records each evaluation in an audit table, with per-flag counters and an audits endpoint.
- React 19 console with a flags table, rollout controls, kill switch, targeting rules and an evaluation tester.
- In-browser demo mode for GitHub Pages that runs the same shared evaluation and validation code against sample data, with a demo bar and a reset control.
- Validation of targeting rules and environment names when creating a flag, and of the initial environment settings.
- Shared `shared/` folder (evaluation logic, a synchronous SHA-256, validation and sample data) used by both the server and the demo.
- Server tests for routes, validation, rules, precedence and bucketing, and client tests for the main flows and the demo, using no real timers.
- MIT license, environment variable examples, a GitHub Pages workflow and a CI workflow that lints, tests, builds, builds the Pages bundle and builds the Docker image on Node 22 and 24.

### Changed
- Redesigned the console as a light interface with one crimson accent: a stats strip, a flags table with status dots and flat rollout meters, a narrow settings column with a separate kill switch panel, and an evaluation tester with its result beside the form.
- Self-hosted the Sora, Geist and Geist Mono fonts and replaced the previous icons with Lucide icons.
- Rewrote the README and removed claims that the code does not back, including unmeasured latency figures and unsupported rule operators.

### Fixed
- Triggering a kill switch no longer wipes the environment's rollout percentage and rules, and releasing it resumes the stored configuration.
- Boolean and numeric fields on the rollout and kill switch endpoints are validated instead of being coerced into stored state.
- Flag creation rejects malformed `environments` input instead of storing it.
- API errors return a stable `code` and a generic message instead of internal exception details, and malformed JSON bodies and unknown API routes return JSON errors.
- The README documented the bucket hash input in the wrong order; it is `userId:flagKey`.
- `npm start` and the Docker image pointed at a build output path that did not exist; both now run `server/dist/server/src/index.js`, and the image serves the built client.
- The SQLite database and WAL files are now ignored by git wherever the server is started from.
- An unknown environment name on the rollout endpoint created a stray environment entry; it is now rejected.
- A non-numeric `limit` on the audits endpoint no longer reaches the database query.
