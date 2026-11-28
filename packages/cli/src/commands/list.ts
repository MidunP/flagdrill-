import { allDrills } from '@flagdrill/drills';

export async function listCommand(): Promise<void> {
  console.log('\n━━━ Available FlagDrill Chaos Drills ━━━━━━━━━━━━━━━━━━━━\n');
  for (const drill of allDrills) {
    console.log(`  ${drill.id.padEnd(18)} ${drill.description}`);
  }
  console.log(`\nRun a specific drill: flagdrill run -d <id> (comma-separated supported)\n`);
}
