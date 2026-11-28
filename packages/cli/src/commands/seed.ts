import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  FlagsmithAdminClient,
  loginToFlagsmith,
} from '@flagdrill/flagsmith-admin';
import { ToxiproxyClient } from '@flagdrill/toxiproxy';

// ─── constants ───────────────────────────────────────────────────────────────

const PROJECT_NAME = 'flagdrill-demo';
const ENV_NAME = 'Development';
const FEATURE_NAME = 'checkout_v2';
/**
 * Default value for the checkout_v2 remote config.
 * The app reads this JSON string and parses it.
 * The bad-config drill will replace it with malformed JSON
 * to test whether the app handles parse failures gracefully.
 */
const DEFAULT_FEATURE_VALUE = '{"maxItems":10,"theme":"default"}';
const SDK_KEY_NAME = 'flagdrill-server';
const PROXY_NAME = 'flagsmith';
/**
 * Inside Docker Compose, the demo apps connect to Toxiproxy on port 8001.
 * Toxiproxy forwards that traffic to flagsmith:8000 (Docker internal DNS).
 */
const PROXY_LISTEN = '0.0.0.0:8001';
const PROXY_UPSTREAM = 'flagsmith:8000';

// ─── seed ────────────────────────────────────────────────────────────────────

/**
 * Creates (or verifies) the full Flagsmith + Toxiproxy setup needed for drills.
 * Safe to run repeatedly — every step checks before creating.
 *
 * Required env vars:
 *   FLAGSMITH_API_URL       (default: http://localhost:8000)
 *   FLAGSMITH_ADMIN_EMAIL   (default: admin@flagdrill.local)
 *   FLAGSMITH_ADMIN_PASSWORD(default: flagdrill-dev)
 *   TOXIPROXY_URL           (default: http://localhost:8474)
 */
