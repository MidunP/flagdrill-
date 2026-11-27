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

// ─── run ─────────────────────────────────────────────────────────────────────
program
  .command('run')
  .description('Run drills against the target app')
  .option('-d, --drill <id>', 'Run a single drill by ID')
  .option('--json', 'Output results as JSON instead of a table', false)
  .option(
    '-c, --config <path>',
    'Path to config file',
    'flagdrill.config.yml',
  )
  .action((opts: { drill?: string; json: boolean; config: string }) => {
    runCommand(opts).catch(die);
  });

// ─── report ──────────────────────────────────────────────────────────────────
program
  .command('report')
  .description('Generate report.html and report.json from the last run')
  .option('-o, --output <dir>', 'Output directory', '.')
  .option('-i, --input <path>', 'Path to last-run JSON file', '.flagdrill/last-run.json')
  .action((opts: { output: string; input: string }) => {
    reportCommand(opts).catch(die);
  });

program.parse(process.argv);

function die(err: unknown): void {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
}
