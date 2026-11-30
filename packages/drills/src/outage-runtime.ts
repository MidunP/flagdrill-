import type { Drill, DrillContext, DrillResult, DrillEvidence, FaultVerification } from '@flagdrill/core';
import { ToxiproxyClient } from '@flagdrill/toxiproxy';
import { evaluateAllProbes } from './helpers.js';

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

  async verifyFault(ctx: DrillContext): Promise<FaultVerification> {
    const toxi = this.toxi(ctx);
    const proxy = await toxi.getProxy(ctx.proxyName);
    const verified = !proxy.enabled;
    return {
      verified,
      checkedAt: new Date().toISOString(),
      evidence: verified
        ? `Toxiproxy confirmed proxy '${ctx.proxyName}' is disabled (enabled: false)`
        : `Toxiproxy reports proxy '${ctx.proxyName}' is still enabled`,
    };
  }

  async observe(ctx: DrillContext): Promise<DrillResult> {
    const evidence: DrillEvidence[] = [];
    if (ctx.probes.length === 0) {
      throw new Error('No probe configured for outage-runtime drill');
    }

    const rounds = 10;
    const probeIntervalMs = 400;
    let probeCount = 0;
    let errorCount = 0;
    const start = performance.now();

    for (let i = 0; i < rounds; i++) {
      const tick = await evaluateAllProbes(ctx, 3000, (_probe, res) => res.ok && res.status < 500);
      probeCount += tick.probeCount;
      errorCount += tick.errorCount;

      const first = tick.results[0];
      const record = {
        probeIndex: i + 1,
        probesChecked: tick.probeCount,
        errorsInTick: tick.errorCount,
        status: first?.result.status,
        latencyMs: first?.result.latencyMs,
        matched: first?.result.matchedExpectation,
        error: first?.result.error,
      };

      evidence.push({
        timestamp: new Date().toISOString(),
        event: tick.errorCount > 0 ? `probe_${i + 1}_failed` : `probe_${i + 1}_success`,
        data: record,
      });

      if (i < rounds - 1) {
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
