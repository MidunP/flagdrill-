import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import yaml from 'js-yaml';
import { parseFlagdrillConfig, type FlagdrillConfig } from '@flagdrill/core';
import { FlagsmithAdminClient, loginToFlagsmith } from '@flagdrill/flagsmith-admin';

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
  featureStateId: number;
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
  const feat = features.find((f) => f.name === config.flagsmith.featureKey);
  if (!feat) {
    throw new Error(
      `Feature '${config.flagsmith.featureKey}' not found in project ${config.flagsmith.projectId}`,
    );
  }
  const state = states.find((s) =>
    typeof s.feature === 'number' ? s.feature === feat.id : s.feature.id === feat.id,
  );
  if (!state) {
    throw new Error(`Feature state for '${config.flagsmith.featureKey}' not found in environment`);
  }

  return { adminToken, adminClient, featureStateId: state.id };
}
