import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FlagdrillRunReport } from '@flagdrill/report';
import { compareCommand, detectRegression } from '../src/commands/compare.js';
import { reportCommand } from '../src/commands/report.js';
import { loadValidatedConfig } from '../src/utils/config-loader.js';

describe('@flagdrill/cli utilities and commands', () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    while (dirs.length > 0) {
      const d = dirs.pop();
      if (d) rmSync(d, { recursive: true, force: true });
    }
  });

  function makeTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'flagdrill-cli-test-'));
    dirs.push(dir);
    return dir;
  }

  it('loads and validates YAML config with env interpolation', () => {
    const dir = makeTempDir();
    const cfgPath = join(dir, 'flagdrill.config.yml');
    process.env['TEST_FD_KEY'] = 'env_key_from_test';
    writeFileSync(
      cfgPath,
      `target:
  baseUrl: "http://localhost:4002"
flagsmith:
  apiUrl: "http://localhost:8000"
  projectId: 1
  environmentKey: "\${TEST_FD_KEY}"
  featureKey: "checkout_v2"
toxiproxy:
  url: "http://localhost:8474"
  proxyName: "flagsmith"
probes:
  - path: "/api/checkout/status"
thresholds:
  maxP95LatencyMs: 2000
  maxTimeToKillSeconds: 30
`,
      'utf8',
    );

    const parsed = loadValidatedConfig(cfgPath);
    delete process.env['TEST_FD_KEY'];
    expect(parsed.flagsmith.environmentKey).toBe('env_key_from_test');
    expect(parsed.probes[0]?.path).toBe('/api/checkout/status');
  });

  it('writes html, json, and markdown via reportCommand and compares via compareCommand', async () => {
    const dir = makeTempDir();
    const baseReport: FlagdrillRunReport = {
      generatedAt: '2026-11-28T00:00:00.000Z',
      targetBaseUrl: 'http://localhost:4001',
      featureKey: 'checkout_v2',
      scorecard: { total: 1, passed: 0, failed: 1, errored: 0, skipped: 0, scorePercent: 0 },
      results: [
        {
          id: 'outage-runtime',
          status: 'FAIL',
          measurements: { durationMs: 1000, probeCount: 5, errorCount: 5 },
          evidence: [],
          remediationHint: 'Enable local evaluation.',
        },
      ],
    };
    const candReport: FlagdrillRunReport = {
      ...baseReport,
      targetBaseUrl: 'http://localhost:4002',
      scorecard: { total: 1, passed: 1, failed: 0, errored: 0, skipped: 0, scorePercent: 100 },
      results: [{ ...baseReport.results[0]!, status: 'PASS', measurements: { durationMs: 800, probeCount: 5, errorCount: 0 } }],
    };

    const baseJson = join(dir, 'base.json');
    const candJson = join(dir, 'cand.json');
    const outDir = join(dir, 'out');
    writeFileSync(baseJson, JSON.stringify(baseReport), 'utf8');
    writeFileSync(candJson, JSON.stringify(candReport), 'utf8');

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await reportCommand({ output: outDir, input: candJson, markdown: true });
    expect(readFileSync(join(outDir, 'report.md'), 'utf8')).toContain('100%');
    expect(readFileSync(join(outDir, 'report.html'), 'utf8')).toContain('<!DOCTYPE html>');

    await compareCommand(baseJson, candJson, { markdown: true, baseLabel: 'naive', candidateLabel: 'hardened' });
    const printed = logSpy.mock.calls.map((c) => String(c[0])).join('\n');
    expect(printed).toContain('naive vs hardened');
    expect(printed).toContain('+100%');

    // Verify regression detection flags PASS -> FAIL transitions
    expect(detectRegression(candReport, baseReport)).toEqual([
      'Score dropped from 100% to 0%',
      'outage-runtime regressed (PASS -> FAIL)',
    ]);
    expect(detectRegression(baseReport, candReport)).toEqual([]);
  });
});
