import { describe, it, expect, vi, afterEach } from 'vitest';
import { FlagMissingDrill } from '../src/flag-missing.js';
import { OutageStartupDrill } from '../src/outage-startup.js';
import type { DrillContext } from '@flagdrill/core';

const baseCtx: DrillContext = {
  flagsmithApiUrl: 'http://localhost:8000',
  flagsmithToken: 'token',
  envApiKey: 'env-key',
  projectId: 1,
  featureKey: 'checkout_v2',
  featureStateId: 1,
  toxiproxyUrl: 'http://localhost:8474',
  proxyName: 'flagsmith',
  targetBaseUrl: 'http://localhost:4002',
  probes: [
    {
      method: 'GET',
      path: '/api/checkout/status',
      expectedStatus: 200,
      featureOn: { checkoutV2Enabled: true },
      featureOff: { checkoutV2Enabled: false },
      safeFallback: { checkoutV2Enabled: false, config: { maxItems: 1, theme: 'default' } },
    },
  ],
  thresholds: { maxP95LatencyMs: 2000, maxTimeToKillSeconds: 30 },
  allowDestructive: false,
};

describe('P1 drill safety guards', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('outage-startup skips when restartCommand is absent', () => {
    const drill = new OutageStartupDrill();
    expect(drill.shouldSkip(baseCtx)).toContain('restartCommand');
    expect(drill.shouldSkip({ ...baseCtx, restartCommand: 'docker compose restart app' })).toBeNull();
  });

  it('flag-missing skips when allowDestructive is false', async () => {
    const drill = new FlagMissingDrill();
    const reason = await drill.shouldSkip(baseCtx);
    expect(reason).toContain('allowDestructive is false');
  });

  it('flag-missing refuses to run against a non-drill project even when allowDestructive is true', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [{ id: 1, name: 'production-payments', organisation: 1 }],
    } as unknown as Response);

    const drill = new FlagMissingDrill();
    const reason = await drill.shouldSkip({ ...baseCtx, allowDestructive: true });
    expect(reason).toContain('production-payments');
    expect(reason).toContain('drill');
  });

  it('flag-missing allows dedicated drill projects when allowDestructive is true', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => [{ id: 1, name: 'flagdrill-demo', organisation: 1 }],
    } as unknown as Response);

    const drill = new FlagMissingDrill();
    const reason = await drill.shouldSkip({ ...baseCtx, allowDestructive: true });
    expect(reason).toBeNull();
  });
});
