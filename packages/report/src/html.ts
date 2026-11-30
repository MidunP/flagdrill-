import { redactSecrets, type DrillResult, type DrillStatus } from '@flagdrill/core';
import type { FlagdrillRunReport } from './types.js';

const CODE_SNIPPETS: Record<string, string> = {
  'outage-runtime': `const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_SERVER_KEY!,
  enableLocalEvaluation: true,
  defaultFlagHandler: () => new DefaultFlag(SAFE_DEFAULT_JSON, false),
});`,
  'slow-api': `const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_SERVER_KEY!,
  enableLocalEvaluation: true, // evaluates in-memory in <1ms
  requestTimeoutSeconds: 1,
});`,
  'hung-connection': `const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_SERVER_KEY!,
  enableLocalEvaluation: true,
  requestTimeoutSeconds: 1,
  retries: 1,
  requestRetryDelayMilliseconds: 100,
  defaultFlagHandler: () => new DefaultFlag(SAFE_DEFAULT_JSON, false),
});`,
  'kill-switch': `const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_SERVER_KEY!,
  enableLocalEvaluation: true,
  environmentRefreshIntervalSeconds: 5,
});`,
  'outage-startup': `const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_SERVER_KEY!,
  enableLocalEvaluation: true,
  requestTimeoutSeconds: 1,
  retries: 1,
  requestRetryDelayMilliseconds: 100,
  defaultFlagHandler: () => new DefaultFlag(SAFE_DEFAULT_JSON, false),
});`,
  'bad-config': `const parsed = CheckoutConfigSchema.safeParse(JSON.parse(rawVal));
if (!parsed.success) {
  return { checkoutV2Enabled: false, config: SAFE_FALLBACK_CONFIG };
}`,
  'flag-missing': `const flagsmith = new Flagsmith({
  environmentKey: process.env.FLAGSMITH_SERVER_KEY!,
  defaultFlagHandler: () => new DefaultFlag(JSON.stringify(SAFE_FALLBACK_CONFIG), false),
});`,
};

