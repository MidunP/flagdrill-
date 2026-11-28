import { describe, it, expect } from 'vitest';
import { getConfiguredFeatureKeys, parseFlagdrillConfig } from '../src/config.js';

describe('parseFlagdrillConfig', () => {
  it('parses valid minimal config', () => {
    const raw = {
      target: {
        baseUrl: 'http://localhost:3001',
      },
      flagsmith: {
        apiUrl: 'http://localhost:8000',
        projectId: 1,
        environmentKey: 'test-env-key',
        featureKey: 'checkout_v2',
      },
      toxiproxy: {
        url: 'http://localhost:8474',
        proxyName: 'flagsmith',
      },
      probes: [
        {
          method: 'GET',
          path: '/api/checkout/status',
          expectedStatus: 200,
          featureOn: { checkoutV2Enabled: true },
          featureOff: { checkoutV2Enabled: false },
          safeFallback: { checkoutV2Enabled: false },
        },
      ],
      thresholds: {
        maxP95LatencyMs: 2000,
        maxTimeToKillSeconds: 30,
      },
    };

    const parsed = parseFlagdrillConfig(raw);
    expect(parsed.target.baseUrl).toBe('http://localhost:3001');
    expect(parsed.flagsmith.projectId).toBe(1);
    expect(parsed.allowDestructive).toBe(false);
    expect(parsed.probes[0]?.expectedStatus).toBe(200);
    expect(parsed.thresholds.observeWindowSeconds).toBe(7);
  });

  it('supports custom probe headers and observeWindowSeconds', () => {
    const raw = {
      target: { baseUrl: 'http://localhost:3001' },
      flagsmith: { projectId: 1, environmentKey: 'key', featureKey: 'flag' },
      toxiproxy: {},
      probes: [
        {
          method: 'POST',
          path: '/api/check',
          headers: { Authorization: 'Bearer token', 'x-tenant': 'acme' },
          body: { cartSize: 2 },
        },
      ],
      thresholds: { observeWindowSeconds: 12 },
    };

    const parsed = parseFlagdrillConfig(raw);
    expect(parsed.probes[0]?.headers).toEqual({ Authorization: 'Bearer token', 'x-tenant': 'acme' });
    expect(parsed.thresholds.observeWindowSeconds).toBe(12);
  });

  it('supports multi-flag featureKeys and deduplicates configured keys', () => {
    const raw = {
      target: { baseUrl: 'http://localhost:3001' },
      flagsmith: {
        projectId: 1,
        environmentKey: 'key',
        featureKey: 'checkout_v2',
        featureKeys: ['checkout_v2', 'promo_banner'],
      },
      toxiproxy: {},
      probes: [{ path: '/api/checkout/status' }],
      thresholds: {},
    };

    const parsed = parseFlagdrillConfig(raw);
    expect(getConfiguredFeatureKeys(parsed.flagsmith)).toEqual(['checkout_v2', 'promo_banner']);
  });

  it('rejects invalid baseUrl', () => {
    const raw = {
      target: {
        baseUrl: 'not-a-url',
      },
      flagsmith: {
        projectId: 1,
        environmentKey: 'key',
        featureKey: 'flag',
      },
      probes: [{ path: '/test' }],
      thresholds: {},
    };

    expect(() => parseFlagdrillConfig(raw)).toThrow();
  });

  it('expands ${ENV_VAR} placeholders in config strings', () => {
    const raw = {
      target: { baseUrl: 'http://localhost:4001' },
      flagsmith: {
        projectId: 1,
        environmentKey: '${FLAGSMITH_ENV_KEY}',
        featureKey: 'checkout_v2',
      },
      toxiproxy: {},
      probes: [{ path: '/api/checkout/status' }],
      thresholds: {},
    };

    const parsed = parseFlagdrillConfig(raw, { FLAGSMITH_ENV_KEY: 'resolved-env-key' });
    expect(parsed.flagsmith.environmentKey).toBe('resolved-env-key');
    expect(() => parseFlagdrillConfig(raw, {})).toThrow('FLAGSMITH_ENV_KEY');
  });

  it('rejects empty probes array', () => {
    const raw = {
      target: { baseUrl: 'http://localhost:3001' },
      flagsmith: {
        projectId: 1,
        environmentKey: 'key',
        featureKey: 'flag',
      },
      probes: [],
      thresholds: {},
    };

    expect(() => parseFlagdrillConfig(raw)).toThrow();
  });
});
