# FlagDrill — Complete Video Recording Script & Director's Guide

This guide gives you the exact word-for-word script, which windows/tabs to open, what to click, and when to speak.

---

## Part 1: Pre-Recording Setup (Do this before hitting record)

### 1. Screen Layout
- **Left 50% of screen:** Web Browser (Chrome/Brave/Edge) in Fullscreen or 1080p.
- **Right 50% of screen:** VS Code / Terminal with font size set to **16pt or 18pt** (large and readable for video).

### 2. Browser Tabs (Open in this exact order)
- **Tab 1:** `http://localhost:4001` (Naive Checkout — shows green "One-Click Checkout Active")
- **Tab 2:** `http://localhost:4002` (Hardened Checkout)
- **Tab 3:** `http://localhost:8000` (Flagsmith Admin Dashboard: `flagdrill-demo` project)
- **Tab 4:** `file:///C:/Users/Midun/Documents/Toggle%20Wars/report.html` (FlagDrill Interactive HTML Report)

### 3. Terminal Preparation
Open your terminal in `C:\Users\Midun\Documents\Toggle Wars` and verify containers are running:
```bash
docker compose ps
```
All 5 containers should show `Up` (`postgres`, `flagsmith`, `toxiproxy`, `checkout-naive`, `checkout-hardened`).

---

## Part 2: Step-by-Step Recording Script (Target: 2:45 Minutes)

---

### ACT 1: The Problem & The Hook (0:00 – 0:30)

| Time | On Screen (Visual) | What to Click / Do | What to Say (Word-for-Word) |
|---|---|---|---|
| **0:00** | Browser on **Tab 1** (`http://localhost:4001`) | Show the green checkout page. Click "Refresh" once. | *"Feature flags are the backbone of modern continuous delivery. Right now, our checkout application talks to Flagsmith and activates the new one-click flow. In development, everything is fast and green."* |
| **0:15** | Stay on Tab 1 | Highlight the checkout button with your mouse cursor. | *"But what happens in production when the flag provider suffers a regional outage, spikes to 5 seconds latency, or drops TCP packets? Most applications crash, freeze, or display broken UIs. Other tools help you manage flags. **FlagDrill** is an automated chaos testing framework that proves your app survives when flags fail."* |

---

### ACT 2: Running Fire Drills on the Naive App (0:30 – 1:15)

| Time | On Screen (Visual) | What to Click / Do | What to Say (Word-for-Word) |
|---|---|---|---|
| **0:30** | Switch to **Terminal** (Right half) | Run: <br>`pnpm flagdrill doctor` | *"Let's test our naive Express checkout app. FlagDrill starts with a pre-flight doctor command that verifies the target application, Toxiproxy proxy routes, and Flagsmith's Admin API connection."* |
| **0:45** | Terminal | Run: <br>`pnpm flagdrill run -o .flagdrill/naive.json` | *"Now we run FlagDrill's fire drills. Behind the scenes, the app communicates with self-hosted Flagsmith through Toxiproxy, while FlagDrill injects real L4 network faults and remote config corruptions."* |
| **0:55** | Watch terminal drill execution | Let the drills run. Point at the red `FAIL` lines. | *"Watch what happens to the naive app: when Flagsmith goes down, checkout crashes. Under a 5-second latency injection, checkout requests hang and exceed our SLA. When remote config is corrupted, the server throws an uncaught exception. Overall resilience score: only 17%."* |
| **1:05** | Switch to **Tab 4** (`report.html`) in Browser | Click on the `slow-api` card to expand the timeline. | *"FlagDrill generates an interactive HTML report with a full millisecond-by-millisecond evidence timeline and specific, copy-pasteable remediation steps for the engineering team."* |

---

### ACT 3: The Engineering Fixes (1:15 – 1:50)

