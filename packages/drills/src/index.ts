import type { Drill } from '@flagdrill/core';
import { OutageRuntimeDrill } from './outage-runtime.js';

export { OutageRuntimeDrill };

export const allDrills: Drill[] = [
  new OutageRuntimeDrill(),
];

export function getDrillById(id: string): Drill | undefined {
  return allDrills.find((d) => d.id === id);
}
