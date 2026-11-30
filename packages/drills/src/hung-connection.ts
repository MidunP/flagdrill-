import type { Drill, DrillContext, DrillResult, DrillEvidence, FaultVerification } from '@flagdrill/core';
import { calculatePercentile } from '@flagdrill/core';
import { ToxiproxyClient } from '@flagdrill/toxiproxy';
import { evaluateAllProbes } from './helpers.js';

export class HungConnectionDrill implements Drill {
  readonly id = 'hung-connection';
  readonly description =
    'Injects a TCP timeout toxic (blackholed socket that accepts connections then hangs) via Toxiproxy. PASS if app responds promptly with 0 errors.';

  private toxi(ctx: DrillContext): ToxiproxyClient {
    return new ToxiproxyClient({ baseUrl: ctx.toxiproxyUrl });
  }

  async setup(ctx: DrillContext): Promise<void> {
    const toxi = this.toxi(ctx);
    await toxi.enableProxy(ctx.proxyName);
    try {
      await toxi.removeToxic(ctx.proxyName, 'flagdrill_timeout');
    } catch {
      // Ignore if toxic does not exist
    }
  }

  async inject(ctx: DrillContext): Promise<void> {
    // timeout=0 stops all response data indefinitely while keeping the TCP socket open
    await this.toxi(ctx).addTimeoutToxic(ctx.proxyName, 0, 'downstream');
  }

  async verifyFault(ctx: DrillContext): Promise<FaultVerification> {
    const toxi = this.toxi(ctx);
    const toxics = await toxi.listToxics(ctx.proxyName);
    const hasTimeout = toxics.some((t) => t.type === 'timeout');
    return {
      verified: hasTimeout,
      checkedAt: new Date().toISOString(),
      evidence: hasTimeout
        ? `Toxiproxy confirmed blackholed TCP timeout toxic active on '${ctx.proxyName}'`
        : `Toxiproxy failed to register timeout toxic on '${ctx.proxyName}'`,
    };
  }

  async observe(ctx: DrillContext): Promise<DrillResult> {
    const evidence: DrillEvidence[] = [];
    if (ctx.probes.length === 0) {
      throw new Error('No probe configured for hung-connection drill');
    }

    const rounds = 5;
    const probeTimeoutMs = 3000;
    const latencies: number[] = [];
    let probeCount = 0;
    let errorCount = 0;
    const start = performance.now();

    for (let i = 0; i < rounds; i++) {
      const tick = await evaluateAllProbes(ctx, probeTimeoutMs, (probe, res) => {
        return res.ok && res.status < 500 && res.status === probe.expectedStatus;
      });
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
    const passed = errorCount === 0 && p95 <= maxP95;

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
        ? `App resisted hung Flagsmith TCP sockets (p95 ${p95}ms, 0 errors).`
        : `App hung or failed on blackholed TCP connections (errors: ${errorCount}, p95: ${p95}ms). Set enableLocalEvaluation: true plus tight requestTimeoutSeconds (e.g. 1s) and low retries so stalled sockets fail fast.`,
    };
  }

  async restore(ctx: DrillContext): Promise<void> {
    const toxi = this.toxi(ctx);
    try {
      await toxi.removeToxic(ctx.proxyName, 'flagdrill_timeout');
    } catch {
      // Ignore if already removed
    }
    await toxi.enableProxy(ctx.proxyName);
  }
}
