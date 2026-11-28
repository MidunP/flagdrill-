import { writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import {
  runDrill,
  computeScorecard,
  determineExitCode,
  redactSecrets,
  type DrillContext,
  type DrillResult,
  type FlagdrillConfig,
} from '@flagdrill/core';
import { allDrills, getDrillById } from '@flagdrill/drills';
import { ToxiproxyClient } from '@flagdrill/toxiproxy';
import type { FlagdrillRunReport } from '@flagdrill/report';
import { connectFlagsmithTarget, loadValidatedConfig } from '../utils/config-loader.js';

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 3)}...`;
}

export async function runCommand(options: {
  drill?: string;
  json: boolean;
  config: string;
  output?: string;
}): Promise<void> {
  let config: FlagdrillConfig;
  try {
    config = loadValidatedConfig(options.config);
  } catch (err: unknown) {
    console.error(`Configuration error:`, err instanceof Error ? err.message : err);
    process.exit(2);
  }

  let adminToken: string;
  let featureStateId: number;
  try {
    const conn = await connectFlagsmithTarget(config);
    adminToken = conn.adminToken;
    featureStateId = conn.featureStateId;
  } catch (err: unknown) {
    console.error('Failed to connect or resolve Flagsmith target:', err instanceof Error ? err.message : err);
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
  let activeDrillId: string | null = null;
  const emergencyCleanup = async (signal: string) => {
    console.error(`\nReceived ${signal}! Resetting Toxiproxy...`);
    if (activeDrillId && ['kill-switch', 'bad-config', 'flag-missing'].includes(activeDrillId)) {
      console.error(
        `Warning: '${activeDrillId}' was interrupted before restore() could finish; verify Flagsmith state for '${config.flagsmith.featureKey}'.`,
      );
    }
    try {
      const toxi = new ToxiproxyClient({ baseUrl: config.toxiproxy.url });
      await toxi.reset();
    } catch {
      // Best-effort
    }
    process.exit(2);
  };
  process.on('SIGINT', () => {
    void emergencyCleanup('SIGINT');
  });
  process.on('SIGTERM', () => {
    void emergencyCleanup('SIGTERM');
  });

  // ── 6. Select Drills ───────────────────────────────────────────────────────
  let drillsToRun = allDrills;
  if (options.drill) {
    const requestedIds = options.drill
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    drillsToRun = requestedIds.map((id) => {
      const single = getDrillById(id);
      if (!single) {
        console.error(`Unknown drill: ${id}`);
        console.error(`Available drills: ${allDrills.map((d) => d.id).join(', ')}`);
        process.exit(2);
      }
      return single;
    });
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
    activeDrillId = drill.id;
    if (!options.json) {
      process.stdout.write(`→ [${drill.id}] ${drill.description.slice(0, 50)}... `);
    }

    const res = await runDrill(drill, ctx);
    activeDrillId = null;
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

  // ── 8. Persist Run Artifact (Secrets Redacted) ─────────────────────────────
  const scorecard = computeScorecard(results);
  const runReport: FlagdrillRunReport = redactSecrets({
    generatedAt: new Date().toISOString(),
    targetBaseUrl: config.target.baseUrl,
    featureKey: config.flagsmith.featureKey,
    scorecard,
    results,
  });

  const lastRunPath = resolve(options.output ?? '.flagdrill/last-run.json');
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
    console.log('────────────────────────────────────────────────────────────────────────────────────────');
    for (const r of results) {
      const id = r.id.padEnd(18);
      const status = r.status.padEnd(10);
      const duration = `${r.measurements.durationMs}ms`.padEnd(10);
      const errors = `${r.measurements.errorCount}/${r.measurements.probeCount}`.padEnd(8);
      const hint = truncateText(r.remediationHint, 48);
      console.log(`${id} ${status} ${duration} ${errors} ${hint}`);
    }
    console.log('────────────────────────────────────────────────────────────────────────────────────────');
    console.log(`Saved last run to ${options.output ?? '.flagdrill/last-run.json'}. Run \`flagdrill report\` for HTML/JSON.\n`);
  }

  process.exit(determineExitCode(scorecard));
}
