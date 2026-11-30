# Toggle Wars Hackathon Submission — FlagDrill

---

## 1. Quick Metadata (Copy-Paste)

- **Project Name:** FlagDrill
- **Tagline:** Break your flags. Not your application. Chaos engineering for Flagsmith-powered applications.
- **Track:** Track 03 — Build on Open Source Flagsmith
- **GitHub Repository:** https://github.com/MidunP/flagdrill-
- **Demo Video URL:** *(Paste your YouTube or Loom link here after recording)*
- **Built With:**
  `Flagsmith`, `TypeScript`, `Toxiproxy`, `Docker Compose`, `Node.js`, `Express`, `Zod`, `Vitest`, `pnpm`

---

## 2. Submission Story (Devpost / Portal Markdown)

### Inspiration
Feature flags sit directly on revenue-critical request paths. In modern engineering, teams configure Flagsmith in local dev where the server responds in 5ms and always returns pristine JSON. 

However, teams rarely test what happens when production reality hits:
- What if the Flagsmith server experiences a runtime network outage?
- What if network degradation adds 5,000ms latency to flag evaluation?
- What if a TCP socket is blackholed and hangs indefinitely?
- What if an operator accidentally deletes a live flag or enters malformed remote config?

In an unhardened application, these incidents turn minor control-plane hiccups into customer-facing `HTTP 500` outages. We built **FlagDrill** to turn flag resilience into an automated, verifiable release requirement before code ever reaches production.

---

### What It Does
**FlagDrill** is a developer CLI chaos-testing harness built on self-hosted **Flagsmith** and **Toxiproxy**. It acts as a pre-deploy resilience gate:

1. **Injects 7 Built-in Chaos Scenarios:**
   - `outage-runtime`: Simulates total Flagsmith outages by severing the network proxy mid-flight.
   - `slow-api`: Injects a 5,000ms network latency toxic.
   - `hung-connection`: Injects a TCP timeout toxic (blackholed socket that accepts connections then hangs indefinitely).
   - `kill-switch`: Disables feature flags via Flagsmith Admin API and measures real-world `timeToKillSeconds`.
   - `outage-startup`: Cuts off Flagsmith and restarts the application to verify cold-boot fallback resilience.
   - `bad-config`: Injects malformed JSON and mismatched data types into Flagsmith remote config.
   - `flag-missing`: Safely evaluates fallback behavior when a feature flag is completely deleted.

2. **Zero False-Positives with Independent Fault Verification:**
   Before running any probes against the application, FlagDrill executes a canary check directly against Toxiproxy and Flagsmith Admin API to cryptographically prove that the fault actually exists in the environment.

3. **Self-Healing Recovery Journal (`flagdrill recover`):**
   Interrupted runs (Ctrl+C, crash, runner timeout) write to `.flagdrill/recovery.json`. If a run fails, `flagdrill recover` instantly resets Toxiproxy and restores Flagsmith flags to a healthy baseline.

4. **Visual Apple-Inspired HTML Report & CI Comparison:**
   Generates a standalone, dependency-free `report.html` featuring interactive status filters, live search, timeline evidence, and copyable remediation code fixes, as well as a `--markdown` comparison table (`flagdrill compare`) for GitHub Actions Pull Request summaries.

---

### How We Built It
- **Monorepo Architecture:** Built in TypeScript with a clean 6-package structure:
  - `@flagdrill/core`: Probe runner, assertion engine, secret redaction, and scoring.
  - `@flagdrill/flagsmith-admin`: Direct REST client for Flagsmith's Admin API with Feature Versioning v2 fallback.
  - `@flagdrill/toxiproxy`: Typed client for Toxiproxy control API and toxic manipulation.
  - `@flagdrill/drills`: The 7 concrete chaos drills.
  - `@flagdrill/report`: Apple-inspired HTML/JSON/Markdown scorecard generators.
  - `@flagdrill/cli`: The unified developer command-line interface.
- **Docker Compose Stack:** A self-contained sandbox pairing self-hosted Flagsmith 2.133.0, PostgreSQL, Toxiproxy, and two contrasting demo applications:
  - `checkout-naive` (:4001): Remote evaluation on critical path, unvalidated JSON parsing, no fallback handlers (Scores 17%).
  - `checkout-hardened` (:4002): In-memory local evaluation, Zod schema constraints, DefaultFlag fallback, and bounded timeouts (Scores 100%).

---

### Challenges We Ran Into
1. **Flagsmith Feature Versioning v2:** When Feature Versioning is enabled on Flagsmith environments, direct `PATCH` requests return HTTP 400. We engineered an automatic fallback mechanism in `@flagdrill/flagsmith-admin` that creates a new version changeset and publishes immediately.
2. **Hung Sockets vs Outages:** Simulating a blackholed TCP socket (accepting connections but never sending bytes) is much harder for SDKs than a simple connection refused error. Using Toxiproxy's `timeout=0` toxic allowed us to expose unconfigured SDK timeouts.
3. **Interrupted State Restoration:** If a developer halts a chaos test halfway through, the flag might remain disabled in Flagsmith. We solved this by implementing an atomic run lockfile (`.flagdrill/active-run.lock`) and a recovery state journal (`.flagdrill/recovery.json`).

---

### Accomplishments That We're Proud Of
- Proving a measurable **+83% resilience jump** (17% to 100%) between naive and hardened integrations.
- Achieving **100% test pass rate across 38 unit tests** and full Docker integration tests in CI.
- Designing a zero-dependency, Apple-inspired HTML report with real-time DOM filtering and zero external broken image links.
- Independent fault verification on all 7 drills so tests never pass falsely.

---

### What We Learned
Feature flags are often treated as simple if-else statements, but in production, they are network-distributed micro-dependencies. Building FlagDrill proved how crucial local evaluation (`enableLocalEvaluation: true`) and strict schema parsing with Zod are for true high-availability systems.

---

### What's Next for FlagDrill
- Extending FlagDrill with GitHub Actions reusable action packaging (`uses: MidunP/flagdrill@v1`).
- Adding intermittent network flap / retry-storm drills.
- Multi-environment matrix sweeping across staging, production-shadow, and dev.
