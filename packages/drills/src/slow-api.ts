import type { Drill, DrillContext, DrillResult, DrillEvidence } from '@flagdrill/core';
import { executeProbe, calculatePercentile } from '@flagdrill/core';
import { ToxiproxyClient } from '@flagdrill/toxiproxy';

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

  async observe(ctx: DrillContext): Promise<DrillResult> {
    const evidence: DrillEvidence[] = [];
    const probe = ctx.probes[0];
    if (!probe) {
      throw new Error('No probe configured for slow-api drill');
    }

    const probeCount = 5;
    const probeTimeoutMs = 8000;
    const latencies: number[] = [];
    let errorCount = 0;
    const start = performance.now();

    for (let i = 0; i < probeCount; i++) {
      const res = await executeProbe(ctx.targetBaseUrl, probe, probeTimeoutMs);
      latencies.push(res.latencyMs);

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
        evidence.push({
          timestamp: new Date().toISOString(),
          event: `probe_${i + 1}_success`,
          data: record,
        });
      }

      if (i < probeCount - 1) {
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
