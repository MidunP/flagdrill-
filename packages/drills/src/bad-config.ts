import type { Drill, DrillContext, DrillResult, DrillEvidence } from '@flagdrill/core';
import { FlagsmithAdminClient } from '@flagdrill/flagsmith-admin';
import { observeFallbackWindow, waitForRecovery } from './helpers.js';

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

  async observe(ctx: DrillContext): Promise<DrillResult> {
    const evidence: DrillEvidence[] = [];
    const start = performance.now();

    // Observe sub-phase 1: malformed JSON
    const phase1 = await observeFallbackWindow(ctx, 'malformed_json', evidence);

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

    const phase2 = await observeFallbackWindow(ctx, 'wrong_type', evidence);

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

    await waitForRecovery(ctx, 8000);
  }
}
