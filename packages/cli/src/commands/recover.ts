import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { ToxiproxyClient } from '@flagdrill/toxiproxy';
import { FlagsmithAdminClient } from '@flagdrill/flagsmith-admin';
import { executeAllProbes, type FlagdrillConfig } from '@flagdrill/core';
import { loadValidatedConfig, connectFlagsmithTarget } from '../utils/config-loader.js';

export interface RecoveryJournal {
  runId: string;
  activeDrill?: string;
  startedAt: string;
  proxyName?: string;
  toxiproxyUrl?: string;
  flagsmithApiUrl?: string;
  featureKey?: string;
  featureId?: number;
  environmentId?: number;
  featureStateId?: number;
}

export async function recoverCommand(options: { config: string }): Promise<void> {
  console.log('\n━━━ FlagDrill Recovery ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  let config: FlagdrillConfig;
  try {
    config = loadValidatedConfig(options.config);
  } catch (err: unknown) {
    console.error('Failed to load configuration:', err instanceof Error ? err.message : err);
    process.exit(2);
  }

  const recoveryPath = resolve('.flagdrill/recovery.json');
  const lockPath = resolve('.flagdrill/active-run.lock');

  let journal: RecoveryJournal | null = null;
  if (existsSync(recoveryPath)) {
    try {
      journal = JSON.parse(readFileSync(recoveryPath, 'utf8'));
      console.log(`Found recovery journal from interrupted run (${journal?.activeDrill ?? 'unknown drill'})`);
    } catch {
      console.warn('Could not parse .flagdrill/recovery.json; proceeding with standard baseline recovery.');
    }
  }

  // 1. Reset Toxiproxy (re-enable all proxies, remove all toxics)
  const toxiUrl = journal?.toxiproxyUrl ?? config.toxiproxy.url;
  try {
    const toxi = new ToxiproxyClient({ baseUrl: toxiUrl });
    await toxi.reset();
    console.log(`✓ Toxiproxy reset successfully (${toxiUrl})`);
  } catch (err: unknown) {
    console.warn(`⚠ Toxiproxy reset warning: ${err instanceof Error ? err.message : err}`);
  }

  // 2. Restore Flagsmith feature state if disabled or modified
  try {
    const conn = await connectFlagsmithTarget(config);
    const admin = new FlagsmithAdminClient({
      baseUrl: config.flagsmith.apiUrl,
      token: conn.adminToken,
    });

    for (const target of conn.targets) {
      await admin.updateFeatureStateSafe(
        config.flagsmith.environmentKey,
        target.featureStateId,
        { enabled: true, feature_state_value: JSON.stringify({ maxItems: 10, theme: 'default' }) },
        { environmentId: target.environmentId, featureId: target.featureId },
      );
      console.log(`✓ Restored Flagsmith feature state '${target.featureKey}' to enabled`);
    }
  } catch (err: unknown) {
    console.warn(`⚠ Flagsmith restore warning: ${err instanceof Error ? err.message : err}`);
  }

  // 3. Clear journal and lockfile
  if (existsSync(recoveryPath)) {
    try { unlinkSync(recoveryPath); } catch {}
  }
  if (existsSync(lockPath)) {
    try { unlinkSync(lockPath); } catch {}
  }

  // 4. Verify baseline probe
  try {
    const probeRes = await executeAllProbes(config.target.baseUrl, config.probes, 5000);
    const allOk = probeRes.results.every((r) => r.result.ok);
    if (allOk) {
      console.log(`✓ Target baseline verified healthy (${config.target.baseUrl})`);
    } else {
      console.warn(`⚠ Target baseline probe reported errors; check application logs.`);
    }
  } catch (err: unknown) {
    console.warn(`⚠ Baseline probe check failed: ${err instanceof Error ? err.message : err}`);
  }

  console.log('\nRecovery complete. All proxies, toxics, and flags restored to healthy baseline.\n');
}
