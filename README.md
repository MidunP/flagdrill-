# FlagDrill

[![CI](https://github.com/MidunP/flagdrill-/actions/workflows/ci.yml/badge.svg)](https://github.com/MidunP/flagdrill-/actions/workflows/ci.yml)
[![Flagsmith](https://img.shields.io/badge/Flagsmith-2.133.0-blue.svg)](https://flagsmith.com)
[![Resilience Score](https://img.shields.io/badge/Resilience-100%25_Hardened-brightgreen.svg)](report.html)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Other tools help you manage flags. FlagDrill proves your app survives when they fail.**

FlagDrill is a CLI chaos-testing harness for applications powered by self-hosted **Flagsmith**. It intentionally breaks flag delivery (total network outages, 5,000 ms API latency, blackholed/hung TCP sockets, startup outages, kill-switch toggles, corrupted remote config, and deleted flags), probes your running application over HTTP, and produces a pass/fail resilience scorecard plus an interactive HTML report.

---

## Executive Summary

Feature flags sit directly on revenue-critical request paths. When flag delivery degrades in production—through network outages, multi-second API latency, blackholed TCP sockets, corrupt remote config payloads, or missing flags—unverified SDK integrations turn minor control-plane incidents into customer-facing `500` outages.

**FlagDrill** turns flag resilience into a repeatable, automated pre-deploy gate:

- **Proves failure survival before production:** Injects real network, socket, startup, and data-plane faults without altering application code.
- **Quantifies SLA compliance:** Measures exact `p95` request latency, kill-switch propagation time (`timeToKillSeconds`), error rate, and a `0–100%` resilience score.
- **Enforces CI/CD quality gates:** Exits `0` (pass), `1` (resilience failure), or `2` (harness error), detects regressions across runs via `flagdrill compare --fail-on-regression`, and publishes interactive HTML scorecards + GitHub Job Summaries.

---

## The Problem

Feature flags sit on the critical request path of modern applications. Teams configure Flagsmith in development where the API responds in 5 ms and always returns clean JSON—and never test what happens in production when:

- Flagsmith becomes unreachable mid-request or while a service is booting
- The Flagsmith API slows to a crawl (5+ seconds per evaluation)
- A remote config string contains malformed JSON or an unexpected type
- A flag is accidentally deleted or an emergency kill-switch is flipped

FlagDrill automates these **fire drills** in Docker Compose or CI so you catch fragile flag integrations before users do.

---

## 30-Second Quickstart

**Prerequisites:** Node.js 20+ (LTS), `pnpm` 9+, and Docker Desktop / Docker Compose.

```bash
# 1. Clone and install workspace dependencies
git clone https://github.com/MidunP/flagdrill-.git
cd flagdrill-
pnpm install

# 2. Start Flagsmith, Postgres, and Toxiproxy
docker compose up -d postgres flagsmith flagsmith-init toxiproxy

# Wait ~30-45s on first boot for Flagsmith DB migrations + superuser bootstrap
# (verify Flagsmith API responds 401 before seeding)

# 3. Seed the Flagsmith project, flags, server key, and Toxiproxy proxy
#    (writes secrets locally to .env; masked in terminal output)
pnpm flagdrill seed

# 4. Build and start both Express demo apps (naive on :4001, hardened on :4002)
docker compose up -d --build checkout-naive checkout-hardened

# 5. Run fire drills against the naive checkout app -> FAILS (exit code 1)
pnpm flagdrill run

# 6. Run fire drills against the hardened checkout app -> PASSES (100% score, exit code 0)
pnpm flagdrill run -c flagdrill.hardened.yml

# 7. Generate self-contained HTML, JSON & Markdown scorecard
pnpm flagdrill report --markdown
```

Open `report.html` in your browser to inspect per-drill measurements, evidence timelines, and code-level fix suggestions.

---

## Architecture

```text
flagdrill CLI ── Admin API (direct :8000) ───────────> Flagsmith (Postgres)
      │                                                       ▲
      ├── Toxiproxy Control API (:8474) ──> Toxiproxy (:8001) │
      │                                           ▲           │
      └── HTTP Probes ──> Target App (:4001/4002) ┴── SDK ────┘
```

- **Target apps** talk to Flagsmith **only through Toxiproxy** (`http://toxiproxy:8001/api/v1/` inside Compose), letting FlagDrill simulate network blackouts and latency without modifying the app.
- **FlagDrill CLI** talks to Flagsmith's Management/Admin API **directly on port `8000`**, bypassing Toxiproxy so kill-switch, bad-config, and restoration calls continue working during simulated outages.

---

## CLI Reference

Run any command locally via `pnpm flagdrill <command>` (or built binary `flagdrill <command>`):

| Command | Purpose | Key Options |
|---|---|---|
| `flagdrill init` | Generates a starter `flagdrill.config.yml` | `--force` |
| `flagdrill seed` | Provisions Flagsmith org/project/env/flag/server key + Toxiproxy proxy, saves `.env` | — |
| `flagdrill list` | Lists all 7 built-in chaos drills and descriptions | — |
| `flagdrill doctor` | Preflight-checks YAML config, Flagsmith Admin API, Toxiproxy proxy, and baseline probes | `-c, --config <path>` |
| `flagdrill run` | Executes chaos drills, persists redacted JSON run artifact, exits `0`/`1`/`2` | `-c <path>`, `-d <ids>`, `-o <path>`, `--json` |
| `flagdrill report` | Generates self-contained `report.html`, `report.json`, and optional `report.md` | `-o <dir>`, `-i <path>`, `--markdown` |
| `flagdrill compare` | Diffs two JSON runs (`baseline` vs `candidate`) for score and per-drill regressions | `--markdown`, `--fail-on-regression`, `--base-label`, `--candidate-label` |

---

## Drills

| ID | Priority | Fault Injected | Pass Criteria | Guaranteed Restore |
|---|---|---|---|---|
| `outage-runtime` | **P0** | Disables Toxiproxy (`enabled: false`) while app is running | No 5xx; responses match last known state or `safeFallback` | Re-enables Toxiproxy & checks baseline |
| `slow-api` | **P0** | Adds `5000 ms` latency toxic via Toxiproxy | Probe `p95` latency stays under `maxP95LatencyMs` with 0 errors | Removes latency toxic & checks baseline |
| `hung-connection` | **P0** | Injects Toxiproxy `timeout=0` toxic (blackholed TCP socket that hangs forever) | App cuts off/bypasses stalled sockets with 0 errors and low `p95` | Removes timeout toxic & checks baseline |
| `kill-switch` | **P0** | Disables flag via Flagsmith Admin API (`enabled: false`) | App reflects `featureOff` within `maxTimeToKillSeconds`; reports time-to-kill | Re-enables flag & checks baseline |
| `outage-startup` | **P1** | Disables Toxiproxy, then executes `target.restartCommand` | App boots within 15s, no 5xx, serves `safeFallback` | Re-enables Toxiproxy & waits for recovery |
| `bad-config` | **P1** | Sets remote config to malformed JSON, then a wrong-type string | No 5xx; uses `safeFallback` instead of leaking corrupt config | Restores original state & value |
| `flag-missing` | **P1** | Deletes the feature from Flagsmith (**destructive**, gated) | No 5xx; falls back to declared `safeFallback` | Recreates feature + all env states |

> **Runner invariants ([`packages/core/src/runner.ts`](packages/core/src/runner.ts)):**
> - Runs a healthy baseline probe before every drill (`ERROR` if pre-flight fails, never `FAIL`).
> - Executes `restore()` inside a `finally` block (plus `SIGINT` handler resets Toxiproxy) and verifies baseline recovery afterwards.
> - Exit codes: `0` = all executed passed, `1` = at least one `FAIL`, `2` = at least one `ERROR`.

---

## How Flagsmith Is Used

FlagDrill exercises Flagsmith from both sides—**SDK resilience inside the app** and **Management API automation in the chaos controller**:

| Capability | Flagsmith Feature / API Used | File Path |
|---|---|---|
| **Auth Bootstrap** | `POST /api/v1/auth/login/` exchanges credentials for `Token` auth | [`packages/flagsmith-admin/src/client.ts`](packages/flagsmith-admin/src/client.ts) |
| **Org, Project & Env Provisioning** | `GET/POST /api/v1/organisations/`, `/projects/`, `/environments/` | [`packages/flagsmith-admin/src/client.ts`](packages/flagsmith-admin/src/client.ts), [`packages/cli/src/commands/seed.ts`](packages/cli/src/commands/seed.ts) |
| **Feature & Remote Config Setup** | `GET/POST /api/v1/projects/{id}/features/` with `initial_value` JSON | [`packages/cli/src/commands/seed.ts`](packages/cli/src/commands/seed.ts) |
| **Server-Side SDK Key Creation** | `GET/POST /api/v1/environments/{key}/api-keys/` creating `ser.*` key | [`packages/flagsmith-admin/src/client.ts`](packages/flagsmith-admin/src/client.ts), [`packages/cli/src/commands/seed.ts`](packages/cli/src/commands/seed.ts) |
| **Direct Feature State Mutation** | `GET/PATCH /api/v1/environments/{key}/featurestates/{id}/` (used by `kill-switch` and `bad-config`) | [`packages/drills/src/kill-switch.ts`](packages/drills/src/kill-switch.ts), [`packages/drills/src/bad-config.ts`](packages/drills/src/bad-config.ts) |
| **Feature Snapshot & Recreate** | `DELETE /api/v1/projects/{id}/features/{fid}/` + recreation across all environments | [`packages/drills/src/flag-missing.ts`](packages/drills/src/flag-missing.ts) |
| **Naive SDK Pattern (Anti-Pattern)** | `@flagsmith/nodejs` remote evaluation per request, no `defaultFlagHandler`, unvalidated `JSON.parse` | [`examples/checkout-naive/src/index.ts`](examples/checkout-naive/src/index.ts) |
| **Hardened SDK Pattern** | `@flagsmith/nodejs` with `enableLocalEvaluation: true`, `ser.*` key, `environmentRefreshIntervalSeconds: 5`, `requestTimeoutSeconds: 1`, `retries: 1`, `DefaultFlag`, Zod validation | [`examples/checkout-hardened/src/index.ts`](examples/checkout-hardened/src/index.ts) |

See [`docs/api-notes.md`](docs/api-notes.md) for verified Flagsmith Management API and SDK type details.

---

## Pointing FlagDrill at Your Own App

FlagDrill is completely app-agnostic—all target URLs, HTTP probes, thresholds, and flag keys live in YAML:

1. Generate a config template:
   ```bash
   pnpm flagdrill init
   ```
2. Point your application's Flagsmith SDK `apiUrl` at Toxiproxy (`http://localhost:8001/api/v1/` or `http://toxiproxy:8001/api/v1/`).
3. Edit `flagdrill.config.yml` for your service:
   ```yaml
   target:
     baseUrl: "http://localhost:8080"
     restartCommand: "docker compose restart my-api" # optional (needed for outage-startup)

   flagsmith:
     apiUrl: "http://localhost:8000"
     projectId: 1
     environmentKey: "${FLAGSMITH_ENV_KEY}"
     featureKey: "my_feature_flag"

   toxiproxy:
     url: "http://localhost:8474"
     proxyName: "flagsmith"

   probes:
     - method: GET
       path: "/api/status"
       expectedStatus: 200
       featureOn:
         enabled: true
       featureOff:
         enabled: false
       safeFallback:
         enabled: false

   thresholds:
     maxP95LatencyMs: 2000
     maxTimeToKillSeconds: 30

   allowDestructive: false
   ```
4. Verify connectivity and run drills against your app:
   ```bash
   pnpm flagdrill list
   pnpm flagdrill doctor -c flagdrill.config.yml
   pnpm flagdrill run -c flagdrill.config.yml
   pnpm flagdrill report --markdown
   pnpm flagdrill compare ./artifacts/naive/report.json ./artifacts/hardened/report.json
   ```

---

## Safety & Secret Hygiene

- **NEVER run FlagDrill against production Flagsmith or production applications.**
  - `outage-runtime`, `hung-connection`, and `outage-startup` disable or stall the Toxiproxy listener, severing flag delivery for **every client** routed through that proxy.
  - `slow-api` adds 5,000 ms latency to all proxy traffic.
  - `bad-config` and `kill-switch` mutate live feature flag states in the configured Flagsmith environment.
- **`flag-missing` is doubly gated:**
  - It is `SKIPPED` unless `allowDestructive: true` is explicitly set in config.
  - Even when enabled, FlagDrill refuses to delete a feature unless the Flagsmith project name contains `"drill"` (e.g., `flagdrill-demo`), preventing accidental deletion across environments in a real project.
- **Secrets hygiene & redaction:** Never commit `.env` or API tokens. Config YAML supports `${ENV_VAR}` placeholders, `flagdrill seed` masks keys in console output, and `@flagdrill/core` + `@flagdrill/report` automatically redact `Bearer ...`, `Token ...`, and `ser.*` key patterns from persisted `.flagdrill/last-run.json`, `report.json`, `report.html`, and `report.md` artifacts.
- **Graceful signal cleanup:** `SIGINT` and `SIGTERM` trigger best-effort `POST /reset` on Toxiproxy and warn if a state-mutating Flagsmith drill was interrupted.

---

## Limitations & Scope

- **Feature Versioning v2 supported:** Direct `PATCH /featurestates/{id}/` is used by default; when Flagsmith returns a Feature Versioning v2 HTTP `400` error, FlagDrill automatically falls back to creating and immediately publishing a new version via `POST /api/v1/environments/{environmentId}/features/{featureId}/versions/` (`publish_immediately: true`). (Note: environments with mandatory Change Requests enabled still require manual review.)
- **Multi-flag matrix sweeps:** Configure `flagsmith.featureKey` for a single flag or `flagsmith.featureKeys: [flag_a, flag_b]` to sweep multiple feature flags sequentially in one run.
- **Local-evaluation refresh window:** `bad-config` and `flag-missing` default to a 7s observation window (`thresholds.observeWindowSeconds`, default `7`) so apps with short local-eval refresh intervals observe the mutated state. Configure `thresholds.observeWindowSeconds` if your app uses a longer polling interval.
- **Single Toxiproxy proxy per run:** Each run targets one Toxiproxy proxy (`toxiproxy.proxyName`) and evaluates all endpoints defined in `probes[]` (supporting custom `headers`, request `body`, and nested JSON assertions).
- **Standalone compiled CLI:** Run `pnpm flagdrill <cmd>` during development or `pnpm build && node packages/cli/dist/index.js <cmd>` using compiled `dist/` exports.
- **Intentionally out of scope:** Environment comparison/drift detection, flag dependency graphs, flag combination exploration, FlagDrill database/auth, VS Code extensions, dashboard replacements, and AI/LLM features.

---

## Tests & CI

```bash
# Typecheck, strict lint (unused locals/params & switch checks), and build all packages
pnpm typecheck
pnpm lint
pnpm build

# Unit tests across all 6 tested workspace packages
pnpm test

# Real integration test against the live Docker Compose stack
pnpm test:integration
```

GitHub Actions workflow [`.github/workflows/drill.yml`](.github/workflows/drill.yml) runs typechecks, strict lint, workspace builds, unit tests, spins up the Compose stack, runs `flagdrill doctor`, integration tests, full drill runs against both demo apps, publishes a comparison scorecard to `$GITHUB_STEP_SUMMARY`, and uploads `report.html`, `report.json`, and `report.md` as build artifacts.

---

## Note on AI Assistance

AI coding assistance was used during the Toggle Wars hackathon to accelerate scaffolding, TypeScript boilerplate, and documentation. All Flagsmith Management API endpoints, `@flagsmith/nodejs` SDK options (`sdk/types.d.ts`, `sdk/index.js`, `sdk/models.js`), Toxiproxy API calls, Docker Compose containers, unit tests, and live chaos drill results were directly verified against real running services and official documentation.
