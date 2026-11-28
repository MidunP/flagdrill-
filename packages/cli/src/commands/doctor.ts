import { executeAllProbes, type FlagdrillConfig } from '@flagdrill/core';
import { ToxiproxyClient } from '@flagdrill/toxiproxy';
import { connectFlagsmithTarget, loadValidatedConfig } from '../utils/config-loader.js';

export async function doctorCommand(options: { config: string }): Promise<void> {
  console.log('\n━━━ FlagDrill Doctor ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  let failures = 0;
  let config: FlagdrillConfig;

  try {
    config = loadValidatedConfig(options.config);
    console.log(`✓ Config valid (${options.config}) — target ${config.target.baseUrl}, ${config.probes.length} probe(s)`);
  } catch (err: unknown) {
    console.error(`✗ Config check failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  try {
    const { targets } = await connectFlagsmithTarget(config);
    for (const target of targets) {
      console.log(
        `✓ Flagsmith Admin API (${config.flagsmith.apiUrl}) — feature '${target.featureKey}' (id=${target.featureId}, stateId=${target.featureStateId})`,
      );
    }
  } catch (err: unknown) {
    failures++;
    console.error(`✗ Flagsmith check failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  try {
    const toxi = new ToxiproxyClient({ baseUrl: config.toxiproxy.url });
    await toxi.version();
    const proxy = await toxi.getProxy(config.toxiproxy.proxyName);
    if (!proxy.enabled) {
      failures++;
      console.error(`✗ Toxiproxy proxy '${config.toxiproxy.proxyName}' exists but is disabled`);
    } else {
      console.log(`✓ Toxiproxy (${config.toxiproxy.url}) — proxy '${proxy.name}' -> ${proxy.upstream} (enabled)`);
    }
  } catch (err: unknown) {
    failures++;
    console.error(`✗ Toxiproxy check failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  const multi = await executeAllProbes(config.target.baseUrl, config.probes, 5000);
  for (const { probe, result } of multi.results) {
    if (result.ok) {
      console.log(
        `✓ Probe ${probe.method} ${probe.path} — HTTP ${result.status} (${result.latencyMs}ms, matched=${result.matchedExpectation})`,
      );
    } else {
      failures++;
      console.error(
        `✗ Probe ${probe.method} ${probe.path} — HTTP ${result.status} (${result.latencyMs}ms): ${result.error ?? `matched=${result.matchedExpectation}`}`,
      );
    }
  }

  if (!config.target.restartCommand) {
    console.log('ℹ Note: target.restartCommand not set (outage-startup drill will be skipped)');
  }

  console.log('');
  if (failures > 0) {
    console.error(`Doctor found ${failures} issue(s). Resolve them before running chaos drills.\n`);
    process.exit(1);
  }
  console.log('All systems ready for FlagDrill chaos testing.\n');
}
