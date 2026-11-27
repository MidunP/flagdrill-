import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import type { Drill, DrillContext, DrillResult, DrillEvidence } from '@flagdrill/core';
import { executeProbe } from '@flagdrill/core';
import { ToxiproxyClient } from '@flagdrill/toxiproxy';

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

  async observe(ctx: DrillContext): Promise<DrillResult> {
    const evidence: DrillEvidence[] = [];
    const probe = ctx.probes[0];
    if (!probe) {
      throw new Error('No probe configured for outage-startup drill');
    }

    const start = performance.now();
    const bootTimeoutMs = 15000;
    const bootPollIntervalMs = 500;
    let booted = false;

    // 1. Wait for app HTTP server to accept connections (status !== 0)
    while (performance.now() - start < bootTimeoutMs) {
      const res = await executeProbe(ctx.targetBaseUrl, probe, 8000);
      evidence.push({
        timestamp: new Date().toISOString(),
        event: res.status !== 0 ? 'app_responded_after_restart' : 'waiting_for_boot',
        data: { status: res.status, latencyMs: res.latencyMs, error: res.error },
      });

      if (res.status !== 0) {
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
    const verifyCount = 5;
    let errorCount = 0;

    for (let i = 0; i < verifyCount; i++) {
      const res = await executeProbe(ctx.targetBaseUrl, probe, 8000);
      const validFallback = probe.safeFallback
        ? res.matches.safeFallback
        : res.matches.featureOff || res.ok;

      const ok = res.status === probe.expectedStatus && validFallback;
      if (!ok) errorCount++;

      evidence.push({
        timestamp: new Date().toISOString(),
        event: ok ? `startup_probe_${i + 1}_ok` : `startup_probe_${i + 1}_failed`,
        data: {
          probeIndex: i + 1,
          status: res.status,
          latencyMs: res.latencyMs,
          matched: res.matchedExpectation,
          body: res.body,
          error: res.error,
        },
      });

      if (i < verifyCount - 1) {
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
        probeCount: verifyCount,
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

    // Wait briefly for app to settle and refresh flags once Flagsmith is back
    const probe = ctx.probes[0];
    if (!probe) return;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const res = await executeProbe(ctx.targetBaseUrl, probe, 3000);
      if (res.matches.featureOn || (!probe.featureOn && res.ok)) {
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}
