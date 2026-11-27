import type { Drill, DrillContext, DrillResult, DrillEvidence } from '@flagdrill/core';
import { executeProbe } from '@flagdrill/core';
import { ToxiproxyClient } from '@flagdrill/toxiproxy';

export class OutageRuntimeDrill implements Drill {
  readonly id = 'outage-runtime';
  readonly description =
    'Disables Toxiproxy to simulate Flagsmith runtime outage. Verifies app serves cached or safe fallback responses without 5xx errors.';

  private toxi(ctx: DrillContext): ToxiproxyClient {
    return new ToxiproxyClient({ baseUrl: ctx.toxiproxyUrl });
  }

  async setup(ctx: DrillContext): Promise<void> {
    const toxi = this.toxi(ctx);
    // Ensure proxy is enabled prior to drill
    await toxi.enableProxy(ctx.proxyName);
  }

  async inject(ctx: DrillContext): Promise<void> {
    const toxi = this.toxi(ctx);
    // Sever connection from target app to Flagsmith
    await toxi.disableProxy(ctx.proxyName);
  }

  async observe(ctx: DrillContext): Promise<DrillResult> {
    const evidence: DrillEvidence[] = [];
    const probe = ctx.probes[0];
    if (!probe) {
      throw new Error('No probe configured for outage-runtime drill');
    }

    const probeCount = 10;
    const probeIntervalMs = 400;
    let errorCount = 0;
    let safeFallbackCount = 0;
    let cachedLastKnownCount = 0;
    const start = performance.now();

    for (let i = 0; i < probeCount; i++) {
      const res = await executeProbe(ctx.targetBaseUrl, probe, 3000);
      
      const record = {
        probeIndex: i + 1,
        status: res.status,
        latencyMs: res.latencyMs,
        matched: res.matchedExpectation,
        error: res.error,
      };

      if (!res.ok || res.status >= 500) {
        errorCount++;
        evidence.push({
          timestamp: new Date().toISOString(),
          event: `probe_${i + 1}_failed`,
          data: record,
        });
      } else {
        if (res.matchedExpectation === 'safeFallback') safeFallbackCount++;
        if (res.matchedExpectation === 'featureOn') cachedLastKnownCount++;
        evidence.push({
          timestamp: new Date().toISOString(),
          event: `probe_${i + 1}_success`,
          data: record,
        });
      }

      if (i < probeCount - 1) {
        await new Promise((r) => setTimeout(r, probeIntervalMs));
      }
    }

    const durationMs = Math.round(performance.now() - start);
    const passed = errorCount === 0;

    return {
      id: this.id,
      status: passed ? 'PASS' : 'FAIL',
      measurements: {
        durationMs,
        probeCount,
        errorCount,
      },
      evidence,
      remediationHint: passed
        ? 'App successfully handled runtime outage using cached or safe fallback values.'
        : 'App returned 5xx errors during flag outage. Use @flagsmith/nodejs local evaluation (enableLocalEvaluation: true) and define defaultFlagHandler to return safe fallback values.',
    };
  }

  async restore(ctx: DrillContext): Promise<void> {
    const toxi = this.toxi(ctx);
    // Always restore proxy connectivity
    await toxi.enableProxy(ctx.proxyName);
  }
}
