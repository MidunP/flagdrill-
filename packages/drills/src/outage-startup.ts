import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import type { Drill, DrillContext, DrillResult, DrillEvidence, FaultVerification } from '@flagdrill/core';
import { executeAllProbes } from '@flagdrill/core';
import { ToxiproxyClient } from '@flagdrill/toxiproxy';
import { evaluateAllProbes, waitForRecovery } from './helpers.js';

const execAsync = promisify(exec);

export class OutageStartupDrill implements Drill {
  readonly id = 'outage-startup';
  readonly description =
    'Disables Toxiproxy and restarts the target app to verify it boots and serves safe fallback during a Flagsmith outage.';

  private toxi(ctx: DrillContext): ToxiproxyClient {
    return new ToxiproxyClient({ baseUrl: ctx.toxiproxyUrl });
  }

  shouldSkip(ctx: DrillContext): string | null {
    if (!ctx.restartCommand || !ctx.restartCommand.trim()) {
      return 'No target.restartCommand configured; skipping outage-startup drill.';
    }
    return null;
  }

  async setup(ctx: DrillContext): Promise<void> {
    await this.toxi(ctx).enableProxy(ctx.proxyName);
  }

  async inject(ctx: DrillContext): Promise<void> {
    if (!ctx.restartCommand) {
      throw new Error('restartCommand is required for outage-startup');
    }
    // 1. Cut off Flagsmith via Toxiproxy
    await this.toxi(ctx).disableProxy(ctx.proxyName);
    // 2. Restart the app while Flagsmith is unreachable
    await execAsync(ctx.restartCommand, { timeout: 30000 });
  }

  async verifyFault(ctx: DrillContext): Promise<FaultVerification> {
    const toxi = this.toxi(ctx);
    const proxy = await toxi.getProxy(ctx.proxyName);
    const verified = !proxy.enabled;
    return {
      verified,
      checkedAt: new Date().toISOString(),
      evidence: verified
        ? `Toxiproxy confirmed proxy '${ctx.proxyName}' disabled before target boot`
        : `Toxiproxy reports proxy '${ctx.proxyName}' is still enabled`,
    };
  }

  async observe(ctx: DrillContext): Promise<DrillResult> {
    const evidence: DrillEvidence[] = [];
    if (ctx.probes.length === 0) {
      throw new Error('No probe configured for outage-startup drill');
    }

    const start = performance.now();
    const bootTimeoutMs = 15000;
    const bootPollIntervalMs = 500;
    let booted = false;

    // 1. Wait for app HTTP server to accept connections (all probes status !== 0)
    while (performance.now() - start < bootTimeoutMs) {
      const multi = await executeAllProbes(ctx.targetBaseUrl, ctx.probes, 8000);
      const anyResponded = multi.results.every(({ result }) => result.status !== 0);
      const first = multi.results[0];
      evidence.push({
        timestamp: new Date().toISOString(),
        event: anyResponded ? 'app_responded_after_restart' : 'waiting_for_boot',
        data: { status: first?.result.status, latencyMs: multi.maxLatencyMs, error: first?.result.error },
      });

      if (anyResponded) {
        booted = true;
        break;
      }
      await new Promise((r) => setTimeout(r, bootPollIntervalMs));
    }

    if (!booted) {
      return {
        id: this.id,
        status: 'FAIL',
        measurements: {
          durationMs: Math.round(performance.now() - start),
          probeCount: evidence.length,
          errorCount: evidence.length,
        },
        evidence,
        remediationHint:
          'Target app failed to start or respond within 15s while Flagsmith was unreachable. Ensure Flagsmith SDK initialization is non-blocking and uses short requestTimeoutSeconds + defaultFlagHandler.',
      };
    }

    // 2. Send verification probes while Flagsmith remains unreachable
    const rounds = 5;
    let probeCount = 0;
    let errorCount = 0;

    for (let i = 0; i < rounds; i++) {
      const tick = await evaluateAllProbes(ctx, 8000, (probe, res) => {
        const validFallback = probe.safeFallback
          ? res.matches.safeFallback
          : res.matches.featureOff || res.ok;
        return res.status === probe.expectedStatus && validFallback;
      });
      probeCount += tick.probeCount;
      errorCount += tick.errorCount;

      const first = tick.results[0];
      evidence.push({
        timestamp: new Date().toISOString(),
        event: tick.errorCount === 0 ? `startup_probe_${i + 1}_ok` : `startup_probe_${i + 1}_failed`,
        data: {
          probeIndex: i + 1,
          probesChecked: tick.probeCount,
          errorsInTick: tick.errorCount,
          status: first?.result.status,
          latencyMs: first?.result.latencyMs,
          matched: first?.result.matchedExpectation,
          body: first?.result.body,
          error: first?.result.error,
        },
      });

      if (i < rounds - 1) {
        await new Promise((r) => setTimeout(r, 300));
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
        ? 'App booted cleanly during a Flagsmith outage and served safe fallback responses.'
        : 'App booted but returned errors/unexpected responses without Flagsmith. Configure defaultFlagHandler, short requestTimeoutSeconds (e.g. 1s), and low retries so startup outages fall back cleanly.',
    };
  }

  async restore(ctx: DrillContext): Promise<void> {
    await this.toxi(ctx).enableProxy(ctx.proxyName);
    await waitForRecovery(ctx, 8000);
  }
}
