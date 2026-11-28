import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  renderHtmlReport,
  renderJsonReport,
  renderMarkdownSummary,
  type FlagdrillRunReport,
} from '@flagdrill/report';

export async function reportCommand(options: {
  output: string;
  input?: string;
  markdown?: boolean;
}): Promise<void> {
  const inputPath = resolve(options.input ?? '.flagdrill/last-run.json');
  if (!existsSync(inputPath)) {
    console.error(`No previous drill run found at ${inputPath}`);
    console.error(`Run 'flagdrill run' first before generating a report.`);
    process.exit(2);
  }

  let runReport: FlagdrillRunReport;
  try {
    runReport = JSON.parse(readFileSync(inputPath, 'utf8')) as FlagdrillRunReport;
  } catch (err: unknown) {
    console.error(`Failed to read run data from ${inputPath}:`, err);
    process.exit(2);
  }

  const outDir = resolve(options.output);
  mkdirSync(outDir, { recursive: true });

  const htmlPath = join(outDir, 'report.html');
  const jsonPath = join(outDir, 'report.json');

  writeFileSync(htmlPath, renderHtmlReport(runReport), 'utf8');
  writeFileSync(jsonPath, renderJsonReport(runReport), 'utf8');

  console.log(`✓ Written: ${htmlPath}`);
  console.log(`✓ Written: ${jsonPath}`);

  if (options.markdown) {
    const mdPath = join(outDir, 'report.md');
    writeFileSync(mdPath, renderMarkdownSummary(runReport), 'utf8');
    console.log(`✓ Written: ${mdPath}`);
  }
  console.log(
    `  Score: ${runReport.scorecard.scorePercent}% (${runReport.scorecard.passed}/${runReport.scorecard.passed + runReport.scorecard.failed + runReport.scorecard.errored} passed, ${runReport.scorecard.skipped} skipped)`,
  );
}
