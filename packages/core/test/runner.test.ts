import { describe, it, expect, vi } from 'vitest';
import { runDrill } from '../src/runner.js';
import { redactSecrets } from '../src/redact.js';
import type { Drill, DrillContext } from '../src/types.js';

describe('runDrill runner lifecycle and contracts', () => {
  const dummyCtx: DrillContext = {
    flagsmithApiUrl: 'http://localhost:8000',
    flagsmithToken: 'token',
    envApiKey: 'env',
    projectId: 1,
    featureKey: 'flag',
    featureStateId: 1,
    toxiproxyUrl: 'http://localhost:8474',
    proxyName: 'flagsmith',
    targetBaseUrl: 'http://localhost:3001',
    probes: [
      {
        method: 'GET',
        path: '/health',
        expectedStatus: 200,
      },
    ],
    thresholds: {
      maxP95LatencyMs: 2000,
      maxTimeToKillSeconds: 30,
    },
    allowDestructive: false,
  };

  it('always calls restore() even if inject() throws', async () => {
    const restoreFn = vi.fn().mockResolvedValue(undefined);
    const mockDrill: Drill = {
      id: 'throw-drill',
      description: 'throws during inject',
      setup: vi.fn().mockResolvedValue(undefined),
      inject: vi.fn().mockRejectedValue(new Error('Chaos injection crashed')),
      observe: vi.fn(),
      restore: restoreFn,
    };

    // Mock fetch for baseline probes to return status 200
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 200,
      text: async () => JSON.stringify({ status: 'ok' }),
    } as unknown as Response);

    try {
      const res = await runDrill(mockDrill, dummyCtx);
      expect(restoreFn).toHaveBeenCalledTimes(1);
      expect(res.status).toBe('ERROR');
      expect(res.remediationHint).toContain('Chaos injection crashed');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('returns SKIPPED without calling setup or inject when shouldSkip returns a reason', async () => {
    const setupFn = vi.fn();
    const injectFn = vi.fn();
    const restoreFn = vi.fn();
    const mockDrill: Drill = {
      id: 'skip-drill',
      description: 'skips safely',
      shouldSkip: () => 'Destructive mode disabled',
      setup: setupFn,
      inject: injectFn,
      observe: vi.fn(),
      restore: restoreFn,
    };

    const res = await runDrill(mockDrill, dummyCtx);
    expect(res.status).toBe('SKIPPED');
    expect(res.remediationHint).toBe('Destructive mode disabled');
    expect(setupFn).not.toHaveBeenCalled();
    expect(injectFn).not.toHaveBeenCalled();
    expect(restoreFn).not.toHaveBeenCalled();
  });

  it('marks ERROR if baseline fails before drill starts', async () => {
    const mockDrill: Drill = {
      id: 'never-runs',
      description: 'never runs',
      setup: vi.fn().mockResolvedValue(undefined),
      inject: vi.fn(),
      observe: vi.fn(),
      restore: vi.fn().mockResolvedValue(undefined),
    };

    // Mock fetch returning 500 on baseline probe
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 500,
      text: async () => 'Internal Error',
    } as unknown as Response);

    try {
      const res = await runDrill(mockDrill, dummyCtx);
      expect(res.status).toBe('ERROR');
      expect(mockDrill.inject).not.toHaveBeenCalled();
      expect(mockDrill.observe).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('records post_restore_baseline_ok and redacts secret tokens in evidence', async () => {
    const passingDrill: Drill = {
      id: 'passing-drill',
      description: 'passes cleanly',
      setup: vi.fn().mockResolvedValue(undefined),
      inject: vi.fn().mockResolvedValue(undefined),
      observe: vi.fn().mockResolvedValue({
        id: 'passing-drill',
        status: 'PASS',
        measurements: { durationMs: 10, probeCount: 1, errorCount: 0 },
        evidence: [
          {
            timestamp: '2026-11-28T00:00:00.000Z',
            event: 'leaked_check',
            data: { header: 'Bearer super-secret-jwt-123', key: 'ser.abcdef123456' },
          },
        ],
        remediationHint: 'Passed with Token mysecret999',
      }),
      restore: vi.fn().mockResolvedValue(undefined),
    };

    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      status: 200,
      text: async () => JSON.stringify({ status: 'ok' }),
    } as unknown as Response);

    try {
      const res = await runDrill(passingDrill, dummyCtx);
      expect(res.status).toBe('PASS');
      expect(res.evidence.some((e) => e.event === 'post_restore_baseline_ok')).toBe(true);
      const serialized = JSON.stringify(res);
      expect(serialized).not.toContain('super-secret-jwt-123');
      expect(serialized).not.toContain('ser.abcdef123456');
      expect(serialized).not.toContain('mysecret999');
      expect(redactSecrets({ auth: 'Bearer abcdefgh' }).auth).toBe('Bearer [REDACTED]');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
