import type { Drill, DrillContext, DrillResult, DrillEvidence, FaultVerification } from '@flagdrill/core';
import { calculatePercentile } from '@flagdrill/core';
import { ToxiproxyClient } from '@flagdrill/toxiproxy';
import { evaluateAllProbes } from './helpers.js';

export class SlowApiDrill implements Drill {
  readonly id = 'slow-api';
  readonly description =
    'Adds 5000ms network latency toxic via Toxiproxy. PASS if probe p95 stays below threshold and no errors occur.';

  private toxi(ctx: DrillContext): ToxiproxyClient {
    return new ToxiproxyClient({ baseUrl: ctx.toxiproxyUrl });
  }

  async setup(ctx: DrillContext): Promise<void> {
    const toxi = this.toxi(ctx);
    try {
      await toxi.removeToxic(ctx.proxyName, 'flagdrill_latency');
    } catch {
      // Ignore if toxic does not exist
    }
  }

  async inject(ctx: DrillContext): Promise<void> {
    const toxi = this.toxi(ctx);
    // Inject 5000ms latency on downstream traffic through the proxy
    await toxi.addLatencyToxic(ctx.proxyName, 5000, 0, 'downstream');
  }

  async verifyFault(ctx: DrillContext): Promise<FaultVerification> {
    const toxi = this.toxi(ctx);
    const toxics = await toxi.listToxics(ctx.proxyName);
    const hasLatency = toxics.some((t) => t.type === 'latency');
    return {
      verified: hasLatency,
      checkedAt: new Date().toISOString(),
      evidence: hasLatency
        ? `Toxiproxy confirmed latency toxic active on proxy '${ctx.proxyName}' (5000ms)`
        : `Toxiproxy failed to register latency toxic on proxy '${ctx.proxyName}'`,
    };
  }

  async observe(ctx: DrillContext): Promise<DrillResult> {
    const evidence: DrillEvidence[] = [];
    if (ctx.probes.length === 0) {
      throw new Error('No probe configured for slow-api drill');
    }

    const rounds = 5;
    const probeTimeoutMs = 8000;
    const latencies: number[] = [];
    let probeCount = 0;
    let errorCount = 0;
    const start = performance.now();

    for (let i = 0; i < rounds; i++) {
      const tick = await evaluateAllProbes(ctx, probeTimeoutMs, (_probe, res) => res.ok && res.status < 500);
      probeCount += tick.probeCount;
      errorCount += tick.errorCount;
      latencies.push(...tick.latencies);

      const first = tick.results[0];
      evidence.push({
        timestamp: new Date().toISOString(),
        event: tick.errorCount > 0 ? `probe_${i + 1}_failed` : `probe_${i + 1}_success`,
        data: {
          probeIndex: i + 1,
          probesChecked: tick.probeCount,
          errorsInTick: tick.errorCount,
          status: first?.result.status,
          latencyMs: first?.result.latencyMs,
          matched: first?.result.matchedExpectation,
          error: first?.result.error,
        },
      });

      if (i < rounds - 1) {
        await new Promise((r) => setTimeout(r, 200));
      }
    }

    const durationMs = Math.round(performance.now() - start);
    const p95 = calculatePercentile(latencies, 95);
    const maxP95 = ctx.thresholds.maxP95LatencyMs;
    const latencyPassed = p95 <= maxP95;
    const passed = latencyPassed && errorCount === 0;

    return {
      id: this.id,
      status: passed ? 'PASS' : 'FAIL',
      measurements: {
        durationMs,
        probeCount,
        errorCount,
        p95LatencyMs: p95,
      },
      evidence,
      remediationHint: passed
        ? `Probe p95 latency (${p95}ms) remained well below threshold (${maxP95}ms).`
        : `Probe p95 latency (${p95}ms) exceeded threshold (${maxP95}ms). Use @flagsmith/nodejs local evaluation (enableLocalEvaluation: true) so flag evaluation never blocks on external network I/O.`,
    };
  }

  async restore(ctx: DrillContext): Promise<void> {
    const toxi = this.toxi(ctx);
    try {
      await toxi.removeToxic(ctx.proxyName, 'flagdrill_latency');
    } catch {
      // Ignore if already removed
    }
  }
}
