import { describe, it, expect } from 'vitest';
import {
  renderComparisonMarkdown,
  renderHtmlReport,
  renderJsonReport,
  renderMarkdownSummary,
  type FlagdrillRunReport,
} from '../src/index.js';

const sampleReport: FlagdrillRunReport = {
  generatedAt: '2026-11-27T16:00:00.000Z',
  targetBaseUrl: 'http://localhost:4001',
  featureKey: 'checkout_v2',
  scorecard: {
    total: 3,
    passed: 1,
    failed: 1,
    errored: 0,
    skipped: 1,
    scorePercent: 50,
  },
  results: [
    {
      id: 'outage-runtime',
      status: 'FAIL',
      measurements: { durationMs: 3200, probeCount: 10, errorCount: 10 },
      evidence: [
        {
          timestamp: '2026-11-27T16:00:01.000Z',
          event: 'probe_1_failed',
          data: { status: 500, payload: '<script>alert("xss")</script>' },
        },
      ],
      remediationHint: 'Use enableLocalEvaluation: true and defaultFlagHandler.',
    },
    {
      id: 'kill-switch',
      status: 'PASS',
      measurements: {
        durationMs: 1200,
        probeCount: 3,
        errorCount: 0,
        timeToKillSeconds: 1.1,
      },
      evidence: [],
      remediationHint: 'Kill-switch verified in 1.1s.',
    },
    {
      id: 'flag-missing',
      status: 'SKIPPED',
      measurements: { durationMs: 0, probeCount: 0, errorCount: 0 },
      evidence: [],
      remediationHint: 'allowDestructive is false.',
    },
  ],
};

describe('@flagdrill/report', () => {
  it('renders a self-contained HTML report with scorecard, drill cards, and escaped XSS', () => {
    const html = renderHtmlReport(sampleReport);

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('50%');
    expect(html).toContain('1 / 2');
    expect(html).toContain('outage-runtime');
    expect(html).toContain('kill-switch');
    expect(html).toContain('flag-missing');
    expect(html).toContain('1.1 s');
    expect(html).toContain('enableLocalEvaluation: true');
    // Self-contained check: no external CDN script or stylesheet tags
    expect(html).not.toMatch(/<script\s+src=/i);
    expect(html).not.toMatch(/<link\s+rel=["']stylesheet["']/i);
    // XSS payload must be escaped
    expect(html).not.toContain('<script>alert("xss")</script>');
    expect(html).toContain('&lt;script&gt;');
    // Editorial design hygiene: no coloured left stripe or em dashes
    expect(html).not.toContain('border-left-width');
    expect(html).not.toContain('\u2014');
  });

  it('renders valid JSON report matching the run structure', () => {
    const json = renderJsonReport(sampleReport);
    const parsed = JSON.parse(json) as FlagdrillRunReport;

    expect(parsed.targetBaseUrl).toBe('http://localhost:4001');
    expect(parsed.scorecard.scorePercent).toBe(50);
    expect(parsed.results).toHaveLength(3);
  });

  it('renders Markdown summary and side-by-side comparison tables', () => {
    const md = renderMarkdownSummary(sampleReport);
    expect(md).toContain('## FlagDrill Resilience Scorecard');
    expect(md).toContain('**50%** (1/2 executed passed, 1 skipped)');
    expect(md).toContain('`outage-runtime`');

    const hardenedReport: FlagdrillRunReport = {
      ...sampleReport,
      targetBaseUrl: 'http://localhost:4002',
      scorecard: { total: 3, passed: 2, failed: 0, errored: 0, skipped: 1, scorePercent: 100 },
      results: [
        { ...sampleReport.results[0]!, status: 'PASS', measurements: { durationMs: 3000, probeCount: 10, errorCount: 0 } },
        sampleReport.results[1]!,
        sampleReport.results[2]!,
      ],
    };

    const cmp = renderComparisonMarkdown(sampleReport, hardenedReport, {
      baseline: 'checkout-naive',
      candidate: 'checkout-hardened',
    });
    expect(cmp).toContain('checkout-naive vs checkout-hardened');
    expect(cmp).toContain('+50%');
    expect(cmp).toContain('FAIL -> PASS');
  });

  it('matches code snippets for multi-flag prefixed drill IDs', () => {
    const prefixedReport: FlagdrillRunReport = {
      ...sampleReport,
      results: [{ ...sampleReport.results[0]!, id: 'promo_banner:outage-runtime' }],
    };
    const html = renderHtmlReport(prefixedReport);
    expect(html).toContain('promo_banner:outage-runtime');
    expect(html).toContain('enableLocalEvaluation: true');
  });
});
