import 'dotenv/config';
import { describe, it, expect, beforeAll } from 'vitest';
import { resolve } from 'node:path';
import dotenv from 'dotenv';
import {
  runDrill,
  executeProbe,
  determineExitCode,
  computeScorecard,
  type DrillContext,
} from '@flagdrill/core';
import { FlagsmithAdminClient, loginToFlagsmith } from '@flagdrill/flagsmith-admin';
import { OutageRuntimeDrill } from '../src/outage-runtime.js';

// Ensure root .env is loaded even when run from packages/drills
dotenv.config({ path: resolve(process.cwd(), '../../.env') });
dotenv.config({ path: resolve(process.cwd(), '.env') });

describe('Docker Compose integration: outage-runtime drill', () => {
  let sharedCtx: Omit<DrillContext, 'targetBaseUrl'>;

  beforeAll(async () => {
    const apiUrl = process.env.FLAGSMITH_API_URL || 'http://localhost:8000';
    const email = process.env.FLAGSMITH_ADMIN_EMAIL || 'admin@flagdrill.local';
    const password = process.env.FLAGSMITH_ADMIN_PASSWORD || 'flagdrill-dev';
    const envKey = process.env.FLAGSMITH_ENV_KEY;
    const projectId = Number(process.env.FLAGSMITH_PROJECT_ID || '1');

    if (!envKey) {
      throw new Error('FLAGSMITH_ENV_KEY is not set. Start Compose and run `pnpm flagdrill seed` first.');
    }

    const token = await loginToFlagsmith(apiUrl, email, password);
    const admin = new FlagsmithAdminClient({ baseUrl: apiUrl, token });
    const features = await admin.getFeatures(projectId);
    const feat = features.find((f) => f.name === 'checkout_v2');
    if (!feat) throw new Error('checkout_v2 feature not found in Flagsmith');

    const states = await admin.getFeatureStates(envKey);
    const state = states.find((s) =>
      typeof s.feature === 'number' ? s.feature === feat.id : s.feature.id === feat.id,
    );
    if (!state) throw new Error('checkout_v2 feature state not found');

    sharedCtx = {
      flagsmithApiUrl: apiUrl,
      flagsmithToken: token,
      envApiKey: envKey,
      environmentId: state.environment,
      projectId,
      featureKey: 'checkout_v2',
      featureId: feat.id,
      featureStateId: state.id,
      toxiproxyUrl: process.env.TOXIPROXY_URL || 'http://localhost:8474',
      proxyName: 'flagsmith',
      probes: [
        {
          method: 'GET',
          path: '/api/checkout/status',
          expectedStatus: 200,
          featureOn: { checkoutV2Enabled: true },
          featureOff: { checkoutV2Enabled: false },
          safeFallback: {
            checkoutV2Enabled: false,
            config: { maxItems: 1, theme: 'default' },
          },
        },
      ],
      thresholds: {
        maxP95LatencyMs: 2000,
        maxTimeToKillSeconds: 30,
      },
      allowDestructive: false,
    };
  });

  it('FAILs outage-runtime against checkout-naive and restores proxy cleanly', async () => {
    const drill = new OutageRuntimeDrill();
    const ctx: DrillContext = { ...sharedCtx, targetBaseUrl: 'http://localhost:4001' };

    const result = await runDrill(drill, ctx);
    expect(result.status).toBe('FAIL');
    expect(result.measurements.errorCount).toBeGreaterThan(0);
    expect(determineExitCode(computeScorecard([result]))).toBe(1);

    // Post-restore check: naive app responds 200 OK again
    const post = await executeProbe(ctx.targetBaseUrl, ctx.probes[0]!);
    expect(post.ok).toBe(true);
    expect(post.status).toBe(200);
  });

  it('PASSes outage-runtime against checkout-hardened', async () => {
    const drill = new OutageRuntimeDrill();
    const ctx: DrillContext = { ...sharedCtx, targetBaseUrl: 'http://localhost:4002' };

    const result = await runDrill(drill, ctx);
    expect(result.status).toBe('PASS');
    expect(result.measurements.errorCount).toBe(0);
    expect(determineExitCode(computeScorecard([result]))).toBe(0);
  });
});
