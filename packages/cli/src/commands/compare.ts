import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderComparisonMarkdown, type FlagdrillRunReport } from '@flagdrill/report';

function readReportFile(filePath: string): FlagdrillRunReport {
  const abs = resolve(filePath);
  if (!existsSync(abs)) {
    throw new Error(`Report file not found: ${abs}`);
  }
  return JSON.parse(readFileSync(abs, 'utf8')) as FlagdrillRunReport;
}

export function detectRegression(
  baseline: FlagdrillRunReport,
  candidate: FlagdrillRunReport,
): string[] {
  const regressions: string[] = [];
  if (candidate.scorecard.scorePercent < baseline.scorecard.scorePercent) {
    regressions.push(
      `Score dropped from ${baseline.scorecard.scorePercent}% to ${candidate.scorecard.scorePercent}%`,
    );
  }
  const candById = new Map(candidate.results.map((r) => [r.id, r]));
  for (const b of baseline.results) {
    const c = candById.get(b.id);
    if (b.status === 'PASS' && c && (c.status === 'FAIL' || c.status === 'ERROR')) {
      regressions.push(`${b.id} regressed (${b.status} -> ${c.status})`);
    }
  }
  return regressions;
}

export async function compareCommand(
  baselinePath: string,
  candidatePath: string,
  options: {
    markdown: boolean;
    failOnRegression?: boolean;
    baseLabel?: string;
    candidateLabel?: string;
  },
): Promise<void> {
  const baseline = readReportFile(baselinePath);
  const candidate = readReportFile(candidatePath);

  const labels = {
    ...(options.baseLabel ? { baseline: options.baseLabel } : {}),
    ...(options.candidateLabel ? { candidate: options.candidateLabel } : {}),
  };

  if (options.markdown) {
    console.log(renderComparisonMarkdown(baseline, candidate, labels));
  } else {
    const delta = candidate.scorecard.scorePercent - baseline.scorecard.scorePercent;
    const deltaStr = delta >= 0 ? `+${delta}%` : `${delta}%`;
    const candById = new Map(candidate.results.map((r) => [r.id, r]));

    console.log('\n━━━ FlagDrill Comparison ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');
    console.log(`Baseline:  ${labels.baseline ?? baseline.targetBaseUrl} (${baseline.scorecard.scorePercent}%)`);
    console.log(`Candidate: ${labels.candidate ?? candidate.targetBaseUrl} (${candidate.scorecard.scorePercent}%, ${deltaStr})\n`);
    console.log('ID                 BASELINE   CANDIDATE  CHANGE');
    console.log('────────────────────────────────────────────────────────');

    for (const b of baseline.results) {
      const c = candById.get(b.id);
      const change = !c ? 'removed' : b.status === c.status ? 'same' : `${b.status} -> ${c.status}`;
      console.log(`${b.id.padEnd(18)} ${b.status.padEnd(10)} ${(c?.status ?? '—').padEnd(10)} ${change}`);
    }
    console.log('');
  }

  if (options.failOnRegression) {
    const regressions = detectRegression(baseline, candidate);
    if (regressions.length > 0) {
      console.error(`Regression gate failed: ${regressions.join('; ')}`);
      process.exit(1);
    }
  }
}
