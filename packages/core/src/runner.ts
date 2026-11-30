import type { Drill, DrillContext, DrillResult, DrillEvidence } from './types.js';
import { executeAllProbes } from './probe.js';
import { redactSecrets } from './redact.js';

export interface RunDrillOptions {
  onProgress?: (event: { drillId: string; phase: 'setup' | 'inject' | 'observe' | 'restore'; message: string }) => void;
}

/**
 * Verifies that the app is currently healthy across all configured probes before/after a drill.
 * Returns null if healthy, or an error string if baseline fails.
 */
async function checkBaseline(ctx: DrillContext): Promise<string | null> {
  if (ctx.probes.length === 0) return 'No probe defined in configuration';

  const multi = await executeAllProbes(ctx.targetBaseUrl, ctx.probes, 5000);
  const failed = multi.results.find((entry) => !entry.result.ok);
  if (failed) {
    return `Baseline probe ${failed.probe.method} ${failed.probe.path} failed: status ${failed.result.status}, error: ${failed.result.error ?? 'mismatched response'}`;
  }
  return null;
}

/**
 * Executes a single drill adhering strictly to the Drill contract:
 * 1. setup()
 * 2. Baseline healthcheck -> if fails, return ERROR
 * 3. inject()
 * 4. observe()
 * 5. restore() -> always runs in finally
 * 6. Post-restore baseline healthcheck -> if fails, mark ERROR
 */
export async function runDrill(
  drill: Drill,
  ctx: DrillContext,
  opts?: RunDrillOptions,
): Promise<DrillResult> {
  const evidence: DrillEvidence[] = [];
  const logEvidence = (event: string, data?: unknown) => {
    evidence.push({
      timestamp: new Date().toISOString(),
      event,
      ...(data !== undefined ? { data } : {}),
    });
  };

  const startMs = performance.now();
  let result: DrillResult;

  // ── 0. Optional Skip Check ─────────────────────────────────────────────────
  const skipReason = await drill.shouldSkip?.(ctx);
  if (skipReason) {
    logEvidence('drill_skipped', { reason: skipReason });
    return {
      id: drill.id,
      status: 'SKIPPED',
      measurements: {
        durationMs: 0,
        probeCount: 0,
        errorCount: 0,
      },
      evidence,
      remediationHint: skipReason,
    };
  }

  try {
    // ── 1. Setup ───────────────────────────────────────────────────────────
    opts?.onProgress?.({ drillId: drill.id, phase: 'setup', message: 'Running setup' });
    logEvidence('drill_setup_start');
    await drill.setup(ctx);
    logEvidence('drill_setup_complete');

    // ── 2. Pre-drill Baseline ──────────────────────────────────────────────
    const baselineErr = await checkBaseline(ctx);
    if (baselineErr) {
      logEvidence('pre_drill_baseline_failed', { error: baselineErr });
      return {
        id: drill.id,
        status: 'ERROR',
        measurements: {
          durationMs: Math.round(performance.now() - startMs),
          probeCount: 1,
          errorCount: 1,
        },
        evidence,
        remediationHint: `App or infrastructure was not healthy before the drill started: ${baselineErr}`,
      };
    }
    logEvidence('pre_drill_baseline_ok');

    // ── 3. Inject ──────────────────────────────────────────────────────────
    opts?.onProgress?.({ drillId: drill.id, phase: 'inject', message: 'Injecting fault' });
    logEvidence('fault_inject_start');
    await drill.inject(ctx);
    logEvidence('fault_inject_complete');

    // ── 3b. Fault Verification Canary (BUG-04) ─────────────────────────────
    if (drill.verifyFault) {
      opts?.onProgress?.({ drillId: drill.id, phase: 'inject', message: 'Verifying fault injection' });
      const faultCheck = await drill.verifyFault(ctx);
      logEvidence('fault_verified', faultCheck);
      if (!faultCheck.verified) {
        return {
          id: drill.id,
          status: 'ERROR',
          measurements: {
            durationMs: Math.round(performance.now() - startMs),
            probeCount: 0,
            errorCount: 1,
          },
          evidence,
          remediationHint: `Fault injection could not be verified: ${faultCheck.evidence}`,
        };
      }
    }

    // ── 4. Observe ─────────────────────────────────────────────────────────
    opts?.onProgress?.({ drillId: drill.id, phase: 'observe', message: 'Observing behavior' });
    logEvidence('observe_start');
    result = await drill.observe(ctx);
    logEvidence('observe_complete', { status: result.status, measurements: result.measurements });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    logEvidence('drill_exception', { error: msg });
    result = {
      id: drill.id,
      status: 'ERROR',
      measurements: {
        durationMs: Math.round(performance.now() - startMs),
        probeCount: 0,
        errorCount: 1,
      },
      evidence,
      remediationHint: `Drill threw unexpected exception: ${msg}`,
    };
  } finally {
    // ── 5. Restore (Guaranteed) ─────────────────────────────────────────────
    opts?.onProgress?.({ drillId: drill.id, phase: 'restore', message: 'Restoring environment' });
    logEvidence('restore_start');
    try {
      await drill.restore(ctx);
      logEvidence('restore_complete');
    } catch (restoreErr: unknown) {
      const msg = restoreErr instanceof Error ? restoreErr.message : String(restoreErr);
      logEvidence('restore_failed', { error: msg });
      result = {
        id: drill.id,
        status: 'ERROR',
        measurements: result!.measurements,
        evidence: [...evidence, ...(result!.evidence || [])],
        remediationHint: `Failed to restore environment: ${msg}`,
      };
    }
  }

  // Combine timeline evidence
  result.evidence = [...evidence, ...(result.evidence || [])];

  // ── 6. Post-restore Baseline Verification ────────────────────────────────
  const postErr = await checkBaseline(ctx);
  if (postErr) {
    result.evidence.push({
      timestamp: new Date().toISOString(),
      event: 'post_restore_baseline_failed',
      data: { error: postErr },
    });
    result.status = 'ERROR';
    result.remediationHint = `Environment was restored but app baseline did not recover: ${postErr}`;
  } else {
    result.evidence.push({
      timestamp: new Date().toISOString(),
      event: 'post_restore_baseline_ok',
    });
  }

  result.evidence = redactSecrets(result.evidence);
  result.remediationHint = redactSecrets(result.remediationHint);

  return result;
}
