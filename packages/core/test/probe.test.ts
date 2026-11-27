import { describe, it, expect } from 'vitest';
import { matchesPattern } from '../src/probe.js';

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
