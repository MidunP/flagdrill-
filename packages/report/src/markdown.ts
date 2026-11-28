import { redactSecrets, type DrillResult, type DrillStatus } from '@flagdrill/core';
import type { FlagdrillRunReport } from './types.js';

function statusBadge(status: DrillStatus): string {
  switch (status) {
    case 'PASS':
      return 'PASS';
    case 'FAIL':
      return 'FAIL';
    case 'ERROR':
      return 'ERROR';
    case 'SKIPPED':
      return 'SKIPPED';
  }
}

function formatMetrics(r: DrillResult): string {
  const parts = [`${r.measurements.durationMs}ms`, `${r.measurements.errorCount}/${r.measurements.probeCount} err`];
  if (r.measurements.p95LatencyMs !== undefined) {
    parts.push(`p95=${r.measurements.p95LatencyMs}ms`);
  }
  if (r.measurements.timeToKillSeconds !== undefined) {
    parts.push(`ttk=${r.measurements.timeToKillSeconds}s`);
  }
  return parts.join(', ');
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/**
 * Renders a concise GitHub-flavored Markdown summary suitable for
 * PR comments, terminal logs, or `$GITHUB_STEP_SUMMARY`.
 */
export function renderMarkdownSummary(
  report: FlagdrillRunReport,
  heading = 'FlagDrill Resilience Scorecard',
): string {
  const safeReport = redactSecrets(report);
  const { scorecard, results } = safeReport;
  const executed = scorecard.passed + scorecard.failed + scorecard.errored;

  const lines: string[] = [
    `## ${heading}`,
    '',
    `- **Target:** \`${safeReport.targetBaseUrl}\``,
    `- **Flag:** \`${safeReport.featureKey}\``,
    `- **Score:** **${scorecard.scorePercent}%** (${scorecard.passed}/${executed} executed passed, ${scorecard.skipped} skipped)`,
    `- **Generated:** ${safeReport.generatedAt}`,
    '',
    '| Drill | Status | Metrics | Details |',
    '|---|---|---|---|',
  ];

  for (const r of results) {
    lines.push(
      `| \`${r.id}\` | **${statusBadge(r.status)}** | ${formatMetrics(r)} | ${escapeCell(r.remediationHint)} |`,
    );
  }

  return `${lines.join('\n')}\n`;
}

/**
 * Renders a side-by-side comparison Markdown table between two FlagDrill runs
 * (e.g. naive vs hardened, or main vs candidate PR).
 */
export function renderComparisonMarkdown(
  baseline: FlagdrillRunReport,
  candidate: FlagdrillRunReport,
  labels: { baseline?: string; candidate?: string } = {},
): string {
  const baseLabel = labels.baseline ?? baseline.targetBaseUrl;
  const candLabel = labels.candidate ?? candidate.targetBaseUrl;
  const scoreDelta = candidate.scorecard.scorePercent - baseline.scorecard.scorePercent;
  const deltaStr = scoreDelta >= 0 ? `+${scoreDelta}%` : `${scoreDelta}%`;

  const candById = new Map(candidate.results.map((r) => [r.id, r]));
  const baseById = new Map(baseline.results.map((r) => [r.id, r]));
  const allIds = [...new Set([...baseline.results.map((r) => r.id), ...candidate.results.map((r) => r.id)])];

  const lines: string[] = [
    `## FlagDrill Comparison: ${baseLabel} vs ${candLabel}`,
    '',
    `- **Baseline (${baseLabel}):** ${baseline.scorecard.scorePercent}% (${baseline.scorecard.passed} PASS, ${baseline.scorecard.failed} FAIL)`,
    `- **Candidate (${candLabel}):** ${candidate.scorecard.scorePercent}% (${candidate.scorecard.passed} PASS, ${candidate.scorecard.failed} FAIL) (**${deltaStr}**)`,
    '',
    `| Drill | ${escapeCell(baseLabel)} | ${escapeCell(candLabel)} | Change |`,
    '|---|---|---|---|',
  ];

  for (const id of allIds) {
    const b = baseById.get(id);
    const c = candById.get(id);
    const bStr = b ? `${b.status} (${formatMetrics(b)})` : '—';
    const cStr = c ? `${c.status} (${formatMetrics(c)})` : '—';
    let change = 'unchanged';
    if (b && c && b.status !== c.status) {
      change = `${b.status} -> ${c.status}`;
    } else if (!b && c) {
      change = `added (${c.status})`;
    } else if (b && !c) {
      change = 'removed';
    }
    lines.push(`| \`${id}\` | ${escapeCell(bStr)} | ${escapeCell(cStr)} | **${change}** |`);
  }

  return `${lines.join('\n')}\n`;
}
