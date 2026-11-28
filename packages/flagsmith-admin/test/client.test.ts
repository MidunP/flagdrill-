import { afterEach, describe, expect, it, vi } from 'vitest';
import { FlagsmithAdminClient, isVersioningError, loginToFlagsmith } from '../src/client.js';

describe('FlagsmithAdminClient', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('exchanges credentials via loginToFlagsmith', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ key: 'tok_123' }),
    } as unknown as Response);
    globalThis.fetch = fetchMock;

    const token = await loginToFlagsmith('http://localhost:8000', 'admin@flagdrill.local', 'pw');
    expect(token).toBe('tok_123');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://localhost:8000/api/v1/auth/login/',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('unwraps both paginated and array responses and updates feature states', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          count: 1,
          next: null,
          previous: null,
          results: [{ id: 10, feature: 3, enabled: true, feature_state_value: '{}', environment: 1 }],
        }),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ id: 3, name: 'checkout_v2', description: '', default_enabled: true, initial_value: '{}', project: 1 }],
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 10, feature: 3, enabled: false, feature_state_value: '{}', environment: 1 }),
      } as unknown as Response);
    globalThis.fetch = fetchMock;

    const client = new FlagsmithAdminClient({ baseUrl: 'http://localhost:8000/', token: 'tok_123' });
    const states = await client.getFeatureStates('env_abc');
    const features = await client.getFeatures(1);
    const updated = await client.updateFeatureState('env_abc', 10, { enabled: false });

    expect(states).toHaveLength(1);
    expect(features[0]?.name).toBe('checkout_v2');
    expect(updated.enabled).toBe(false);
  });

  it('detects Feature Versioning v2 HTTP 400 errors via isVersioningError', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      text: async () => 'Cannot update feature state directly when versioning is enabled',
    } as unknown as Response);

    const client = new FlagsmithAdminClient({ baseUrl: 'http://localhost:8000', token: 'tok' });
    try {
      await client.updateFeatureState('env_abc', 10, { enabled: false });
      expect.unreachable('Expected FlagsmithApiError');
    } catch (err: unknown) {
      expect(isVersioningError(err)).toBe(true);
    }
  });

  it('follows DRF pagination next links across multiple pages', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          count: 2,
          next: 'http://localhost:8000/api/v1/projects/1/features/?page=2',
          previous: null,
          results: [{ id: 1, name: 'flag_a', description: '', default_enabled: true, initial_value: null, project: 1 }],
        }),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          count: 2,
          next: null,
          previous: null,
          results: [{ id: 2, name: 'flag_b', description: '', default_enabled: false, initial_value: null, project: 1 }],
        }),
      } as unknown as Response);
    globalThis.fetch = fetchMock;

    const client = new FlagsmithAdminClient({ baseUrl: 'http://localhost:8000', token: 'tok' });
    const features = await client.getFeatures(1);
    expect(features.map((f) => f.name)).toEqual(['flag_a', 'flag_b']);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('falls back to Feature Versioning v2 publish_immediately on versioning 400 error', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => 'Cannot update feature state directly when versioning is enabled',
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => [{ id: 10, feature: 3, enabled: true, feature_state_value: '{"maxItems":10}', environment: 4 }],
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({ uuid: 'ver-1', published: true }),
      } as unknown as Response);
    globalThis.fetch = fetchMock;

    const client = new FlagsmithAdminClient({ baseUrl: 'http://localhost:8000', token: 'tok' });
    await client.updateFeatureStateSafe(
      'env_abc',
      10,
      { enabled: false },
      { environmentId: 4, featureId: 3 },
    );

    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      'http://localhost:8000/api/v1/environments/4/features/3/versions/',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          publish_immediately: true,
          feature_states_to_update: [
            {
              feature_segment: null,
              enabled: false,
              feature_state_value: { type: 'unicode', string_value: '{"maxItems":10}' },
            },
          ],
        }),
      }),
    );
  });
});
