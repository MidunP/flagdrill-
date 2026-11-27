import type { Drill, DrillContext, DrillResult, DrillEvidence } from '@flagdrill/core';
import { executeProbe } from '@flagdrill/core';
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

  async setup(ctx: DrillContext): Promise<void> {
    const admin = this.admin(ctx);
    // Ensure feature is ON before testing the kill switch
    await admin.updateFeatureState(ctx.envApiKey, ctx.featureStateId, {
      enabled: true,
    });
  }

  async inject(ctx: DrillContext): Promise<void> {
    const admin = this.admin(ctx);
    // Trigger kill switch: disable flag via Admin API (bypasses Toxiproxy)
    await admin.updateFeatureState(ctx.envApiKey, ctx.featureStateId, {
      enabled: false,
    });
  }

  async observe(ctx: DrillContext): Promise<DrillResult> {
    const evidence: DrillEvidence[] = [];
    const probe = ctx.probes[0];
    if (!probe) {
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
      const res = await executeProbe(ctx.targetBaseUrl, probe, 2000);
      const elapsedSec = Math.round(((performance.now() - start) / 1000) * 10) / 10;

      const record = {
        pollIndex: i + 1,
        elapsedSec,
        status: res.status,
        matched: res.matchedExpectation,
      };

      evidence.push({
        timestamp: new Date().toISOString(),
        event: `poll_${i + 1}`,
        data: record,
      });

      // Target app switched to featureOff!
      if (res.matchedExpectation === 'featureOff') {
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
    await admin.updateFeatureState(ctx.envApiKey, ctx.featureStateId, {
      enabled: true,
    });
  }
}
