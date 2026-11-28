# FlagDrill API Notes

> Written during Phase 0 verification. All findings are from official sources.
> Last updated: 2026-11-27

---

## 1. Flagsmith Node.js SDK

### Package

| Item | Value | Source |
|------|-------|--------|
| NPM package | `@flagsmith/nodejs` | [npmjs.com/@flagsmith/nodejs](https://www.npmjs.com/package/@flagsmith/nodejs) |
| Deprecated old name | `flagsmith-nodejs` — do not use | Flagsmith docs |
| Repository | [github.com/Flagsmith/flagsmith-nodejs-client](https://github.com/Flagsmith/flagsmith-nodejs-client) | GitHub |

### Constructor options (confirmed from `@flagsmith/nodejs@9.5.0` `sdk/types.d.ts` & `sdk/index.js`)

```typescript
import { Flagsmith, DefaultFlag } from '@flagsmith/nodejs';

const flagsmith = new Flagsmith({
  // Required: server-side key (must start with 'ser.') for local evaluation
  environmentKey: process.env.FLAGSMITH_SERVER_KEY!,

  // Custom API base URL — point this at Toxiproxy for demo apps
  apiUrl: 'http://localhost:8001/api/v1/',

  // Local evaluation: downloads the entire environment document lazily on first use,
  // evaluates flags in-process, and polls in background.
  enableLocalEvaluation: true,

  // How often (seconds) to re-fetch the environment document (default: 60)
  environmentRefreshIntervalSeconds: 5,

  // Network request timeout in seconds (default: 10)
  requestTimeoutSeconds: 1,

  // Failed request retry count (default: 3) and delay in ms (default: 1000)
  retries: 1,
  requestRetryDelayMilliseconds: 100,

  // Called when evaluation fails or a flag name is not found (instead of throwing)
  defaultFlagHandler: (featureName: string) =>
    new DefaultFlag(JSON.stringify({ maxItems: 1, theme: 'default' }), false),
});
```

### Verified SDK behaviours (`@flagsmith/nodejs@9.5.0`)

- **`requestTimeoutSeconds` & `retries`**: Confirmed directly in `FlagsmithConfig` (`sdk/types.d.ts`). Defaults are `requestTimeoutSeconds: 10`, `retries: 3`, `requestRetryDelayMilliseconds: 1000`.
- **Missing flag behavior (`sdk/models.js`)**: When a flag is missing, `Flags.getFlag(name)` invokes `defaultFlagHandler(name)` if provided; otherwise it returns `{ enabled: false, isDefault: true, value: undefined }` without throwing.
- **Failed fetch behavior (`sdk/index.js`)**: When `getEnvironmentFlags()` fails over HTTP, it throws unless `defaultFlagHandler` is provided (in which case it logs and returns an empty `Flags` backed by `defaultFlagHandler`).

### Key SDK behaviours relevant to drills

| Behaviour | Detail |
|-----------|--------|
| Local eval refresh | Background interval poll; uses last cached doc if fetch fails |
| Remote eval | One network call per `getFlags()` call; hangs if no timeout set |
| `defaultFlagHandler` | Invoked when flag key is not in the environment doc; prevents throws |
| Server-side key prefix | Must start with `ser.` for local evaluation to work |

---

## 2. Flagsmith Admin / Management API

**Base URL (self-hosted):** `http://localhost:8000/api/v1/`
**Auth header:** `Authorization: Token <FLAGSMITH_ADMIN_TOKEN>`

> ⚠️ **Feature Versioning v2**: If an environment has versioning enabled, `PATCH /featurestates/{id}/` returns `400`. We will disable versioning on the drill environment (or use the version draft/publish flow). We will check for the `400` and surface a clear error.

### Endpoints used by FlagDrill

#### Projects

```
POST   /api/v1/projects/
  Body: { "name": "...", "organisation": <org_id> }
  Returns: { "id": <project_id>, ... }

GET    /api/v1/projects/
  Returns array; find by name to get id
```

#### Environments

```
POST   /api/v1/environments/
  Body: { "name": "...", "project": <project_id> }
  Returns: { "id": <env_id>, "api_key": "<env_api_key>", ... }

GET    /api/v1/environments/?project=<project_id>
  Returns array; find by name
```

#### Features (flags)

```
POST   /api/v1/projects/<project_id>/features/
  Body: {
    "name": "checkout_v2",
    "description": "...",
    "default_enabled": true,
    "initial_value": "{ \"maxItems\": 10 }"
  }
  Returns: { "id": <feature_id>, ... }

DELETE /api/v1/projects/<project_id>/features/<feature_id>/
  ⚠️ Deletes from ALL environments in the project.
  FlagDrill only does this when allowDestructive=true.
```

#### Feature States (enable/disable, remote config)

```
# Step 1: find the feature state ID for an environment
GET /api/v1/environments/<env_api_key>/featurestates/
  Returns array; each item has { "id": <fs_id>, "feature": { "id": <feat_id>, ... }, "enabled": bool, "feature_state_value": any }

# Step 2: update it
PATCH /api/v1/environments/<env_api_key>/featurestates/<fs_id>/
  Body: { "enabled": true }              # toggle
  Body: { "feature_state_value": "..." } # remote config change

# If Feature Versioning v2 is on (returns 400), FlagDrill automatically falls back to:
POST  /api/v1/environments/<environment_id>/features/<feature_id>/versions/
  Body: { "publish_immediately": true, "feature_states_to_update": [{ "feature_segment": null, "enabled": true, "feature_state_value": { "type": "unicode", "string_value": "..." } }] }
```

#### SDK / Server Keys

```
GET  /api/v1/environments/<env_api_key>/api-keys/
  Returns list of server-side keys (start with 'ser.')

POST /api/v1/environments/<env_api_key>/api-keys/
  Body: { "name": "flagdrill-server" }
  Returns: { "id": 1, "key": "ser.xxx", "active": true, ... }
```

#### Organisation (needed for project creation)

```
GET /api/v1/organisations/
  Returns [{ "id": <org_id>, "name": "..." }]
  Pick the first one (single-org self-hosted install)
```

### Auth bootstrap strategy (self-hosted, headless)

Flagsmith does not expose a static admin token via env var. FlagDrill's `seed` command authenticates via:

```
POST /api/v1/auth/login/
  Body: { "email": "admin@flagdrill.local", "password": "..." }
  Returns: { "key": "<token>" }

# token is then used as:  Authorization: Token <token>
```

Environment variables required:
- `FLAGSMITH_ADMIN_EMAIL`
- `FLAGSMITH_ADMIN_PASSWORD`
- `FLAGSMITH_API_URL` (defaults to `http://localhost:8000`)

The seed command creates the user via Django management command in Compose (startup script) if not yet present.

---

## 3. Toxiproxy HTTP Control API

**Control port:** `8474` (default)
**Proxy traffic port:** configurable per proxy (we use `8001` for Flagsmith)

### Endpoints used by FlagDrill

```
# Health
GET  /version          → returns version string

# Proxy management
POST /proxies
  Body: { "name": "flagsmith", "listen": "0.0.0.0:8001", "upstream": "flagsmith:8000", "enabled": true }

GET  /proxies                   → all proxies
GET  /proxies/<name>            → one proxy

# Disable/enable proxy (simulates total outage)
POST /proxies/<name>
  Body: { "enabled": false }    → drops all connections
  Body: { "enabled": true }     → restores

# Toxics (injected faults)
POST /proxies/<name>/toxics
  Body (latency example):
  {
    "name":      "latency",
    "type":      "latency",
    "stream":    "upstream",
    "toxicity":  1.0,
    "attributes": { "latency": 5000, "jitter": 0 }
  }

GET    /proxies/<name>/toxics         → list all
DELETE /proxies/<name>/toxics/<toxic_name>  → remove one

# Reset everything (remove all toxics, re-enable all proxies)
POST /reset
```

### Toxic types we use

| Drill | Toxic type | Key attribute |
|-------|-----------|---------------|
| `slow-api` | `latency` | `latency: 5000` (ms) |
| `outage-runtime` | proxy `enabled: false` | — |
| `outage-startup` | proxy `enabled: false` | — |

### Docker image

```yaml
# ghcr.io/shopify/toxiproxy — latest stable as of 2026
image: ghcr.io/shopify/toxiproxy:2.9.0
```

---

## 4. Docker / Compose versions to pin

| Service | Image | Tag |
|---------|-------|-----|
| Flagsmith | `flagsmith/flagsmith` | `2.133.0` (latest stable as of research date; verify at hub.docker.com/r/flagsmith/flagsmith/tags) |
| PostgreSQL | `postgres` | `15.5-alpine` |
| Toxiproxy | `ghcr.io/shopify/toxiproxy` | `2.9.0` |

> ⚠️ **Action required before Phase 1**: Confirm the exact Flagsmith image tag by running `docker pull flagsmith/flagsmith:latest` and checking the digest, or visiting Docker Hub. We use `latest` in Compose with a pinned digest comment, then lock to a semver tag once confirmed.

---

## 5. Open questions (must resolve before coding each phase)

| # | Question | Blocking | Phase |
|---|----------|----------|-------|
| 1 | Exact `requestTimeout` option name in `@flagsmith/nodejs` — must inspect installed `node_modules` after install | Hardened app | 3 |
| 2 | Does self-hosted Flagsmith default to versioning v2 on new environments? | Feature state update | 2 |
| 3 | Exact Flagsmith image tag to pin (semver, not `latest`) | Phase 1 | 1 |
| 4 | `POST /api/v1/environments/<env_key>/sdk-keys/` exact payload — confirm after Compose is up | Seed command | 1 |

---

## Sources

- [Flagsmith Management API docs](https://docs.flagsmith.com/clients/rest)
- [Flagsmith self-hosted setup](https://docs.flagsmith.com/deployment/hosting/docker)
- [Flagsmith Node.js SDK](https://docs.flagsmith.com/clients/server-side?language=nodejs)
- [Flagsmith Node SDK GitHub](https://github.com/Flagsmith/flagsmith-nodejs-client)
- [Toxiproxy README (Shopify/toxiproxy)](https://github.com/Shopify/toxiproxy)
- [Flagsmith docker-compose.yml (upstream)](https://raw.githubusercontent.com/Flagsmith/flagsmith/main/docker-compose.yml)
