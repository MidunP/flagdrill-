#!/usr/bin/env node
/**
 * FlagDrill CLI entry point.
 * Run during development: pnpm flagdrill <command>
 * Built binary:          flagdrill <command>
 */
import 'dotenv/config';
import { Command } from 'commander';
import { initCommand } from './commands/init.js';
import { seedCommand } from './commands/seed.js';
import { runCommand } from './commands/run.js';
import { reportCommand } from './commands/report.js';
import { listCommand } from './commands/list.js';
import { doctorCommand } from './commands/doctor.js';
import { compareCommand } from './commands/compare.js';
import { recoverCommand } from './commands/recover.js';

const program = new Command();

program
  .name('flagdrill')
  .description(
    'Run fire drills against any app that uses Flagsmith.\n' +
    'Deliberately breaks flag delivery and reports whether your app survives.',
  )
  .version('0.1.0');

// ─── init ────────────────────────────────────────────────────────────────────
program
  .command('init')
  .description('Write a commented sample flagdrill.config.yml to the current directory')
  .option('--force', 'Overwrite existing config', false)
  .action((opts: { force: boolean }) => {
    initCommand(opts).catch(die);
  });

// ─── seed ────────────────────────────────────────────────────────────────────
program
  .command('seed')
  .description(
    'Create the Flagsmith project, environment, flags, and SDK key.\n' +
    'Also creates the Toxiproxy proxy. Safe to run multiple times.',
  )
  .action(() => {
    seedCommand().catch(die);
  });

// ─── list ────────────────────────────────────────────────────────────────────
program
  .command('list')
  .description('List all built-in chaos drills')
  .action(() => {
    listCommand().catch(die);
  });

// ─── doctor ──────────────────────────────────────────────────────────────────
program
  .command('doctor')
  .description('Verify config, Flagsmith Admin API, Toxiproxy, and baseline probe health')
  .option('-c, --config <path>', 'Path to config file', 'flagdrill.config.yml')
  .action((opts: { config: string }) => {
    doctorCommand(opts).catch(die);
  });

// ─── run ─────────────────────────────────────────────────────────────────────
program
  .command('run')
  .description('Run drills against the target app')
  .option('-d, --drill <ids>', 'Run one or more drills by ID (comma-separated)')
  .option('--json', 'Output results as JSON instead of a table', false)
  .option(
    '-c, --config <path>',
    'Path to config file',
    'flagdrill.config.yml',
  )
  .option('-o, --output <path>', 'Path to save JSON run report', '.flagdrill/last-run.json')
  .option('--allow-destructive', 'Allow destructive drills (such as flag deletion) to execute', false)
  .action((opts: { drill?: string; json: boolean; config: string; output?: string; allowDestructive?: boolean }) => {
    runCommand(opts).catch(die);
  });

// ─── recover ─────────────────────────────────────────────────────────────────
program
  .command('recover')
  .description('Restore infrastructure, Toxiproxy, and Flagsmith flags from an interrupted drill')
  .option('-c, --config <path>', 'Path to config file', 'flagdrill.config.yml')
  .action((opts: { config: string }) => {
    recoverCommand(opts).catch(die);
  });

// ─── report ──────────────────────────────────────────────────────────────────
program
  .command('report')
  .description('Generate report.html and report.json (and optional Markdown) from the last run')
  .option('-o, --output <dir>', 'Output directory', '.')
  .option('-i, --input <path>', 'Path to last-run JSON file', '.flagdrill/last-run.json')
  .option('--markdown', 'Also write report.md summary', false)
  .action((opts: { output: string; input: string; markdown: boolean }) => {
    reportCommand(opts).catch(die);
  });

// ─── compare ─────────────────────────────────────────────────────────────────
program
  .command('compare <baseline> <candidate>')
  .description('Compare two FlagDrill JSON reports (e.g. naive vs hardened or main vs PR)')
  .option('--markdown', 'Output GitHub-flavored Markdown comparison', false)
  .option('--fail-on-regression', 'Exit with code 1 if score drops or any passing drill fails', false)
  .option('--base-label <label>', 'Display label for baseline report')
  .option('--candidate-label <label>', 'Display label for candidate report')
  .action(
    (
      baseline: string,
      candidate: string,
      opts: {
        markdown: boolean;
        failOnRegression?: boolean;
        baseLabel?: string;
        candidateLabel?: string;
      },
    ) => {
      compareCommand(baseline, candidate, opts).catch(die);
    },
  );

program.parse(process.argv);

function die(err: unknown): void {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
}
