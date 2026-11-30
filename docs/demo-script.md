# FlagDrill — Demo Video Script (< 3 Minutes)

**Target length:** ~2:40 (strictly under 3:00)  
**Setup before hitting Record:**
1. Docker Compose stack running (`postgres`, `flagsmith`, `toxiproxy`, `checkout-naive`, `checkout-hardened`).
2. Browser tabs pre-opened:
   - Tab 1: `http://localhost:4001` (`checkout-naive`)
   - Tab 2: `http://localhost:4002` (`checkout-hardened`)
   - Tab 3: Flagsmith Dashboard `http://localhost:8000`
3. Split terminal / VS Code side-by-side ready.

---

## 0:00 – 0:25 | Hook: Checkout Works — Until Flagsmith Fails

- **Visual:** Show Tab 1 (`http://localhost:4001`) showing *"Checkout v2 (One-Click) Active"*. Refresh once — fast and green.
- **Narration:**
  > "Feature flags power every release. Right now, our checkout page checks Flagsmith and loads the new one-click flow. Everything works great in dev.  
  > But what happens in production if Flagsmith goes down, spikes to 5 seconds latency, or serves malformed remote config?  
  > Other tools help you manage flags. **FlagDrill** proves your app survives when they fail."

---

## 0:25 – 1:10 | Running Drills on Naive App: Real Failures

- **Visual:** Terminal runs:
  ```bash
  pnpm flagdrill doctor
  pnpm flagdrill run -o .flagdrill/naive.json
  pnpm flagdrill report --markdown
  ```
- **Visual:** Show live table failing (`outage-runtime` FAIL, `slow-api` FAIL p95 > 5000ms, `hung-connection` FAIL, `outage-startup` FAIL, `bad-config` FAIL 500/leaked wrong type). Open `report.html` in browser, filter by `FAIL`, and inspect the auto-expanded evidence timeline and copyable code fix.
- **Narration:**
  > "We point FlagDrill at our naive Express checkout app. Behind the scenes, the app talks to self-hosted Flagsmith *through* Toxiproxy, while FlagDrill controls Toxiproxy and Flagsmith's Admin API directly.  
  > `flagdrill doctor` verifies our setup in one command, then FlagDrill runs six active fire drills: runtime outage, 5-second latency injection, hung blackholed TCP connections, kill-switch timing, startup outage, and corrupt remote config.  
  > When Flagsmith drops, hangs, or returns bad JSON, checkout fails—and the interactive HTML scorecard points straight to the exact code fixes."

---

## 1:10 – 1:45 | Inside the Fixes (`checkout-naive` vs `checkout-hardened`)

- **Visual:** Side-by-side diff in editor: `examples/checkout-naive/src/index.ts` vs `examples/checkout-hardened/src/index.ts`. Highlight:
  1. `enableLocalEvaluation: true` with `ser.*` server key + `environmentRefreshIntervalSeconds: 5`
  2. `requestTimeoutSeconds: 1`, `retries: 1`, `requestRetryDelayMilliseconds: 100`
  3. `defaultFlagHandler` returning `new DefaultFlag(...)`
  4. `CheckoutConfigSchema.safeParse(...)` with Zod
- **Narration:**
  > "Here is the exact difference in our hardened app using `@flagsmith/nodejs`:  
  > First, we enable local evaluation with a server key so flags evaluate in-memory in under a millisecond—completely decoupled from network spikes.  
  > Second, we set a 1-second timeout, 1 retry, and a `defaultFlagHandler` so even a total outage at boot falls back cleanly.  
  > Third, we validate remote config with Zod instead of blindly trusting `JSON.parse`."

---

## 1:45 – 2:20 | Hardened Rerun: 100% Score & Measured Time-to-Kill

- **Visual:** Terminal runs:
  ```bash
  pnpm flagdrill run -c flagdrill.hardened.yml -o .flagdrill/hardened.json
  pnpm flagdrill report --markdown
  pnpm flagdrill compare .flagdrill/naive.json .flagdrill/hardened.json --markdown
  ```
- **Visual:** Show terminal scorecard hitting **100% (6/6 passed)**, highlight `slow-api` and `hung-connection` p95 (~4 ms vs timeout/5,000+ ms) and `kill-switch` (~1.5 s time-to-kill), then show `flagdrill compare` diff and refresh `report.html` in browser showing all green cards.
- **Narration:**
  > "Now we run the exact same fire drills against the hardened app.  
  > Runtime outage and blackholed sockets pass with zero errors. Under a 5-second Flagsmith latency toxic, probe p95 stays around 4 milliseconds. Startup outage boots into safe fallback, corrupt config falls back safely, and FlagDrill measures our real kill-switch propagation time—about 1.5 seconds via Flagsmith's Admin API. Score jumps to **100%**, and `flagdrill compare` proves the improvement in CI."

---

## 2:20 – 2:45 | Where Flagsmith Fits & Using FlagDrill on Any App

- **Visual:** Briefly show `flagdrill.config.yml` and Flagsmith Dashboard (`http://localhost:8000`) with `flagdrill-demo` / `checkout_v2`.
- **Narration:**
  > "Flagsmith is doing real work on both sides: self-hosted SDK local evaluation keeps the app resilient, while FlagDrill's Admin API client automates seeding, kill-switches, config corruption, and cleanup.  
  > And nothing is hardcoded—drop `flagdrill.config.yml` in front of *any* app using Flagsmith, run `flagdrill run` locally or in GitHub Actions, and prove your app survives before production tests it for you."
  