export async function seedCommand(): Promise<void> {
  const apiUrl =
    process.env['FLAGSMITH_API_URL']?.replace(/\/$/, '') ?? 'http://localhost:8000';
  const email = process.env['FLAGSMITH_ADMIN_EMAIL'] ?? 'admin@flagdrill.local';
  const password = process.env['FLAGSMITH_ADMIN_PASSWORD'] ?? 'flagdrill-dev';
  const toxiproxyUrl =
    process.env['TOXIPROXY_URL'] ?? 'http://localhost:8474';

  console.log('\n━━━ FlagDrill Seed ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  // ── 1. Login ────────────────────────────────────────────────────────────────
  step('Logging in to Flagsmith', apiUrl);
  let token: string;
  try {
    token = await loginToFlagsmith(apiUrl, email, password);
  } catch (err) {
    fatal(
      'Login failed',
      err,
      `Is Flagsmith running? Try: docker compose up -d\n` +
        `  Then wait ~30 s for the flagsmith-init container to finish.`,
    );
  }
  ok('Logged in');

  const client = new FlagsmithAdminClient({ baseUrl: apiUrl, token });

  // ── 2. Organisation ─────────────────────────────────────────────────────────
  step('Checking organisation');
  let orgId: number;
  try {
    const orgs = await client.getOrganisations();
    if (orgs.length === 0) {
      // Fresh install — create one
      const org = await client.createOrganisation('FlagDrill');
      orgId = org.id;
      ok(`Created organisation: FlagDrill (id=${orgId})`);
    } else {
      const org = orgs[0];
      if (!org) throw new Error('Unexpected empty orgs array');
      orgId = org.id;
      ok(`Organisation: ${org.name} (id=${orgId})`);
    }
  } catch (err) {
    fatal('Could not get/create organisation', err);
  }

  // ── 3. Project ──────────────────────────────────────────────────────────────
  step(`Project "${PROJECT_NAME}"`);
  let projectId: number;
  try {
    const projects = await client.getProjects();
    const existing = projects.find((p) => p.name === PROJECT_NAME);
    if (existing) {
      projectId = existing.id;
      ok(`Project exists (id=${projectId})`);
    } else {
      const created = await client.createProject(PROJECT_NAME, orgId);
      projectId = created.id;
      ok(`Created project (id=${projectId})`);
    }
  } catch (err) {
    fatal('Could not get/create project', err);
  }

  // ── 4. Environment ──────────────────────────────────────────────────────────
  step(`Environment "${ENV_NAME}"`);
  let envApiKey: string;
  try {
    const envs = await client.getEnvironments(projectId);
    const existing = envs.find((e) => e.name === ENV_NAME);
    if (existing) {
      envApiKey = existing.api_key;
      ok(`Environment exists (key=${maskKey(envApiKey)})`);
    } else {
      const created = await client.createEnvironment(ENV_NAME, projectId);
      envApiKey = created.api_key;
      ok(`Created environment (key=${maskKey(envApiKey)})`);
    }
  } catch (err) {
    fatal('Could not get/create environment', err);
  }

  // ── 5. Feature flag ─────────────────────────────────────────────────────────
  step(`Feature "${FEATURE_NAME}"`);
  let featureId: number;
  try {
    const features = await client.getFeatures(projectId);
    const existing = features.find((f) => f.name === FEATURE_NAME);
    if (existing) {
      featureId = existing.id;
      ok(`Feature exists (id=${featureId})`);
    } else {
      const created = await client.createFeature(
        projectId,
        FEATURE_NAME,
        DEFAULT_FEATURE_VALUE,
        true, // default_enabled = true
      );
      featureId = created.id;
      ok(`Created feature (id=${featureId})`);
    }
  } catch (err) {
    fatal('Could not get/create feature', err);
  }

  // ── 6. Feature state ─────────────────────────────────────────────────────────
  step('Ensuring feature state is enabled with correct value');
  try {
    const states = await client.getFeatureStates(envApiKey);
    const fs = states.find((s) =>
      typeof s.feature === 'number'
        ? s.feature === featureId
        : s.feature.id === featureId,
    );
    if (!fs) {
      console.log(
        '  ⚠  Feature state not found — it should be auto-created by Flagsmith.' +
          ' Check the Flagsmith logs.',
      );
    } else {
      const needsUpdate =
        !fs.enabled || fs.feature_state_value !== DEFAULT_FEATURE_VALUE;
      if (needsUpdate) {
        await client.updateFeatureStateSafe(
          envApiKey,
          fs.id,
          {
            enabled: true,
            feature_state_value: DEFAULT_FEATURE_VALUE,
          },
          { environmentId: fs.environment, featureId },
        );
        ok('Feature state updated: enabled=true, value set');
      } else {
        ok('Feature state already correct');
      }
    }
  } catch (err) {
    // Surface versioning error clearly
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('versioning') || msg.includes('400')) {
      fatal(
        'Feature Versioning v2 appears to be enabled on this environment.\n' +
          '  FlagDrill requires versioning OFF so it can directly PATCH feature states.\n' +
          '  See docs/api-notes.md for the versioned endpoints alternative.',
        err,
      );
    }
    fatal('Could not update feature state', err);
  }

  // ── 7. Server-side SDK key ──────────────────────────────────────────────────
  step('Server-side SDK key (ser.xxx)');
  let serverKey: string;
  try {
    const keys = await client.getSdkKeys(envApiKey);
    const existing = keys.find((k) => k.name === SDK_KEY_NAME);
    if (existing) {
      serverKey = existing.key;
      ok(`SDK key exists: ${maskKey(serverKey)}`);
    } else {
      const created = await client.createSdkKey(envApiKey, SDK_KEY_NAME);
      serverKey = created.key;
      ok(`Created SDK key: ${maskKey(serverKey)}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Some Flagsmith versions expose SDK keys under a different endpoint.
    // See docs/api-notes.md open question #4.
    if (msg.includes('404')) {
      console.log(
        '  ⚠  SDK key endpoint returned 404.\n' +
          '  Falling back to environment client key — local evaluation may not work.\n' +
          '  See docs/api-notes.md open question #4.',
      );
      serverKey = envApiKey; // fallback
    } else {
      fatal('Could not get/create SDK key', err);
    }
  }

  // ── 8. Toxiproxy proxy ───────────────────────────────────────────────────────
  step(`Toxiproxy proxy "${PROXY_NAME}" → ${PROXY_UPSTREAM}`);
  try {
    const toxi = new ToxiproxyClient({ baseUrl: toxiproxyUrl });
    // Verify control API is reachable first
    await toxi.version();
    try {
      await toxi.createProxy(PROXY_NAME, PROXY_LISTEN, PROXY_UPSTREAM);
      ok(`Proxy created: ${PROXY_LISTEN} → ${PROXY_UPSTREAM}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      // 418 or 409 = already exists
      if (msg.includes('409') || msg.includes('418') || msg.includes('already')) {
        ok('Proxy already exists');
      } else {
        throw err;
      }
    }
  } catch (err) {
    fatal(
      'Could not reach Toxiproxy',
      err,
      `Is Toxiproxy running? Try: docker compose up -d`,
    );
  }

  // ── 9. Write .env (never print raw keys or tokens to stdout) ────────────────
  const envPath = resolve('.env');
  upsertEnvFile(envPath, {
    FLAGSMITH_ADMIN_EMAIL: email,
    FLAGSMITH_ADMIN_PASSWORD: password,
    FLAGSMITH_API_URL: apiUrl,
    FLAGSMITH_PROXY_URL: 'http://localhost:8001/api/v1/',
    TOXIPROXY_URL: toxiproxyUrl,
    FLAGSMITH_SERVER_KEY: serverKey,
    FLAGSMITH_ENV_KEY: envApiKey,
    FLAGSMITH_PROJECT_ID: String(projectId),
  });

  console.log('\n━━━ Seed complete ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
  console.log('  ✓ Keys saved locally to .env (masked below; never printed in full):\n');
  console.log(`    FLAGSMITH_SERVER_KEY=${maskKey(serverKey)}`);
  console.log(`    FLAGSMITH_ENV_KEY=${maskKey(envApiKey)}`);
  console.log(`    FLAGSMITH_PROJECT_ID=${projectId}`);
  console.log('\n  flagdrill.config.yml reads ${FLAGSMITH_ENV_KEY} from .env automatically.');
  console.log('  Next: docker compose up -d --build checkout-naive checkout-hardened');
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
}

// ─── helpers ─────────────────────────────────────────────────────────────────

function upsertEnvFile(filePath: string, updates: Record<string, string>): void {
  const existingLines = existsSync(filePath)
    ? readFileSync(filePath, 'utf8').split(/\r?\n/)
    : [];

  const seen = new Set<string>();
  const nextLines = existingLines.map((line) => {
    const match = /^([A-Z0-9_]+)=/.exec(line);
    const key = match?.[1];
    if (key && key in updates) {
      seen.add(key);
      return `${key}=${updates[key]}`;
    }
    return line;
  });

  for (const [key, val] of Object.entries(updates)) {
    if (!seen.has(key)) {
      if (nextLines.length > 0 && nextLines[nextLines.length - 1] !== '') {
        nextLines.push('');
      }
      nextLines.push(`${key}=${val}`);
    }
  }

  writeFileSync(filePath, nextLines.join('\n').replace(/\n*$/, '\n'), 'utf8');
}

function step(msg: string, detail?: string): void {
  process.stdout.write(`→ ${msg}${detail ? ` (${detail})` : ''}... `);
}

function ok(msg: string): void {
  console.log(`✓ ${msg}`);
}

/** Shows first 8 and last 4 chars; hides the middle to avoid printing secrets. */
function maskKey(key: string): string {
  if (key.length <= 12) return '***';
  return `${key.slice(0, 8)}...${key.slice(-4)}`;
}

function fatal(msg: string, err?: unknown, hint?: string): never {
  console.log(''); // end the step line
  console.error(`\n✗ ${msg}`);
  if (err instanceof Error) {
    console.error(`  ${err.message}`);
  }
  if (hint) {
    console.error(`\n  Hint: ${hint}`);
  }
  process.exit(1);
}
