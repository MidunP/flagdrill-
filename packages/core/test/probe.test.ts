import { describe, it, expect, vi, afterEach } from 'vitest';
import { executeAllProbes, matchesPattern } from '../src/probe.js';

describe('matchesPattern', () => {
  it('matches nested objects regardless of property order', () => {
    const body = {
      checkoutV2Enabled: false,
      config: { theme: 'default', maxItems: 1 },
      extraField: 'ignored',
    };

    expect(
      matchesPattern(body, {
        checkoutV2Enabled: false,
        config: { maxItems: 1, theme: 'default' },
      }),
    ).toBe(true);
  });

  it('rejects mismatched nested field values', () => {
    const body = {
      checkoutV2Enabled: true,
      config: { maxItems: 10, theme: 'default' },
    };

    expect(
      matchesPattern(body, {
        checkoutV2Enabled: false,
        config: { maxItems: 1, theme: 'default' },
      }),
    ).toBe(false);
  });

  it('rejects wrong-type config values', () => {
    const body = {
      checkoutV2Enabled: true,
      config: 'wrong-type-not-an-object',
    };

    expect(
      matchesPattern(body, {
        checkoutV2Enabled: false,
        config: { maxItems: 1, theme: 'default' },
      }),
    ).toBe(false);
  });
});

describe('executeAllProbes', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('forwards custom headers and aggregates multi-probe results', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      text: async () => JSON.stringify({ ok: true }),
    } as unknown as Response);
    globalThis.fetch = fetchMock;

    const multi = await executeAllProbes('http://localhost:4002', [
      {
        method: 'GET',
        path: '/api/one',
        headers: { 'x-api-key': 'secret-test' },
        expectedStatus: 200,
      },
      {
        method: 'POST',
        path: '/api/two',
        body: { count: 1 },
        expectedStatus: 200,
      },
    ]);

    expect(multi.allOk).toBe(true);
    expect(multi.anyServerError).toBe(false);
    expect(multi.results).toHaveLength(2);
    const firstCallInit = fetchMock.mock.calls[0]?.[1] as { headers?: Record<string, string> };
    expect(firstCallInit.headers?.['x-api-key']).toBe('secret-test');
  });
});
