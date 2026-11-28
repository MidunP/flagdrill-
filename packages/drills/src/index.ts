import type { Drill } from '@flagdrill/core';
import { OutageRuntimeDrill } from './outage-runtime.js';
import { SlowApiDrill } from './slow-api.js';
import { HungConnectionDrill } from './hung-connection.js';
import { KillSwitchDrill } from './kill-switch.js';
import { OutageStartupDrill } from './outage-startup.js';
import { BadConfigDrill } from './bad-config.js';
import { FlagMissingDrill } from './flag-missing.js';

export {
  OutageRuntimeDrill,
  SlowApiDrill,
  HungConnectionDrill,
  KillSwitchDrill,
  OutageStartupDrill,
  BadConfigDrill,
  FlagMissingDrill,
};

export const allDrills: Drill[] = [
  new OutageRuntimeDrill(),
  new SlowApiDrill(),
  new HungConnectionDrill(),
  new KillSwitchDrill(),
  new OutageStartupDrill(),
  new BadConfigDrill(),
  new FlagMissingDrill(),
];

export function getDrillById(id: string): Drill | undefined {
  return allDrills.find((d) => d.id === id);
}
