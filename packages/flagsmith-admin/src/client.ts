import type {
  AuthToken,
  Environment,
  Feature,
  FeatureState,
  Organisation,
  Paginated,
  Project,
  SdkKey,
} from './types.js';

// ─── helpers ────────────────────────────────────────────────────────────────

class FlagsmithApiError extends Error {
  constructor(
    public readonly method: string,
    public readonly path: string,
    public readonly status: number,
    public readonly body: string,
  ) {
    super(`Flagsmith API ${method} ${path} → HTTP ${status}: ${body}`);
    this.name = 'FlagsmithApiError';
  }
}

/** Converts a primitive Flagsmith feature_state_value into v2 FeatureStateValueSerializer input. */
function toFlagsmithValueInput(val: string | number | boolean | null | undefined): Record<string, unknown> | undefined {
  if (val === undefined) return undefined;
  if (val === null) return { type: 'unicode', string_value: null };
  if (typeof val === 'boolean') return { type: 'bool', boolean_value: val };
  if (typeof val === 'number' && Number.isInteger(val)) return { type: 'int', integer_value: val };
  return { type: 'unicode', string_value: String(val) };
}

/** Returns true when the error is a versioned-environment 400. */
export function isVersioningError(err: unknown): boolean {
  return (
    err instanceof FlagsmithApiError &&
    err.status === 400 &&
    err.body.includes('versioning')
  );
}

// ─── login ──────────────────────────────────────────────────────────────────

/**
 * Exchanges email + password for a Flagsmith API token.
 * Uses the same endpoint as the dashboard login.
 *
 * POST /api/v1/auth/login/
 */
