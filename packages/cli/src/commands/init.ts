import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

const SAMPLE_CONFIG = `# flagdrill.config.yml
# Run 'flagdrill seed' first — it will print the values for
# projectId, environmentKey, and the server key for your .env.

target:
  # Base URL of the app under test (no trailing slash)
  baseUrl: "http://localhost:4001"
  # Shell command to restart the app (needed for outage-startup drill)
  restartCommand: "docker compose restart checkout-naive"

flagsmith:
  # Direct URL to Flagsmith admin API — bypasses Toxiproxy.
  # FlagDrill's admin calls go here so they still work during outage drills.
  apiUrl: "http://localhost:8000"
  # From 'flagdrill seed' (resolved from .env via \${FLAGSMITH_ENV_KEY}):
  projectId: 1
  environmentKey: "\${FLAGSMITH_ENV_KEY}"
  # Feature flag being tested
  featureKey: "checkout_v2"
  # Key for remote config (often same as featureKey)
  remoteConfigKey: "checkout_v2"

toxiproxy:
  url: "http://localhost:8474"
  proxyName: "flagsmith"

# HTTP probes — FlagDrill sends these to the target app to observe behaviour.
# Add more probes if the app exposes multiple relevant endpoints.
probes:
  - method: GET
    path: "/api/checkout/status"
    expectedStatus: 200
    # What the response body should contain when the flag is ON
    featureOn:
      checkoutV2Enabled: true
    # What the response body should contain when the flag is OFF
    featureOff:
      checkoutV2Enabled: false
    # Minimum acceptable response during an outage or bad-config fallback
    safeFallback:
      checkoutV2Enabled: false
      config:
        maxItems: 1
        theme: "default"

thresholds:
  # slow-api drill: p95 response time must stay below this
  maxP95LatencyMs: 2000
  # kill-switch drill: app must reflect flag change within this window
  maxTimeToKillSeconds: 30

# Set to true only when targeting a dedicated drill project.
# Enables the flag-missing drill, which deletes flags (affects all environments).
allowDestructive: false
`;

export async function initCommand(options: { force: boolean }): Promise<void> {
  const dest = resolve('flagdrill.config.yml');

  if (existsSync(dest) && !options.force) {
    console.error(`flagdrill.config.yml already exists. Use --force to overwrite.`);
    process.exit(1);
  }

  writeFileSync(dest, SAMPLE_CONFIG, 'utf8');
  console.log(`✓ Written: flagdrill.config.yml`);
  console.log(`  Next steps:`);
  console.log(`  1. docker compose up -d`);
  console.log(`  2. flagdrill seed          # creates project, flags, prints keys`);
  console.log(`  3. Edit flagdrill.config.yml with the printed values`);
  console.log(`  4. flagdrill run           # run all drills`);
}
