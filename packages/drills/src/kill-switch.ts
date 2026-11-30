import type { Drill, DrillContext, DrillResult, DrillEvidence, FaultVerification } from '@flagdrill/core';
import { executeAllProbes } from '@flagdrill/core';
import { FlagsmithAdminClient } from '@flagdrill/flagsmith-admin';

export class KillSwitchDrill implements Drill {
  readonly id = 'kill-switch';
  readonly description =
    'Disables feature flag via Flagsmith Admin API and measures time-to-kill until app reflects the disabled state.';

  private admin(ctx: DrillContext): FlagsmithAdminClient {
    return new FlagsmithAdminClient({
      baseUrl: ctx.flagsmithApiUrl,
      token: ctx.flagsmithToken,
    });
  }

  private versionIds(ctx: DrillContext): { environmentId?: number; featureId?: number } {
    return {
      ...(ctx.environmentId !== undefined ? { environmentId: ctx.environmentId } : {}),
      ...(ctx.featureId !== undefined ? { featureId: ctx.featureId } : {}),
    };
  }

  async setup(ctx: DrillContext): Promise<void> {
    const admin = this.admin(ctx);
    // Ensure feature is ON before testing the kill switch
    await admin.updateFeatureStateSafe(
      ctx.envApiKey,
      ctx.featureStateId,
      { enabled: true },
      this.versionIds(ctx),
    );
  }

  async inject(ctx: DrillContext): Promise<void> {
    const admin = this.admin(ctx);
    // Trigger kill switch: disable flag via Admin API (bypasses Toxiproxy)
    await admin.updateFeatureStateSafe(
      ctx.envApiKey,
      ctx.featureStateId,
      { enabled: false },
      this.versionIds(ctx),
    );
  }

  async verifyFault(ctx: DrillContext): Promise<FaultVerification> {
    const admin = this.admin(ctx);
    const state = await admin.getFeatureState(ctx.envApiKey, ctx.featureStateId);
    const verified = !state.enabled;
    return {
      verified,
      checkedAt: new Date().toISOString(),
      evidence: verified
        ? `Flagsmith Admin API confirmed feature state '${ctx.featureKey}' is disabled (enabled: false)`
        : `Flagsmith Admin API reports feature state '${ctx.featureKey}' is still enabled`,
    };
  }

  async observe(ctx: DrillContext): Promise<DrillResult> {
    const evidence: DrillEvidence[] = [];
    if (ctx.probes.length === 0) {
      throw new Error('No probe configured for kill-switch drill');
    }

    const maxWaitSeconds = ctx.thresholds.maxTimeToKillSeconds;
    const pollIntervalMs = 500;
    const maxPolls = Math.ceil((maxWaitSeconds * 1000) / pollIntervalMs) + 4;
    const start = performance.now();

    let featureToggled = false;
    let pollCount = 0;
    let timeToKillSeconds = 0;

    for (let i = 0; i < maxPolls; i++) {
      pollCount++;
      const multi = await executeAllProbes(ctx.targetBaseUrl, ctx.probes, 2000);
      const elapsedSec = Math.round(((performance.now() - start) / 1000) * 10) / 10;
      const allOff = multi.results.every(
        ({ probe, result }) => result.matches.featureOff || (!probe.featureOff && result.ok),
      );
      const first = multi.results[0];

      evidence.push({
        timestamp: new Date().toISOString(),
        event: `poll_${i + 1}`,
        data: {
          pollIndex: i + 1,
          elapsedSec,
          probesChecked: multi.results.length,
          status: first?.result.status,
          matched: first?.result.matchedExpectation,
          allFeatureOff: allOff,
        },
      });

      if (allOff) {
        featureToggled = true;
        timeToKillSeconds = elapsedSec;
        break;
      }

      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }

    const durationMs = Math.round(performance.now() - start);
    const passed = featureToggled && timeToKillSeconds <= maxWaitSeconds;

    return {
      id: this.id,
      status: passed ? 'PASS' : 'FAIL',
      measurements: {
        durationMs,
        probeCount: pollCount,
        errorCount: passed ? 0 : 1,
        timeToKillSeconds: featureToggled ? timeToKillSeconds : maxWaitSeconds,
      },
      evidence,
      remediationHint: passed
        ? `Kill-switch verified: app transitioned to disabled state in ${timeToKillSeconds}s (threshold: ${maxWaitSeconds}s).`
        : `Kill-switch failed: app did not reflect disabled flag within ${maxWaitSeconds}s threshold. Tune SDK polling interval (environmentRefreshIntervalSeconds) or use webhooks.`,
    };
  }

  async restore(ctx: DrillContext): Promise<void> {
    const admin = this.admin(ctx);
    // Restore feature to enabled state
    await admin.updateFeatureStateSafe(
      ctx.envApiKey,
      ctx.featureStateId,
      { enabled: true },
      this.versionIds(ctx),
    );
  }
}
