import type { Drill, DrillContext, DrillResult, DrillEvidence } from '@flagdrill/core';
import { executeProbe } from '@flagdrill/core';
import { FlagsmithAdminClient } from '@flagdrill/flagsmith-admin';

interface FeatureStateSnapshot {
  enabled: boolean;
  value: string | number | boolean | null;
}

export class BadConfigDrill implements Drill {
  readonly id = 'bad-config';
  readonly description =
    'Injects malformed JSON and a wrong-type remote config value via Flagsmith Admin API. PASS if app returns no 5xx and uses safe fallback.';

  private snapshot: FeatureStateSnapshot | null = null;

  private admin(ctx: DrillContext): FlagsmithAdminClient {
    return new FlagsmithAdminClient({
      baseUrl: ctx.flagsmithApiUrl,
      token: ctx.flagsmithToken,
    });
  }

  async setup(ctx: DrillContext): Promise<void> {
    const admin = this.admin(ctx);
    const states = await admin.getFeatureStates(ctx.envApiKey);
    const state = states.find((s) => s.id === ctx.featureStateId);
    if (!state) {
      throw new Error(`Feature state ${ctx.featureStateId} not found in environment ${ctx.envApiKey}`);
    }
    this.snapshot = {
      enabled: state.enabled,
      value: state.feature_state_value,
    };

    // Ensure flag is enabled so app actually parses the remote config
    if (!state.enabled) {
      await admin.updateFeatureState(ctx.envApiKey, ctx.featureStateId, { enabled: true });
    }
  }

  async inject(ctx: DrillContext): Promise<void> {
    // Sub-phase 1: malformed JSON string
    await this.admin(ctx).updateFeatureState(ctx.envApiKey, ctx.featureStateId, {
      enabled: true,
      feature_state_value: '{malformed-json-from-flagdrill',
    });
  }

  private async observeVariant(
    ctx: DrillContext,
    label: string,
    evidence: DrillEvidence[],
  ): Promise<{ probeCount: number; errorCount: number; passedVariant: boolean }> {
    const probe = ctx.probes[0];
    if (!probe) {
      throw new Error('No probe configured for bad-config drill');
    }

    // Poll long enough (7s) for local-evaluation apps (5s default demo refresh)
    // to fetch the corrupted config and actually execute their parser against it.
    const windowMs = 7000;
    const intervalMs = 500;
    const start = performance.now();
    let probeCount = 0;
    let errorCount = 0;
    let lastMatchesFallback = false;

    while (performance.now() - start < windowMs) {
      probeCount++;
      const res = await executeProbe(ctx.targetBaseUrl, probe, 4000);
      const isServerErr = res.status === 0 || res.status >= 500 || res.status !== probe.expectedStatus;
      if (isServerErr) {
        errorCount++;
      }

      lastMatchesFallback = probe.safeFallback ? res.matches.safeFallback : !isServerErr;

      evidence.push({
        timestamp: new Date().toISOString(),
        event: isServerErr ? `${label}_probe_${probeCount}_error` : `${label}_probe_${probeCount}`,
        data: {
          phase: label,
          status: res.status,
          latencyMs: res.latencyMs,
          matched: res.matchedExpectation,
          matchesSafeFallback: res.matches.safeFallback,
          body: res.body,
          error: res.error,
        },
      });

      await new Promise((r) => setTimeout(r, intervalMs));
    }

    const passedVariant = errorCount === 0 && lastMatchesFallback;
    return { probeCount, errorCount, passedVariant };
  }

  async observe(ctx: DrillContext): Promise<DrillResult> {
    const evidence: DrillEvidence[] = [];
    const start = performance.now();

    // Observe sub-phase 1: malformed JSON
    const phase1 = await this.observeVariant(ctx, 'malformed_json', evidence);

    // Sub-phase 2: valid JSON, wrong type (string instead of config object)
    evidence.push({
      timestamp: new Date().toISOString(),
      event: 'inject_wrong_type_config',
      data: { feature_state_value: '"wrong-type-not-an-object"' },
    });
    await this.admin(ctx).updateFeatureState(ctx.envApiKey, ctx.featureStateId, {
      enabled: true,
      feature_state_value: '"wrong-type-not-an-object"',
    });

    const phase2 = await this.observeVariant(ctx, 'wrong_type', evidence);

    const durationMs = Math.round(performance.now() - start);
    const totalProbes = phase1.probeCount + phase2.probeCount;
    const totalErrors = phase1.errorCount + phase2.errorCount;
    const passed = phase1.passedVariant && phase2.passedVariant;

    return {
      id: this.id,
      status: passed ? 'PASS' : 'FAIL',
      measurements: {
        durationMs,
        probeCount: totalProbes,
        errorCount: passed ? 0 : Math.max(1, totalErrors),
      },
      evidence,
      remediationHint: passed
        ? 'App safely handled malformed JSON and wrong-type remote config using validated schema fallback.'
        : 'App crashed (5xx) or leaked invalid remote config without falling back. Wrap JSON.parse in try/catch, validate the parsed payload with Zod, and return safe fallback defaults on validation failure.',
    };
  }

  async restore(ctx: DrillContext): Promise<void> {
    if (!this.snapshot) return;
    await this.admin(ctx).updateFeatureState(ctx.envApiKey, ctx.featureStateId, {
      enabled: this.snapshot.enabled,
      feature_state_value: this.snapshot.value,
    });

    // Wait briefly for local evaluation caches to refresh back to original valid config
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
