import type { Drill, DrillContext, DrillResult, DrillEvidence, FaultVerification } from '@flagdrill/core';
import { FlagsmithAdminClient, type Feature } from '@flagdrill/flagsmith-admin';
import { observeFallbackWindow, waitForRecovery } from './helpers.js';

interface EnvStateBackup {
  envApiKey: string;
  enabled: boolean;
  value: string | number | boolean | null;
}

interface FeatureSnapshot {
  feature: Feature;
  envStates: EnvStateBackup[];
}

export class FlagMissingDrill implements Drill {
  readonly id = 'flag-missing';
  readonly description =
    'Deletes the feature flag from Flagsmith (destructive) and verifies the app falls back safely, then recreates the flag and all environment states.';

  private snapshot: FeatureSnapshot | null = null;

  private admin(ctx: DrillContext): FlagsmithAdminClient {
    return new FlagsmithAdminClient({
      baseUrl: ctx.flagsmithApiUrl,
      token: ctx.flagsmithToken,
    });
  }

  async shouldSkip(ctx: DrillContext): Promise<string | null> {
    if (!ctx.allowDestructive) {
      return 'allowDestructive is false; skipping flag-missing drill (deleting a feature affects all environments in a project).';
    }

    const admin = this.admin(ctx);
    const projects = await admin.getProjects();
    const project = projects.find((p) => p.id === ctx.projectId);
    if (!project || !project.name.toLowerCase().includes('drill')) {
      return `Refusing destructive flag-missing drill: project "${project?.name ?? ctx.projectId}" does not appear to be a dedicated drill project (project name must contain "drill").`;
    }

    return null;
  }

  async setup(ctx: DrillContext): Promise<void> {
    const admin = this.admin(ctx);
    const features = await admin.getFeatures(ctx.projectId);
    const feature = features.find((f) => f.name === ctx.featureKey);
    if (!feature) {
      throw new Error(`Feature "${ctx.featureKey}" not found in project ${ctx.projectId}`);
    }

    const envs = await admin.getEnvironments(ctx.projectId);
    const envStates: EnvStateBackup[] = [];

    for (const env of envs) {
      const states = await admin.getFeatureStates(env.api_key);
      const state = states.find((s) =>
        typeof s.feature === 'number' ? s.feature === feature.id : s.feature.id === feature.id,
      );
      if (state) {
        envStates.push({
          envApiKey: env.api_key,
          enabled: state.enabled,
          value: state.feature_state_value,
        });
      }
    }

    this.snapshot = { feature, envStates };
  }

  async inject(ctx: DrillContext): Promise<void> {
    if (!this.snapshot) {
      throw new Error('Missing feature snapshot before delete');
    }
    await this.admin(ctx).deleteFeature(ctx.projectId, this.snapshot.feature.id);
  }

  async verifyFault(ctx: DrillContext): Promise<FaultVerification> {
    const admin = this.admin(ctx);
    const features = await admin.getFeatures(ctx.projectId);
    const exists = features.some((f) => f.name === ctx.featureKey);
    const verified = !exists;
    return {
      verified,
      checkedAt: new Date().toISOString(),
      evidence: verified
        ? `Flagsmith Admin API confirmed feature '${ctx.featureKey}' is deleted from project ${ctx.projectId}`
        : `Flagsmith Admin API reports feature '${ctx.featureKey}' still exists`,
    };
  }

  async observe(ctx: DrillContext): Promise<DrillResult> {
    const evidence: DrillEvidence[] = [];
    const start = performance.now();
    const res = await observeFallbackWindow(ctx, 'flag_missing', evidence);
    const durationMs = Math.round(performance.now() - start);
    const passed = res.passedVariant;

    return {
      id: this.id,
      status: passed ? 'PASS' : 'FAIL',
      measurements: {
        durationMs,
        probeCount: res.probeCount,
        errorCount: passed ? 0 : Math.max(1, res.errorCount),
      },
      evidence,
      remediationHint: passed
        ? 'App safely fell back to declared default behaviour when the flag was missing from Flagsmith.'
        : 'App returned errors or lacked declared safeFallback values when the flag was removed. Configure defaultFlagHandler in @flagsmith/nodejs with a safe DefaultFlag(defaultValue, false).',
    };
  }

  async restore(ctx: DrillContext): Promise<void> {
    if (!this.snapshot) return;
    const admin = this.admin(ctx);
    const { feature, envStates } = this.snapshot;

    const recreated = await admin.createFeature(
      ctx.projectId,
      feature.name,
      feature.initial_value ?? '',
      feature.default_enabled,
    );

    // Restore feature state across all environments
    for (const backup of envStates) {
      const states = await admin.getFeatureStates(backup.envApiKey);
      const fs = states.find((s) =>
        typeof s.feature === 'number' ? s.feature === recreated.id : s.feature.id === recreated.id,
      );
      if (fs) {
        await admin.updateFeatureStateSafe(
          backup.envApiKey,
          fs.id,
          {
            enabled: backup.enabled,
            feature_state_value: backup.value,
          },
          { environmentId: fs.environment, featureId: recreated.id },
        );
        if (backup.envApiKey === ctx.envApiKey) {
          ctx.featureStateId = fs.id;
          ctx.featureId = recreated.id;
        }
      }
    }

    await waitForRecovery(ctx, 8000);
  }
}
