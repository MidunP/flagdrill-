/**
 * TypeScript shapes for every Flagsmith Admin API response we use.
 * Based on: https://docs.flagsmith.com/clients/rest
 * and verified against the self-hosted API (see docs/api-notes.md).
 */

export interface Organisation {
  id: number;
  name: string;
}

export interface Project {
  id: number;
  name: string;
  organisation: number;
}

export interface Environment {
  id: number;
  name: string;
  /** Client-side key: used by browser SDKs. */
  api_key: string;
  project: number;
}

export interface Feature {
  id: number;
  name: string;
  description: string;
  default_enabled: boolean;
  /** Initial value stored as a string (even if it represents JSON). */
  initial_value: string | null;
  project: number;
}

export interface FeatureState {
  id: number;
  feature: number | { id: number; name: string };
  enabled: boolean;
  /**
   * The remote config value. Flagsmith stores this as a raw string.
   * Clients parse it themselves; FlagDrill tests that behaviour.
   */
  feature_state_value: string | number | boolean | null;
  environment: number;
}

export interface SdkKey {
  id: number;
  name: string;
  /** The actual key string — starts with 'ser.' for server-side keys. */
  key: string;
  is_server_key: boolean;
}

/** Django REST Framework paginated list envelope. */
export interface Paginated<T> {
  count: number;
  next: string | null;
  previous: string | null;
  results: T[];
}

/** Login response. */
export interface AuthToken {
  key: string;
}
