import type { Drill } from '@flagdrill/core';
import { OutageRuntimeDrill } from './outage-runtime.js';
import { SlowApiDrill } from './slow-api.js';
import { KillSwitchDrill } from './kill-switch.js';

export { OutageRuntimeDrill, SlowApiDrill, KillSwitchDrill };

export const allDrills: Drill[] = [
  new OutageRuntimeDrill(),
  new SlowApiDrill(),
  new KillSwitchDrill(),
];

export function getDrillById(id: string): Drill | undefined {
  return allDrills.find((d) => d.id === id);
}
