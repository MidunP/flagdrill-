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
  if (percent >= 80) return '#15803d';
  if (percent >= 50) return '#b45309';
  return '#b91c1c';
}

function formatTime(iso: string): string {
  const idx = iso.indexOf('T');
  if (idx === -1) return iso;
  return iso.slice(idx + 1).replace('Z', '');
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
          <div class="section-label">${r.status === 'FAIL' ? 'Code-level fix suggestion' : 'Summary'}</div>
          ${snippet ? `<button type="button" class="copy-btn" data-copy>Copy snippet</button>` : ''}
        </div>
        <p class="remediation-text">${escapeHtml(r.remediationHint)}</p>
        ${
          snippet
            ? `<pre class="code-fix"><code>${escapeHtml(snippet)}</code></pre>`
            : ''
        }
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

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>FlagDrill Resilience Report | ${escapeHtml(safeReport.targetBaseUrl)}</title>
  <style>
    :root {
      --bg: #f6f6f4;
      --surface: #ffffff;
      --surface-alt: #f4f4f5;
      --border: #e4e4e7;
      --border-strong: #d4d4d8;
      --text: #18181b;
      --text-secondary: #3f3f46;
      --muted: #71717a;
      --pass: #15803d;
      --fail: #b91c1c;
      --error: #b45309;
      --skipped: #52525b;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
      --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      line-height: 1.5;
      padding: 36px 24px 64px;
      -webkit-font-smoothing: antialiased;
    }
    .container {
      max-width: 1080px;
      margin: 0 auto;
    }
    .hero {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-start;
      gap: 24px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 24px 28px;
      margin-bottom: 20px;
    }
    .eyebrow {
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--muted);
      margin-bottom: 6px;
    }
    h1 {
      margin: 0 0 12px;
      font-size: 24px;
      font-weight: 700;
      letter-spacing: -0.02em;
    }
    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 8px 20px;
      color: var(--muted);
      font-size: 13px;
    }
    .meta strong {
      color: var(--text);
      font-weight: 600;
      font-family: var(--mono);
      font-size: 12px;
    }
    .score-box {
      display: flex;
      align-items: center;
      gap: 20px;
      background: var(--surface-alt);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 14px 20px;
    }
    .score-num {
      font-size: 40px;
      font-weight: 700;
      line-height: 1;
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
      gap: 12px;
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

    .toolbar {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 16px;
    }
    .filter-group {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .filter-btn {
      background: var(--surface);
      color: var(--text-secondary);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      font-family: var(--sans);
    }
    .filter-btn:hover {
      border-color: var(--border-strong);
      color: var(--text);
    }
    .filter-btn.active {
      background: var(--text);
      color: var(--surface);
      border-color: var(--text);
    }
    .search-input {
      background: var(--surface);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 12px;
      font-size: 13px;
      min-width: 220px;
      font-family: var(--sans);
    }
    .search-input:focus {
      outline: none;
      border-color: var(--text);
    }

    .cards {
      display: grid;
      grid-template-columns: 1fr;
      gap: 14px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 20px 22px;
    }
    .card-skipped {
      background: #fafafa;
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
      font-weight: 700;
      letter-spacing: 0.05em;
      padding: 3px 8px;
      border-radius: 4px;
      border: 1px solid var(--border);
      background: var(--surface);
    }
    .dot {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: currentColor;
    }
    .badge-pass { color: var(--pass); border-color: #bbf7d0; }
    .badge-fail { color: var(--fail); border-color: #fecaca; }
    .badge-error { color: var(--error); border-color: #fde68a; }
    .badge-skipped { color: var(--skipped); border-color: var(--border); }

    .drill-title {
      margin: 0;
      font-size: 17px;
      font-weight: 600;
      font-family: var(--mono);
    }
    .metrics-row {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .metric {
      background: var(--surface-alt);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 6px 12px;
      min-width: 88px;
    }
    .metric-label {
      display: block;
      font-size: 10px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
    }
    .metric-value {
      font-size: 14px;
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
      letter-spacing: 0.06em;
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
      color: var(--text-secondary);
      border: 1px solid var(--border);
      border-radius: 4px;
      padding: 3px 9px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      font-family: var(--sans);
    }
    .copy-btn:hover {
      border-color: var(--text);
      color: var(--text);
    }
    .code-fix {
      margin: 10px 0 0;
      padding: 12px 14px;
      background: #18181b;
      border: 1px solid #27272a;
      border-radius: 6px;
      overflow-x: auto;
      font-family: var(--mono);
      font-size: 12.5px;
      line-height: 1.55;
      color: #f4f4f5;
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
      border-radius: 6px;
      background: var(--surface);
    }
    .timeline {
      width: 100%;
      border-collapse: collapse;
      font-size: 12.5px;
    }
    .timeline th {
      text-align: left;
      padding: 7px 12px;
      background: var(--surface-alt);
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
      padding: 6px 12px;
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
  </style>
</head>
<body>
  <main class="container">
    <section class="hero">
      <div>
        <div class="eyebrow">FlagDrill Audit Report</div>
        <h1>Feature Flag Resilience Scorecard</h1>
        <div class="meta">
          <span>Target: <strong>${escapeHtml(safeReport.targetBaseUrl)}</strong></span>
          <span>Flag: <strong>${escapeHtml(safeReport.featureKey)}</strong></span>
          <span>Generated: <strong>${escapeHtml(safeReport.generatedAt)}</strong></span>
        </div>
      </div>

      <div class="score-box">
        <div class="score-num">${scorecard.scorePercent}%</div>
        <div>
          <div class="score-sub"><strong>${scorecard.passed} / ${executed}</strong> executed passed (skipped excluded)</div>
          <div class="counts">
            <span class="count-pass">${scorecard.passed} PASS</span>
            <span class="count-fail">${scorecard.failed} FAIL</span>
            <span class="count-error">${scorecard.errored} ERROR</span>
            <span class="count-skipped">${scorecard.skipped} SKIPPED</span>
          </div>
        </div>
      </div>
    </section>

    <div class="toolbar">
      <div class="filter-group" role="group" aria-label="Filter drills by status">
        <button type="button" class="filter-btn active" data-filter="ALL">All (${results.length})</button>
        <button type="button" class="filter-btn" data-filter="PASS">PASS (${scorecard.passed})</button>
        <button type="button" class="filter-btn" data-filter="FAIL">FAIL (${scorecard.failed})</button>
        <button type="button" class="filter-btn" data-filter="ERROR">ERROR (${scorecard.errored})</button>
        <button type="button" class="filter-btn" data-filter="SKIPPED">SKIPPED (${scorecard.skipped})</button>
      </div>
      <input type="search" class="search-input" id="drill-search" placeholder="Filter drills by name..." />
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
