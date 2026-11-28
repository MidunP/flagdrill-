import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToxiproxyClient } from '../src/client.js';

describe('ToxiproxyClient', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('creates proxy, toggles enable/disable, and resets', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ name: 'flagsmith', listen: '0.0.0.0:8001', upstream: 'flagsmith:8000', enabled: true }),
      text: async () => '',
    } as unknown as Response);
    globalThis.fetch = fetchMock;

    const client = new ToxiproxyClient({ baseUrl: 'http://localhost:8474/' });
    const proxy = await client.createProxy('flagsmith', '0.0.0.0:8001', 'flagsmith:8000');
    await client.disableProxy('flagsmith');
    await client.enableProxy('flagsmith');
    await client.reset();

    expect(proxy.name).toBe('flagsmith');
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      'http://localhost:8474/proxies',
      'http://localhost:8474/proxies/flagsmith',
      'http://localhost:8474/proxies/flagsmith',
      'http://localhost:8474/reset',
    ]);
  });

  it('adds latency and timeout toxics and handles DELETE 204 cleanly', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ name: 'flagdrill_latency', type: 'latency', stream: 'downstream', toxicity: 1, attributes: { latency: 5000, jitter: 0 } }),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ name: 'flagdrill_timeout', type: 'timeout', stream: 'downstream', toxicity: 1, attributes: { timeout: 0 } }),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 204,
      } as unknown as Response);
    globalThis.fetch = fetchMock;

    const client = new ToxiproxyClient({ baseUrl: 'http://localhost:8474' });
    const lat = await client.addLatencyToxic('flagsmith', 5000, 0, 'downstream');
    const tout = await client.addTimeoutToxic('flagsmith', 0, 'downstream');
    await client.removeToxic('flagsmith', 'flagdrill_timeout');

    expect(lat.type).toBe('latency');
    expect(tout.type).toBe('timeout');
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:8474/proxies/flagsmith/toxics/flagdrill_timeout',
      expect.objectContaining({ method: 'DELETE' }),
    );
  });
});
