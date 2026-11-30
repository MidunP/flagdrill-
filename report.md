## FlagDrill Resilience Scorecard

- **Target:** `http://localhost:4002`
- **Flag:** `checkout_v2`
- **Score:** **100%** (6/6 executed passed, 1 skipped)
- **Generated:** 2026-11-30T14:04:33.655Z

| Drill | Status | Metrics | Details |
|---|---|---|---|
| `outage-runtime` | **PASS** | 3724ms, 0/10 err | App successfully handled runtime outage using cached or safe fallback values. |
| `slow-api` | **PASS** | 839ms, 0/5 err, p95=5ms | Probe p95 latency (5ms) remained well below threshold (2000ms). |
| `hung-connection` | **PASS** | 846ms, 0/5 err, p95=7ms | App resisted hung Flagsmith TCP sockets (p95 7ms, 0 errors). |
| `kill-switch` | **PASS** | 1545ms, 0/4 err, ttk=1.5s | Kill-switch verified: app transitioned to disabled state in 1.5s (threshold: 30s). |
| `outage-startup` | **PASS** | 2953ms, 0/5 err | App booted cleanly during a Flagsmith outage and served safe fallback responses. |
| `bad-config` | **PASS** | 14373ms, 0/28 err | App safely handled malformed JSON and wrong-type remote config using validated schema fallback. |
| `flag-missing` | **SKIPPED** | 0ms, 0/0 err | allowDestructive is false; skipping flag-missing drill (deleting a feature affects all environments in a project). |