| Time | On Screen (Visual) | What to Click / Do | What to Say (Word-for-Word) |
|---|---|---|---|
| **1:15** | Switch to **VS Code** | Open `examples/checkout-hardened/src/index.ts` side-by-side with `checkout-naive`. | *"To fix this, we created a hardened version of the checkout service using Flagsmith's Node.js SDK with three production best practices."* |
| **1:25** | VS Code | Highlight lines with `enableLocalEvaluation: true` and `defaultFlagHandler`. | *"First: Local Evaluation. By passing a server environment key and enabling local evaluation, flag decisions are computed in-memory in under one millisecond—completely decoupled from network hops. Second: we configure a strict 1-second timeout and a `defaultFlagHandler` so even if Flagsmith is unreachable on cold boot, checkout gracefully defaults."* |
| **1:40** | VS Code | Highlight `CheckoutConfigSchema.safeParse` (Zod schema). | *"Third: we enforce a strict Zod schema on remote config values instead of blindly trusting JSON, preventing configuration poisoning."* |

---

### ACT 4: The Proof — 100% Resilience & CI Compare (1:50 – 2:30)

| Time | On Screen (Visual) | What to Click / Do | What to Say (Word-for-Word) |
|---|---|---|---|
| **1:50** | Switch to **Terminal** | Run: <br>`pnpm flagdrill run -c flagdrill.hardened.yml -o .flagdrill/hardened.json` | *"Now we run the exact same drill suite against our hardened checkout service."* |
| **2:05** | Terminal scorecard output | Scroll down to the green summary table. | *"Every single drill passes with a 100% score! Under the 5-second network delay toxic, the hardened app responds in just 4 milliseconds from memory. Outages, blackholed sockets, and bad configs fall back safely."* |
| **2:15** | Terminal | Run: <br>`pnpm flagdrill compare .flagdrill/naive.json .flagdrill/hardened.json` | *"In CI/CD, developers don't have to guess if their flags are safe. `flagdrill compare` evaluates the baseline against the candidate build, showing an 83% resilience gain and blocking PR regressions before they reach production."* |

---

### ACT 5: Flagsmith Integration & Wrap-Up (2:30 – 2:50)

| Time | On Screen (Visual) | What to Click / Do | What to Say (Word-for-Word) |
|---|---|---|---|
| **2:30** | Switch to **Tab 3** (`http://localhost:8000`) | Show the Flagsmith Dashboard with `flagdrill-demo` project and features. | *"Flagsmith is doing heavy lifting throughout: self-hosted local evaluation gives our apps resilience, while FlagDrill's client automates feature seeding, kill-switch tests, and cleanup via Flagsmith's Admin API."* |
| **2:40** | Switch to GitHub Repo or VS Code root | Scroll through `flagdrill.config.yml`. | *"FlagDrill works with any language, framework, or cloud service. Drop `flagdrill.config.yml` into your repo, run it locally or in GitHub Actions, and prove your application survives feature flag failures. Thanks for watching!"* |

---

## Part 3: Quick Command Cheat Sheet (Copy-Paste Ready)

Keep this open on a second monitor or notepad while recording:

```bash
# Step 1: Doctor Check
pnpm flagdrill doctor

# Step 2: Run Drills on Naive App
pnpm flagdrill run -o .flagdrill/naive.json

# Step 3: Run Drills on Hardened App
pnpm flagdrill run -c flagdrill.hardened.yml -o .flagdrill/hardened.json

# Step 4: Compare Both Runs
pnpm flagdrill compare .flagdrill/naive.json .flagdrill/hardened.json

# Step 5: (Optional) Re-generate HTML report
pnpm flagdrill report -i .flagdrill/hardened.json -o .
```

---

## Part 4: Audio & Delivery Tips for a Winning Score

1. **Pacing:** Speak at a steady, confident speed. Don't rush through the terminal commands—let the viewers read the green and red tables for 2–3 seconds.
2. **Pronunciation Guide:**
   - *Toxiproxy* -> "TOX-ee-prox-ee"
   - *Flagsmith* -> "FLAG-smith"
   - *Zod* -> "ZOD"
   - *SLA* -> "S-L-A"
   - *CI/CD* -> "C-I C-D"
3. **If a drill takes a few seconds to run:** Don't pause awkwardly! Keep talking over the execution: *"As FlagDrill applies the latency toxic via Toxiproxy, it fires concurrent canary probes against the checkout endpoint..."*
4. **Resolution:** Record in 1920x1080 (1080p).
