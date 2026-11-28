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
  if (percent >= 80) return '#22c55e';
  if (percent >= 50) return '#f59e0b';
  return '#ef4444';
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
    return '<p class="muted">No timeline events recorded.</p>';
  }

  const rows = r.evidence
    .map((ev) => {
      const dataStr = ev.data !== undefined ? escapeHtml(JSON.stringify(ev.data)) : '';
      return `
        <tr>
          <td class="ts">${escapeHtml(formatTime(ev.timestamp))}</td>
          <td class="ev-name">${escapeHtml(ev.event)}</td>
          <td class="ev-data">${dataStr ? `<code>${dataStr}</code>` : '<span class="muted">—</span>'}</td>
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
        <div>
          <span class="badge ${statusClass(r.status)}">${escapeHtml(r.status)}</span>
          <h2 class="drill-title">${escapeHtml(r.id)}</h2>
        </div>
        <div class="metrics-row">
          ${renderMeasurements(r)}
        </div>
      </header>

      <section class="remediation">
        <div class="remediation-head">
          <div class="section-label">${r.status === 'FAIL' ? 'Code-level fix suggestion' : 'Summary'}</div>
          ${snippet ? `<button type="button" class="copy-btn" data-copy>Copy fix</button>` : ''}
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
  <title>FlagDrill Resilience Scorecard — ${escapeHtml(safeReport.targetBaseUrl)}</title>
  <style>
    :root {
      --bg: #0b1120;
      --surface: #131c31;
      --surface-2: #1b2742;
      --border: #2a3958;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --pass: #22c55e;
      --fail: #ef4444;
      --error: #f59e0b;
      --skipped: #64748b;
      --mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--text);
      font-family: var(--sans);
      line-height: 1.5;
      padding: 32px 24px 64px;
    }
    .container {
      max-width: 1120px;
      margin: 0 auto;
    }
    .hero {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 24px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 28px 32px;
      margin-bottom: 28px;
    }
    .brand {
      font-size: 13px;
      font-weight: 700;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #38bdf8;
      margin-bottom: 6px;
    }
    h1 {
      margin: 0 0 10px;
      font-size: 28px;
      font-weight: 700;
    }
    .meta {
      display: flex;
      flex-wrap: wrap;
      gap: 18px;
      color: var(--muted);
      font-size: 14px;
    }
    .meta strong { color: var(--text); }
    .score-box {
      display: flex;
      align-items: center;
      gap: 24px;
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 14px;
      padding: 18px 24px;
    }
    .score-num {
      font-size: 46px;
      font-weight: 800;
      line-height: 1;
      color: ${accent};
    }
    .score-sub {
      font-size: 14px;
      color: var(--muted);
    }
    .score-sub strong { color: var(--text); font-size: 16px; }
    .pills {
      display: flex;
      gap: 10px;
      margin-top: 8px;
      flex-wrap: wrap;
    }
    .pill {
      font-size: 12px;
      font-weight: 600;
      padding: 3px 10px;
      border-radius: 999px;
      background: rgba(255,255,255,0.06);
    }
    .cards {
      display: grid;
      grid-template-columns: 1fr;
      gap: 20px;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-left-width: 5px;
      border-radius: 14px;
      padding: 22px 26px;
    }
    .card-pass { border-left-color: var(--pass); }
    .card-fail { border-left-color: var(--fail); }
    .card-error { border-left-color: var(--error); }
    .card-skipped { border-left-color: var(--skipped); opacity: 0.85; }
    .card-head {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 16px;
      padding-bottom: 16px;
      border-bottom: 1px solid var(--border);
    }
    .badge {
      display: inline-block;
      font-size: 12px;
      font-weight: 800;
      letter-spacing: 0.06em;
      padding: 4px 10px;
      border-radius: 6px;
      margin-bottom: 6px;
    }
    .badge-pass { background: rgba(34, 197, 94, 0.16); color: #4ade80; }
    .badge-fail { background: rgba(239, 68, 68, 0.16); color: #f87171; }
    .badge-error { background: rgba(245, 158, 11, 0.16); color: #fbbf24; }
    .badge-skipped { background: rgba(100, 116, 139, 0.22); color: #cbd5e1; }
    .drill-title {
      margin: 0;
      font-size: 22px;
      font-family: var(--mono);
    }
    .metrics-row {
      display: flex;
      flex-wrap: wrap;
      gap: 14px;
    }
    .metric {
      background: var(--surface-2);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 8px 14px;
      min-width: 96px;
    }
    .metric-label {
      display: block;
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
    }
    .metric-value {
      font-size: 18px;
      font-weight: 700;
      font-family: var(--mono);
    }
    .remediation {
      margin-top: 16px;
      background: var(--surface-2);
      border-radius: 10px;
      padding: 14px 18px;
    }
    .section-label {
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: var(--muted);
      margin-bottom: 6px;
    }
    .remediation-text {
      margin: 0;
      font-size: 15px;
    }
    .code-fix {
      margin: 12px 0 0;
      padding: 12px 14px;
      background: #090e1a;
      border: 1px solid var(--border);
      border-radius: 8px;
      overflow-x: auto;
      font-family: var(--mono);
      font-size: 13px;
      color: #a5f3fc;
    }
    .evidence-section {
      margin-top: 18px;
    }
    .evidence-toggle {
      cursor: pointer;
      user-select: none;
      padding: 4px 0;
    }
    .remediation-head {
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
    }
    .copy-btn {
      background: var(--surface);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 3px 10px;
      font-size: 12px;
      cursor: pointer;
    }
    .copy-btn:hover { border-color: #38bdf8; }
    .toolbar {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      margin-bottom: 18px;
    }
    .filter-group {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }
    .filter-btn {
      background: var(--surface);
      color: var(--muted);
      border: 1px solid var(--border);
      border-radius: 999px;
      padding: 6px 14px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
    }
    .filter-btn.active {
      background: #1e3a5f;
      color: #f8fafc;
      border-color: #38bdf8;
    }
    .search-input {
      background: var(--surface);
      color: var(--text);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 7px 12px;
      font-size: 13px;
      min-width: 220px;
    }
    .timeline-wrap {
      max-height: 240px;
      overflow-y: auto;
      border: 1px solid var(--border);
      border-radius: 10px;
      background: #0d1424;
    }
    .timeline {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    .timeline th {
      text-align: left;
      padding: 8px 12px;
      background: var(--surface-2);
      color: var(--muted);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      position: sticky;
      top: 0;
    }
    .timeline td {
      padding: 7px 12px;
      border-top: 1px solid rgba(42, 57, 88, 0.6);
      vertical-align: top;
    }
    .ts {
      font-family: var(--mono);
      color: var(--muted);
      white-space: nowrap;
      width: 120px;
    }
    .ev-name {
      font-family: var(--mono);
      font-weight: 600;
      white-space: nowrap;
      width: 220px;
    }
    .ev-data code {
      font-family: var(--mono);
      font-size: 12px;
      color: #cbd5e1;
      word-break: break-all;
    }
    .muted { color: var(--muted); }
  </style>
</head>
<body>
  <main class="container">
    <section class="hero">
      <div>
        <div class="brand">FlagDrill Resilience Scorecard</div>
        <h1>Feature Flag Chaos Report</h1>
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
          <div class="pills">
            <span class="pill" style="color:#4ade80">${scorecard.passed} PASS</span>
            <span class="pill" style="color:#f87171">${scorecard.failed} FAIL</span>
            <span class="pill" style="color:#fbbf24">${scorecard.errored} ERROR</span>
            <span class="pill" style="color:#94a3b8">${scorecard.skipped} SKIPPED</span>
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
          btn.textContent = 'Copied!';
          setTimeout(() => { btn.textContent = orig; }, 1500);
        });
      });
    })();
  </script>
</body>
</html>`;
}
