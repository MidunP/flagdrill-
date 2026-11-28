import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import yaml from 'js-yaml';
import {
  getConfiguredFeatureKeys,
  parseFlagdrillConfig,
  type FlagdrillConfig,
} from '@flagdrill/core';
import { FlagsmithAdminClient, loginToFlagsmith } from '@flagdrill/flagsmith-admin';

export interface ResolvedFeatureTarget {
  featureKey: string;
  featureId: number;
  featureStateId: number;
  environmentId: number;
}

export function loadValidatedConfig(configFile: string): FlagdrillConfig {
  const configPath = resolve(configFile);
  if (!existsSync(configPath)) {
    throw new Error(`Config file not found: ${configPath}. Run 'flagdrill init' to create one.`);
  }

  const rawYaml = yaml.load(readFileSync(configPath, 'utf8'));
  return parseFlagdrillConfig(rawYaml);
}

export async function connectFlagsmithTarget(config: FlagdrillConfig): Promise<{
  adminToken: string;
  adminClient: FlagsmithAdminClient;
  targets: ResolvedFeatureTarget[];
}> {
  const adminEmail = process.env.FLAGSMITH_ADMIN_EMAIL || 'admin@flagdrill.local';
  const adminPassword = process.env.FLAGSMITH_ADMIN_PASSWORD || 'flagdrill-dev';

  const adminToken = await loginToFlagsmith(config.flagsmith.apiUrl, adminEmail, adminPassword);
  const adminClient = new FlagsmithAdminClient({
    baseUrl: config.flagsmith.apiUrl,
    token: adminToken,
  });

  const states = await adminClient.getFeatureStates(config.flagsmith.environmentKey);
  const features = await adminClient.getFeatures(config.flagsmith.projectId);
  const featureKeys = getConfiguredFeatureKeys(config.flagsmith);

  const targets: ResolvedFeatureTarget[] = featureKeys.map((featureKey) => {
    const feat = features.find((f) => f.name === featureKey);
    if (!feat) {
      throw new Error(
        `Feature '${featureKey}' not found in project ${config.flagsmith.projectId}`,
      );
    }
    const state = states.find((s) =>
      typeof s.feature === 'number' ? s.feature === feat.id : s.feature.id === feat.id,
    );
    if (!state) {
      throw new Error(`Feature state for '${featureKey}' not found in environment`);
    }

    return {
      featureKey,
      featureId: feat.id,
      featureStateId: state.id,
      environmentId: state.environment,
    };
  });

  return { adminToken, adminClient, targets };
}