export async function loginToFlagsmith(
  baseUrl: string,
  email: string,
  password: string,
): Promise<string> {
  const res = await fetch(`${baseUrl}/api/v1/auth/login/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new FlagsmithApiError('POST', '/api/v1/auth/login/', res.status, body);
  }
  const data = (await res.json()) as AuthToken;
  return data.key;
}

// ─── client ─────────────────────────────────────────────────────────────────

export interface FlagsmithAdminClientOptions {
  baseUrl: string; // e.g. http://localhost:8000
  token: string;   // Authorization: Token <token>
}

/**
 * Typed wrapper around the Flagsmith Management API.
 * All methods throw FlagsmithApiError on non-2xx responses so callers
 * can decide how to handle them (seed retries, drills surface as ERROR).
 */
export class FlagsmithAdminClient {
  private readonly baseUrl: string;
  private readonly token: string;

  constructor(opts: FlagsmithAdminClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, '');
    this.token = opts.token;
  }

  // ── internal ──────────────────────────────────────────────────────────────

  private async req<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const targetUrl = path.startsWith('http://') || path.startsWith('https://')
      ? path
      : `${this.baseUrl}${path}`;

    const res = await fetch(targetUrl, {
      method,
      headers: {
        Authorization: `Token ${this.token}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
      ...(body !== undefined && { body: JSON.stringify(body) }),
    } as RequestInit);

    // 204 No Content (e.g. DELETE)
    if (res.status === 204) return undefined as T;

    if (!res.ok) {
      const text = await res.text();
      throw new FlagsmithApiError(method, path, res.status, text);
    }
    return res.json() as Promise<T>;
  }

  private async list<T>(path: string): Promise<T[]> {
    const collected: T[] = [];
    let nextPath: string | null = path;
    const maxPages = 50;

    for (let page = 0; page < maxPages && nextPath; page++) {
      const data: Paginated<T> | T[] = await this.req<Paginated<T> | T[]>('GET', nextPath);
      if (Array.isArray(data)) {
        collected.push(...data);
        break;
      }
      if (data && Array.isArray(data.results)) {
        collected.push(...data.results);
        nextPath = data.next;
      } else {
        break;
      }
    }

    return collected;
  }

  // ── organisations ─────────────────────────────────────────────────────────

  /** GET /api/v1/organisations/ */
  async getOrganisations(): Promise<Organisation[]> {
    return this.list<Organisation>('/api/v1/organisations/');
  }

  /**
   * POST /api/v1/organisations/
   * Creates a new organisation. Only needed when Flagsmith is freshly installed
   * and no organisation exists yet.
   */
  async createOrganisation(name: string): Promise<Organisation> {
    return this.req<Organisation>('POST', '/api/v1/organisations/', { name });
  }

  // ── projects ──────────────────────────────────────────────────────────────

  /** GET /api/v1/projects/ */
  async getProjects(): Promise<Project[]> {
    return this.list<Project>('/api/v1/projects/');
  }

  /** POST /api/v1/projects/ */
  async createProject(name: string, organisationId: number): Promise<Project> {
    return this.req<Project>('POST', '/api/v1/projects/', {
      name,
      organisation: organisationId,
    });
  }

  // ── environments ──────────────────────────────────────────────────────────

  /** GET /api/v1/environments/?project=<id> */
  async getEnvironments(projectId: number): Promise<Environment[]> {
    return this.list<Environment>(`/api/v1/environments/?project=${projectId}`);
  }

  /** POST /api/v1/environments/ */
  async createEnvironment(name: string, projectId: number): Promise<Environment> {
    return this.req<Environment>('POST', '/api/v1/environments/', {
      name,
      project: projectId,
    });
  }

  // ── features ──────────────────────────────────────────────────────────────

  /** GET /api/v1/projects/<id>/features/ */
  async getFeatures(projectId: number): Promise<Feature[]> {
    return this.list<Feature>(`/api/v1/projects/${projectId}/features/`);
  }

  /**
   * POST /api/v1/projects/<id>/features/
   * Creates a feature flag in a project.
   * The flag is automatically available in all environments of the project.
   */
  async createFeature(
    projectId: number,
    name: string,
    initialValue: string,
    defaultEnabled: boolean,
  ): Promise<Feature> {
    return this.req<Feature>('POST', `/api/v1/projects/${projectId}/features/`, {
      name,
      initial_value: initialValue,
      default_enabled: defaultEnabled,
    });
  }

  /**
   * DELETE /api/v1/projects/<id>/features/<featureId>/
   * ⚠️  DESTRUCTIVE: removes the flag from ALL environments in the project.
   * Only called by the flag-missing drill when allowDestructive=true.
   */
  async deleteFeature(projectId: number, featureId: number): Promise<void> {
    await this.req<void>('DELETE', `/api/v1/projects/${projectId}/features/${featureId}/`);
  }

  // ── feature states ────────────────────────────────────────────────────────

  /**
   * GET /api/v1/environments/<envKey>/featurestates/
   * Returns the per-environment toggle + value for every feature.
   */
  async getFeatureStates(envApiKey: string): Promise<FeatureState[]> {
    return this.list<FeatureState>(
      `/api/v1/environments/${envApiKey}/featurestates/`,
    );
  }

  /**
   * Returns a single feature state by its ID within an environment.
   */
  async getFeatureState(envApiKey: string, featureStateId: number): Promise<FeatureState> {
    const states = await this.getFeatureStates(envApiKey);
    const found = states.find((s) => s.id === featureStateId);
    if (!found) {
      throw new Error(`Feature state ${featureStateId} not found in environment ${envApiKey}`);
    }
    return found;
  }

  /**
   * PATCH /api/v1/environments/<envKey>/featurestates/<id>/
   * Updates enabled state and/or the remote config value.
   *
   * ⚠️  Returns HTTP 400 if Feature Versioning v2 is enabled on the environment.
   * Check isVersioningError(err) and use the versioned endpoints instead.
   */
  async updateFeatureState(
    envApiKey: string,
    featureStateId: number,
    patch: {
      enabled?: boolean;
      feature_state_value?: string | number | boolean | null;
    },
  ): Promise<FeatureState> {
    return this.req<FeatureState>(
      'PATCH',
      `/api/v1/environments/${envApiKey}/featurestates/${featureStateId}/`,
      patch,
    );
  }

  /**
   * Updates a feature state across both unversioned and Feature Versioning v2 environments.
   * Tries direct PATCH first; if Flagsmith returns a versioning 400 error and
   * environmentId + featureId are available, creates and immediately publishes a new version.
   */
  async updateFeatureStateSafe(
    envApiKey: string,
    featureStateId: number,
    patch: {
      enabled?: boolean;
      feature_state_value?: string | number | boolean | null;
    },
    ids?: {
      environmentId?: number;
      featureId?: number;
    },
  ): Promise<void> {
    try {
      await this.updateFeatureState(envApiKey, featureStateId, patch);
    } catch (err: unknown) {
      if (!isVersioningError(err) || !ids?.environmentId || !ids?.featureId) {
        throw err;
      }

      const states = await this.getFeatureStates(envApiKey);
      const current = states.find((s) => s.id === featureStateId);
      const nextEnabled = patch.enabled ?? current?.enabled ?? false;
      const nextRawValue =
        'feature_state_value' in patch
          ? patch.feature_state_value
          : current?.feature_state_value;
      const nextValuePayload = toFlagsmithValueInput(nextRawValue);

      await this.req<unknown>(
        'POST',
        `/api/v1/environments/${ids.environmentId}/features/${ids.featureId}/versions/`,
        {
          publish_immediately: true,
          feature_states_to_update: [
            {
              feature_segment: null,
              enabled: nextEnabled,
              ...(nextValuePayload !== undefined ? { feature_state_value: nextValuePayload } : {}),
            },
          ],
        },
      );
    }
  }

  // ── SDK keys ──────────────────────────────────────────────────────────────

  /** GET /api/v1/environments/<envKey>/api-keys/ */
  async getSdkKeys(envApiKey: string): Promise<SdkKey[]> {
    return this.list<SdkKey>(`/api/v1/environments/${envApiKey}/api-keys/`);
  }

  /**
   * POST /api/v1/environments/<envKey>/api-keys/
   * Creates a server-side key (key starts with 'ser.').
   * Required for enableLocalEvaluation in the Node SDK.
   */
  async createSdkKey(envApiKey: string, name: string): Promise<SdkKey> {
    return this.req<SdkKey>(
      'POST',
      `/api/v1/environments/${envApiKey}/api-keys/`,
      { name },
    );
  }
}
