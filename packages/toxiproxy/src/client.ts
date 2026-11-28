import type { ProxyConfig, Toxic, ToxicCreateBody, ToxicStream } from './types.js';

class ToxiproxyError extends Error {
  constructor(
    public readonly method: string,
    public readonly path: string,
    public readonly status: number,
    public readonly body: string,
  ) {
    super(`Toxiproxy ${method} ${path} → HTTP ${status}: ${body}`);
    this.name = 'ToxiproxyError';
  }
}

export interface ToxiproxyClientOptions {
  /** e.g. http://localhost:8474 */
  baseUrl: string;
}

/**
 * Typed HTTP client for the Toxiproxy control API.
 * Docs: https://github.com/Shopify/toxiproxy#http-api
 *
 * FlagDrill uses this to:
 * - Create the flagsmith proxy on `flagdrill seed`
 * - Disable/enable the proxy for outage drills
 * - Inject and remove latency toxics for slow-api drill
 * - POST /reset to clean up after any drill
 */
export class ToxiproxyClient {
  private readonly baseUrl: string;

  constructor(opts: ToxiproxyClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/$/, '');
  }

  // ── internal ──────────────────────────────────────────────────────────────

  private async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(10_000),
      ...(body !== undefined && { body: JSON.stringify(body) }),
    } as RequestInit);

    if (res.status === 204 || res.status === 200 && method === 'DELETE') {
      return undefined as T;
    }

    if (!res.ok) {
      const text = await res.text();
      throw new ToxiproxyError(method, path, res.status, text);
    }
    return res.json() as Promise<T>;
  }

  // ── health ────────────────────────────────────────────────────────────────

  /** GET /version — returns the Toxiproxy version string. */
  async version(): Promise<string> {
    const res = await this.req<string>('GET', '/version');
    return res;
  }

  // ── proxies ───────────────────────────────────────────────────────────────

  /**
   * POST /proxies
   * Creates a new proxy.
   * Throws ToxiproxyError with status 409 if proxy name already exists.
   * Callers should catch 409 and treat it as "already exists" (idempotent).
   */
  async createProxy(name: string, listen: string, upstream: string): Promise<ProxyConfig> {
    return this.req<ProxyConfig>('POST', '/proxies', {
      name,
      listen,
      upstream,
      enabled: true,
    });
  }

  /** GET /proxies/<name> */
  async getProxy(name: string): Promise<ProxyConfig> {
    return this.req<ProxyConfig>('GET', `/proxies/${name}`);
  }

  /**
   * POST /proxies/<name>
   * Sets `enabled: false` → drops all TCP connections through the proxy.
   * This simulates a complete Flagsmith outage for the demo app.
   * The proxy config is preserved; call enableProxy() to restore.
   */
  async disableProxy(name: string): Promise<void> {
    await this.req<void>('POST', `/proxies/${name}`, { enabled: false });
  }

  /**
   * POST /proxies/<name>
   * Sets `enabled: true` → restores the proxy to normal operation.
   */
  async enableProxy(name: string): Promise<void> {
    await this.req<void>('POST', `/proxies/${name}`, { enabled: true });
  }

  // ── toxics ────────────────────────────────────────────────────────────────

  /**
   * POST /proxies/<name>/toxics
   * Adds a latency toxic. All traffic through the proxy is delayed by
   * `latencyMs` milliseconds.
   *
   * Returns the created Toxic so callers can reference its name for removal.
   */
  async addLatencyToxic(
    proxyName: string,
    latencyMs: number,
    jitterMs = 0,
    stream: ToxicStream = 'upstream',
  ): Promise<Toxic> {
    const body: ToxicCreateBody = {
      name: 'flagdrill_latency',
      type: 'latency',
      stream,
      toxicity: 1.0,
      attributes: { latency: latencyMs, jitter: jitterMs },
    };
    return this.req<Toxic>('POST', `/proxies/${proxyName}/toxics`, body);
  }

  /**
   * POST /proxies/<name>/toxics
   * Adds a timeout toxic that stops all data forwarding on the socket and
   * optionally closes it after `timeoutMs` (0 = hang forever without closing).
   */
  async addTimeoutToxic(
    proxyName: string,
    timeoutMs = 0,
    stream: ToxicStream = 'downstream',
  ): Promise<Toxic> {
    const body: ToxicCreateBody = {
      name: 'flagdrill_timeout',
      type: 'timeout',
      stream,
      toxicity: 1.0,
      attributes: { timeout: timeoutMs },
    };
    return this.req<Toxic>('POST', `/proxies/${proxyName}/toxics`, body);
  }

  /** DELETE /proxies/<name>/toxics/<toxicName> */
  async removeToxic(proxyName: string, toxicName: string): Promise<void> {
    await this.req<void>('DELETE', `/proxies/${proxyName}/toxics/${toxicName}`);
  }

  /** GET /proxies/<name>/toxics — lists all active toxics on a proxy. */
  async listToxics(proxyName: string): Promise<Toxic[]> {
    return this.req<Toxic[]>('GET', `/proxies/${proxyName}/toxics`);
  }

  /**
   * POST /reset
   * Re-enables ALL proxies and removes ALL toxics.
   * Called by the runner's emergency restore on SIGINT / unhandled errors.
   */
  async reset(): Promise<void> {
    await this.req<void>('POST', '/reset');
  }
}