function escapeHtml(raw: unknown): string {
  const str = typeof raw === 'string' ? raw : JSON.stringify(raw);
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function statusClass(status: DrillStatus): string {
  switch (status) {
    case 'PASS':
      return 'badge-pass';
    case 'FAIL':
      return 'badge-fail';
    case 'ERROR':
      return 'badge-error';
    case 'SKIPPED':
      return 'badge-skipped';
  }
}

function scoreColor(percent: number): string {
  if (percent >= 80) return '#248a3d';
  if (percent >= 50) return '#b25000';
  return '#d70015';
}

function verdictText(scorePercent: number, errored: number): { title: string; detail: string } {
  if (errored > 0) {
    return {
      title: 'Verification Incomplete',
      detail: 'One or more preflight or restoration checks errored before resilience could be certified.',
    };
  }
  if (scorePercent === 100) {
    return {
      title: 'Production Resilient',
      detail: 'Target survived every executed fault mode and restored clean baseline behavior.',
    };
  }
  if (scorePercent >= 50) {
    return {
      title: 'Degraded Under Fault',
      detail: 'Some fault modes passed, but unresolved failure paths remain on the request path.',
    };
  }
  return {
    title: 'Fragile Integration',
    detail: 'Target failed under Flagsmith outage, latency, or payload faults. Apply fixes below.',
  };
}

function formatTime(iso: string): string {
  const idx = iso.indexOf('T');
  if (idx === -1) return iso;
  return iso.slice(idx + 1).replace('Z', '');
}

function maxObservedP95(results: DrillResult[]): string {
  const p95Values = results
    .map((r) => r.measurements.p95LatencyMs)
    .filter((v): v is number => typeof v === 'number');
  if (p95Values.length === 0) return 'N/A';
  return `${Math.max(...p95Values)} ms`;
}

function totalErrors(results: DrillResult[]): number {
  return results.reduce((sum, r) => sum + r.measurements.errorCount, 0);
}

function renderMeasurements(r: DrillResult): string {
  const items: Array<{ label: string; value: string }> = [
    { label: 'Duration', value: `${r.measurements.durationMs} ms` },
    { label: 'Probes', value: String(r.measurements.probeCount) },
    { label: 'Errors', value: String(r.measurements.errorCount) },
  ];

  if (r.measurements.p95LatencyMs !== undefined) {
    items.push({ label: 'p95 Latency', value: `${r.measurements.p95LatencyMs} ms` });
  }
  if (r.measurements.timeToKillSeconds !== undefined) {
    items.push({ label: 'Time to Kill', value: `${r.measurements.timeToKillSeconds} s` });
  }

  return items
    .map(
      (item) => `
      <div class="metric">
        <span class="metric-label">${escapeHtml(item.label)}</span>
        <span class="metric-value">${escapeHtml(item.value)}</span>
      </div>`,
    )
    .join('');
}

function renderEvidence(r: DrillResult): string {
  if (r.evidence.length === 0) {
    return '<p class="muted empty-note">No timeline events recorded.</p>';
  }

  const rows = r.evidence
    .map((ev) => {
      const dataStr = ev.data !== undefined ? escapeHtml(JSON.stringify(ev.data)) : '';
      return `
        <tr>
          <td class="ts">${escapeHtml(formatTime(ev.timestamp))}</td>
          <td class="ev-name">${escapeHtml(ev.event)}</td>
          <td class="ev-data">${dataStr ? `<code>${dataStr}</code>` : '<span class="muted">-</span>'}</td>
        </tr>`;
    })
    .join('');

  return `
    <div class="timeline-wrap">
      <table class="timeline">
        <thead>
          <tr>
            <th>Time (UTC)</th>
            <th>Event</th>
            <th>Details</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function renderDrillCard(r: DrillResult): string {
  const baseDrillId = r.id.split(':').pop() ?? r.id;
  const snippet = r.status === 'FAIL' ? (CODE_SNIPPETS[r.id] ?? CODE_SNIPPETS[baseDrillId]) : undefined;
  const openTimeline = r.status === 'FAIL' || r.status === 'ERROR' ? ' open' : '';

  return `
    <article class="card card-${r.status.toLowerCase()}" data-status="${escapeHtml(r.status)}" data-id="${escapeHtml(r.id.toLowerCase())}">
      <header class="card-head">
        <div class="title-group">
          <span class="badge ${statusClass(r.status)}"><span class="dot"></span>${escapeHtml(r.status)}</span>
          <h2 class="drill-title">${escapeHtml(r.id)}</h2>
        </div>
        <div class="metrics-row">
          ${renderMeasurements(r)}
        </div>
      </header>

      <section class="remediation">
        <div class="remediation-head">
          <div class="section-label">${r.status === 'FAIL' ? 'Recommended SDK Fix' : 'Verification Summary'}</div>
          ${snippet ? `<button type="button" class="copy-btn" data-copy>Copy snippet</button>` : ''}
        </div>
        <p class="remediation-text">${escapeHtml(r.remediationHint)}</p>
        ${snippet ? `<pre class="code-fix"><code>${escapeHtml(snippet)}</code></pre>` : ''}
      </section>

      <details class="evidence-section"${openTimeline}>
        <summary class="section-label evidence-toggle">Evidence timeline (${r.evidence.length} events)</summary>
        ${renderEvidence(r)}
      </details>
    </article>`;
}

/**
 * Generates a single self-contained HTML resilience report with inline CSS.
 */
export function renderHtmlReport(report: FlagdrillRunReport): string {
  const safeReport = redactSecrets(report);
  const { scorecard, results } = safeReport;
  const executed = scorecard.passed + scorecard.failed + scorecard.errored;
  const accent = scoreColor(scorecard.scorePercent);
  const verdict = verdictText(scorecard.scorePercent, scorecard.errored);
  const radius = 34;
  const circumference = Math.round(2 * Math.PI * radius * 10) / 10;
  const dashOffset =
    Math.round((circumference - (Math.max(0, Math.min(100, scorecard.scorePercent)) / 100) * circumference) * 10) / 10;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>FlagDrill Resilience Audit | ${escapeHtml(safeReport.targetBaseUrl)}</title>
  <style>
    :root {
      --bg: #f5f5f7;
      --surface: #ffffff;
      --surface-muted: #f9f9fb;
      --segmented-bg: #e8e8ed;
      --border: rgba(0, 0, 0, 0.08);
      --border-strong: rgba(0, 0, 0, 0.16);
      --shadow: 0 1px 2px rgba(0, 0, 0, 0.04), 0 4px 16px rgba(0, 0, 0, 0.03);
      --text: #1d1d1f;
      --text-secondary: #424245;
      --muted: #6e6e73;
      --accent: #0071e3;
      --pass: #248a3d;
      --pass-bg: rgba(36, 138, 61, 0.08);
      --fail: #d70015;
      --fail-bg: rgba(215, 0, 21, 0.08);
      --error: #b25000;
      --error-bg: rgba(178, 80, 0, 0.08);
      --skipped: #6e6e73;
      --skipped-bg: rgba(110, 110, 115, 0.08);
      --mono: "SF Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: -apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "Segoe UI", Helvetica, Arial, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      line-height: 1.5;
      padding: 40px 24px 72px;
      -webkit-font-smoothing: antialiased;
    }
    .container {
      max-width: 1040px;
      margin: 0 auto;
    }
    .topbar {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 18px;
    }
    .brand {
      display: flex;
      align-items: baseline;
      gap: 10px;
    }
    .brand-mark {
      font-size: 13px;
      font-weight: 700;
      letter-spacing: -0.01em;
      color: var(--text);
    }
    .brand-motto {
      font-size: 13px;
      color: var(--muted);
    }
    .print-btn {
      background: var(--surface);
      color: var(--text);
      border: 1px solid var(--border-strong);
      border-radius: 999px;
      padding: 6px 14px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      font-family: var(--sans);
    }
    .print-btn:hover {
      background: var(--surface-muted);
    }

    .hero {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      box-shadow: var(--shadow);
      padding: 28px 32px;
      margin-bottom: 20px;
    }
    .hero-top {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 24px;
    }
    .eyebrow {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 6px;
    }
    h1 {
      margin: 0 0 6px;
      font-size: 28px;
      font-weight: 700;
      letter-spacing: -0.025em;
    }
    .verdict-detail {
      margin: 0 0 14px;
      font-size: 14px;
      color: var(--text-secondary);
      max-width: 560px;
    }
    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 20px;
      color: var(--muted);
      font-size: 12.5px;
    }
    .meta strong {
      color: var(--text);
      font-weight: 500;
      font-family: var(--mono);
      font-size: 12px;
    }

    .score-ring-box {
      display: flex;
      align-items: center;
      gap: 18px;
      background: var(--surface-muted);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px 20px;
    }
    .ring-wrap {
      position: relative;
      width: 82px;
      height: 82px;
      flex-shrink: 0;
    }
    .ring-svg {
      transform: rotate(-90deg);
      width: 82px;
      height: 82px;
    }
    .ring-label {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.02em;
      font-variant-numeric: tabular-nums;
      color: ${accent};
    }
    .score-sub {
      font-size: 13px;
      color: var(--muted);
    }
    .score-sub strong {
      color: var(--text);
      font-weight: 600;
    }
    .counts {
      display: flex;
      gap: 10px;
      margin-top: 6px;
      flex-wrap: wrap;
      font-size: 12px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .count-pass { color: var(--pass); }
    .count-fail { color: var(--fail); }
    .count-error { color: var(--error); }
    .count-skipped { color: var(--skipped); }

    .telemetry-strip {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 12px;
      margin-top: 22px;
      padding-top: 20px;
      border-top: 1px solid var(--border);
    }
    .telemetry-cell {
      background: var(--surface-muted);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 14px;
    }
    .telemetry-k {
      display: block;
      font-size: 11px;
      font-weight: 500;
      color: var(--muted);
      margin-bottom: 2px;
    }
    .telemetry-v {
      font-size: 15px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      color: var(--text);
    }

    .toolbar {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 16px;
    }
    .filter-group {
      display: inline-flex;
      flex-wrap: wrap;
      background: var(--segmented-bg);
      padding: 3px;
      border-radius: 9px;
      gap: 2px;
    }
    .filter-btn {
      background: transparent;
      color: var(--text-secondary);
      border: 0;
      border-radius: 7px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 500;
      cursor: pointer;
      font-family: var(--sans);
      transition: background-color 0.15s ease, color 0.15s ease;
    }
    .filter-btn:hover {
      color: var(--text);
    }
    .filter-btn.active {
      background: var(--surface);
      color: var(--text);
      font-weight: 600;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
    }
    .search-input {
      background: var(--surface);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 9px;
      padding: 7px 12px;
      font-size: 13px;
      min-width: 230px;
      font-family: var(--sans);
    }
    .search-input:focus {
      outline: none;
      border-color: var(--accent);
      box-shadow: 0 0 0 3px rgba(0, 113, 227, 0.14);
    }

    .cards {
      display: grid;
      grid-template-columns: 1fr;
      gap: 12px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 14px;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
      padding: 20px 24px;
    }
    .card-skipped {
      background: var(--surface-muted);
    }
    .card-head {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      padding-bottom: 14px;
      border-bottom: 1px solid var(--border);
    }
    .title-group {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.04em;
      padding: 3px 9px;
      border-radius: 999px;
    }
    .dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: currentColor;
    }
    .badge-pass { color: var(--pass); background: var(--pass-bg); }
    .badge-fail { color: var(--fail); background: var(--fail-bg); }
    .badge-error { color: var(--error); background: var(--error-bg); }
    .badge-skipped { color: var(--skipped); background: var(--skipped-bg); }

    .drill-title {
      margin: 0;
      font-size: 17px;
      font-weight: 600;
      letter-spacing: -0.01em;
      font-family: var(--mono);
    }
    .metrics-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .metric {
      background: var(--surface-muted);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 6px 11px;
      min-width: 84px;
    }
    .metric-label {
      display: block;
      font-size: 10px;
      font-weight: 500;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
    }
    .metric-value {
      font-size: 13.5px;
      font-weight: 600;
      font-family: var(--mono);
      font-variant-numeric: tabular-nums;
    }
    .remediation {
      margin-top: 14px;
    }
    .remediation-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
    }
    .section-label {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
      margin-bottom: 4px;
    }
    .remediation-text {
      margin: 0;
      font-size: 14px;
      color: var(--text-secondary);
    }
    .copy-btn {
      background: var(--surface);
      color: var(--accent);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 4px 11px;
      font-size: 11.5px;
      font-weight: 500;
      cursor: pointer;
      font-family: var(--sans);
    }
    .copy-btn:hover {
      background: rgba(0, 113, 227, 0.06);
      border-color: rgba(0, 113, 227, 0.3);
    }
    .code-fix {
      margin: 10px 0 0;
      padding: 14px 16px;
      background: #1c1c1e;
      border-radius: 10px;
      overflow-x: auto;
      font-family: var(--mono);
      font-size: 12.5px;
      line-height: 1.55;
      color: #f5f5f7;
    }
    .evidence-section {
      margin-top: 14px;
      padding-top: 12px;
      border-top: 1px solid var(--border);
    }
    .evidence-toggle {
      cursor: pointer;
      user-select: none;
      margin-bottom: 0;
    }
    .empty-note {
      margin: 8px 0 0;
      font-size: 13px;
    }
    .timeline-wrap {
      margin-top: 10px;
      max-height: 240px;
      overflow-y: auto;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: var(--surface);
    }
    .timeline {
      width: 100%;
      border-collapse: collapse;
      font-size: 12.5px;
    }
    .timeline th {
      text-align: left;
      padding: 8px 12px;
      background: var(--surface-muted);
      color: var(--muted);
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      position: sticky;
      top: 0;
      border-bottom: 1px solid var(--border);
    }
    .timeline td {
      padding: 7px 12px;
      border-top: 1px solid var(--border);
      vertical-align: top;
    }
    .ts {
      font-family: var(--mono);
      font-variant-numeric: tabular-nums;
      color: var(--muted);
      white-space: nowrap;
      width: 115px;
    }
    .ev-name {
      font-family: var(--mono);
      font-weight: 600;
      white-space: nowrap;
      width: 210px;
    }
    .ev-data code {
      font-family: var(--mono);
      font-size: 12px;
      color: var(--text-secondary);
      word-break: break-all;
    }
    .muted { color: var(--muted); }

    @media print {
      body { background: #ffffff; padding: 12px; }
      .toolbar, .print-btn, .copy-btn { display: none; }
      .hero, .card { box-shadow: none; break-inside: avoid; }
    }
  </style>
</head>
<body>
  <main class="container">
    <div class="topbar">
      <div class="brand">
        <span class="brand-mark">FlagDrill</span>
        <span class="brand-motto">Other tools help you manage flags. FlagDrill proves your app survives when they fail.</span>
      </div>
      <button type="button" class="print-btn" onclick="window.print()">Export PDF</button>
    </div>

    <section class="hero">
      <div class="hero-top">
        <div>
          <div class="eyebrow">Resilience Verification</div>
          <h1>${escapeHtml(verdict.title)}</h1>
          <p class="verdict-detail">${escapeHtml(verdict.detail)}</p>
          <div class="meta">
            <span>Target: <strong>${escapeHtml(safeReport.targetBaseUrl)}</strong></span>
            <span>Flag: <strong>${escapeHtml(safeReport.featureKey)}</strong></span>
            <span>Generated: <strong>${escapeHtml(safeReport.generatedAt)}</strong></span>
          </div>
        </div>

        <div class="score-ring-box">
          <div class="ring-wrap">
            <svg class="ring-svg" viewBox="0 0 82 82" aria-hidden="true">
              <circle cx="41" cy="41" r="${radius}" fill="none" stroke="#e5e5ea" stroke-width="6"></circle>
              <circle cx="41" cy="41" r="${radius}" fill="none" stroke="${accent}" stroke-width="6" stroke-linecap="round" stroke-dasharray="${circumference}" stroke-dashoffset="${dashOffset}"></circle>
            </svg>
            <div class="ring-label">${scorecard.scorePercent}%</div>
          </div>
          <div>
            <div class="score-sub"><strong>${scorecard.passed} / ${executed}</strong> executed passed</div>
            <div class="counts">
              <span class="count-pass">${scorecard.passed} PASS</span>
              <span class="count-fail">${scorecard.failed} FAIL</span>
              <span class="count-error">${scorecard.errored} ERROR</span>
              <span class="count-skipped">${scorecard.skipped} SKIPPED</span>
            </div>
          </div>
        </div>
      </div>

      <div class="telemetry-strip">
        <div class="telemetry-cell">
          <span class="telemetry-k">Drills Evaluated</span>
          <span class="telemetry-v">${executed} active (${scorecard.coveragePercent ?? Math.round((executed / (results.length || 1)) * 100)}% coverage)</span>
        </div>
        <div class="telemetry-cell">
          <span class="telemetry-k">Total Probe Errors</span>
          <span class="telemetry-v">${totalErrors(results)}</span>
        </div>
        <div class="telemetry-cell">
          <span class="telemetry-k">Peak p95 Latency</span>
          <span class="telemetry-v">${escapeHtml(maxObservedP95(results))}</span>
        </div>
        <div class="telemetry-cell">
          <span class="telemetry-k">Baseline Recovery</span>
          <span class="telemetry-v">${scorecard.errored === 0 ? 'Verified Restored' : `${scorecard.errored} Error(s)`}</span>
        </div>
      </div>
    </section>

    <div class="toolbar">
      <div class="filter-group" role="group" aria-label="Filter drills by status">
        <button type="button" class="filter-btn active" data-filter="ALL">All (${results.length})</button>
        <button type="button" class="filter-btn" data-filter="PASS">Pass (${scorecard.passed})</button>
        <button type="button" class="filter-btn" data-filter="FAIL">Fail (${scorecard.failed})</button>
        <button type="button" class="filter-btn" data-filter="ERROR">Error (${scorecard.errored})</button>
        <button type="button" class="filter-btn" data-filter="SKIPPED">Skipped (${scorecard.skipped})</button>
      </div>
      <input type="search" class="search-input" id="drill-search" placeholder="Search drills..." />
    </div>

    <section class="cards">
      ${results.map(renderDrillCard).join('\n')}
    </section>
  </main>
  <script>
    (() => {
      let activeStatus = 'ALL';
      const cards = Array.from(document.querySelectorAll('.card'));
      const search = document.getElementById('drill-search');
      const applyFilter = () => {
        const q = (search && search.value ? search.value : '').trim().toLowerCase();
        for (const card of cards) {
          const status = card.getAttribute('data-status') || '';
          const id = card.getAttribute('data-id') || '';
          const show = (activeStatus === 'ALL' || status === activeStatus) && (!q || id.includes(q));
          card.style.display = show ? '' : 'none';
        }
      };
      document.querySelectorAll('.filter-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          document.querySelectorAll('.filter-btn').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          activeStatus = btn.getAttribute('data-filter') || 'ALL';
          applyFilter();
        });
      });
      if (search) search.addEventListener('input', applyFilter);
      document.querySelectorAll('[data-copy]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const pre = btn.closest('.remediation')?.querySelector('.code-fix code');
          if (!pre || !navigator.clipboard) return;
          await navigator.clipboard.writeText(pre.textContent || '');
          const orig = btn.textContent;
          btn.textContent = 'Copied';
          setTimeout(() => { btn.textContent = orig; }, 1500);
        });
      });
    })();
  </script>
</body>
</html>`;
}
