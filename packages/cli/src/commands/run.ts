import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import yaml from 'js-yaml';
import {
  parseFlagdrillConfig,
  runDrill,
  computeScorecard,
  determineExitCode,
  type DrillContext,
  type DrillResult,
} from '@flagdrill/core';
import { allDrills, getDrillById } from '@flagdrill/drills';
import { FlagsmithAdminClient, loginToFlagsmith } from '@flagdrill/flagsmith-admin';
import { ToxiproxyClient } from '@flagdrill/toxiproxy';
import type { FlagdrillRunReport } from '@flagdrill/report';

export async function runCommand(options: {
  drill?: string;
  json: boolean;
  config: string;
}): Promise<void> {
  const configPath = resolve(options.config);
  if (!existsSync(configPath)) {
    console.error(`Config file not found: ${configPath}`);
    console.error(`Run 'flagdrill init' to create one.`);
    process.exit(2);
  }

  // ── 1. Load & Validate Config ──────────────────────────────────────────────
  let rawYaml: unknown;
  try {
    const content = readFileSync(configPath, 'utf8');
    rawYaml = yaml.load(content);
  } catch (err: unknown) {
    console.error(`Failed to parse YAML in ${configPath}:`, err);
    process.exit(2);
  }

  let config;
  try {
    config = parseFlagdrillConfig(rawYaml);
  } catch (err: unknown) {
    console.error(`Config validation error in ${configPath}:`, err);
    process.exit(2);
  }

  // ── 2. Authenticate Direct to Flagsmith (Bypasses Toxiproxy) ───────────────
  const adminEmail = process.env.FLAGSMITH_ADMIN_EMAIL || 'admin@flagdrill.local';
  const adminPassword = process.env.FLAGSMITH_ADMIN_PASSWORD || 'flagdrill-dev';
  let adminToken = '';
  try {
    adminToken = await loginToFlagsmith(config.flagsmith.apiUrl, adminEmail, adminPassword);
  } catch (err: unknown) {
    console.error(`Failed to connect to Flagsmith Admin API at ${config.flagsmith.apiUrl}:`, err);
    process.exit(2);
  }

  const adminClient = new FlagsmithAdminClient({
    baseUrl: config.flagsmith.apiUrl,
    token: adminToken,
  });

  // ── 3. Resolve Feature State ID ────────────────────────────────────────────
  let featureStateId = 0;
  try {
    const states = await adminClient.getFeatureStates(config.flagsmith.environmentKey);
    const features = await adminClient.getFeatures(config.flagsmith.projectId);
    const feat = features.find((f) => f.name === config.flagsmith.featureKey);
    if (!feat) {
      console.error(`Feature '${config.flagsmith.featureKey}' not found in project ${config.flagsmith.projectId}`);
      process.exit(2);
    }
    const state = states.find((s) =>
      typeof s.feature === 'number' ? s.feature === feat.id : s.feature.id === feat.id,
    );
    if (!state) {
      console.error(`Feature state for '${config.flagsmith.featureKey}' not found in environment`);
      process.exit(2);
    }
    featureStateId = state.id;
  } catch (err: unknown) {
    console.error('Failed to lookup feature state from Flagsmith:', err);
    process.exit(2);
  }

  // ── 4. Build Context ───────────────────────────────────────────────────────
  const ctx: DrillContext = {
    flagsmithApiUrl: config.flagsmith.apiUrl,
    flagsmithToken: adminToken,
    envApiKey: config.flagsmith.environmentKey,
    projectId: config.flagsmith.projectId,
    featureKey: config.flagsmith.featureKey,
    featureStateId,
    toxiproxyUrl: config.toxiproxy.url,
    proxyName: config.toxiproxy.proxyName,
    targetBaseUrl: config.target.baseUrl,
    probes: config.probes,
    thresholds: config.thresholds,
    ...(config.target.restartCommand ? { restartCommand: config.target.restartCommand } : {}),
    allowDestructive: config.allowDestructive,
  };

  // ── 5. Emergency Cleanup Handler ───────────────────────────────────────────
  const emergencyCleanup = async () => {
    try {
      const toxi = new ToxiproxyClient({ baseUrl: config.toxiproxy.url });
      await toxi.reset();
    } catch {
      // Best-effort
    }
  };
  process.on('SIGINT', async () => {
    console.log('\nInterrupted! Resetting Toxiproxy...');
    await emergencyCleanup();
    process.exit(2);
  });

  // ── 6. Select Drills ───────────────────────────────────────────────────────
  let drillsToRun = allDrills;
  if (options.drill) {
    const single = getDrillById(options.drill);
    if (!single) {
      console.error(`Unknown drill: ${options.drill}`);
      console.error(`Available drills: ${allDrills.map((d) => d.id).join(', ')}`);
      process.exit(2);
    }
    drillsToRun = [single];
  }

  if (!options.json) {
    console.log('\n━━━ FlagDrill Runner ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
    console.log(`Target:      ${config.target.baseUrl}`);
    console.log(`Feature:     ${config.flagsmith.featureKey}`);
    console.log(`Drills:      ${drillsToRun.length} selected\n`);
  }

  // ── 7. Run Drills Sequentially ─────────────────────────────────────────────
  const results: DrillResult[] = [];
  for (const drill of drillsToRun) {
    if (!options.json) {
      process.stdout.write(`→ [${drill.id}] ${drill.description.slice(0, 50)}... `);
    }

    const res = await runDrill(drill, ctx);
    results.push(res);

    if (!options.json) {
      const statusSymbol =
        res.status === 'PASS'
          ? '✓ PASS'
          : res.status === 'FAIL'
          ? '✗ FAIL'
          : res.status === 'SKIPPED'
          ? '⊘ SKIPPED'
          : '⚠ ERROR';
      console.log(statusSymbol);
    }
  }

  // ── 8. Persist Run Artifact (No Secrets) ───────────────────────────────────
  const scorecard = computeScorecard(results);
  const runReport: FlagdrillRunReport = {
    generatedAt: new Date().toISOString(),
    targetBaseUrl: config.target.baseUrl,
    featureKey: config.flagsmith.featureKey,
    scorecard,
    results,
  };

  const lastRunPath = resolve('.flagdrill/last-run.json');
  mkdirSync(dirname(lastRunPath), { recursive: true });
  writeFileSync(lastRunPath, JSON.stringify(runReport, null, 2), 'utf8');

  // ── 9. Output Results ──────────────────────────────────────────────────────
  if (options.json) {
    console.log(JSON.stringify(runReport, null, 2));
  } else {
    console.log('\n━━━ Resilience Scorecard ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
    console.log(
      `Score: ${scorecard.scorePercent}% (${scorecard.passed}/${scorecard.passed + scorecard.failed + scorecard.errored} passed, ${scorecard.skipped} skipped)\n`,
    );

    console.log('ID                 STATUS     DURATION   ERRORS  REMEDIATION');
    console.log('─────────────────────────────────────────────────────────────────────────────');
    for (const r of results) {
      const id = r.id.padEnd(18);
      const status = r.status.padEnd(10);
      const duration = `${r.measurements.durationMs}ms`.padEnd(10);
      const errors = `${r.measurements.errorCount}/${r.measurements.probeCount}`.padEnd(8);
      const hint = r.remediationHint.slice(0, 35);
      console.log(`${id} ${status} ${duration} ${errors} ${hint}`);
    }
    console.log('─────────────────────────────────────────────────────────────────────────────');
    console.log('Saved last run to .flagdrill/last-run.json. Run `flagdrill report` for HTML/JSON.\n');
  }

  process.exit(determineExitCode(scorecard));
}
