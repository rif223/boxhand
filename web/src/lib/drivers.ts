// Drivers belong to boxes, not to environments: every box names its own (like a container's runtime in Docker).
// An environment only reports which drivers its daemon can use.
import type { DriverInfo, Env } from './api';

/** Most isolating first: the preselection when a box needs a driver. */
const order = ['gvisor', 'firecracker', 'dev'];

/** Drivers boxes can use in the environment, most isolating first. */
export function usableDrivers(e: Env | null | undefined): DriverInfo[] {
	const d = e?.daemon?.drivers ?? [];
	return d.filter((x) => x.available).sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
}

/** Preselected driver for a new box in the environment ('' if none is usable). */
export const firstDriver = (e: Env | null | undefined) => usableDrivers(e)[0]?.name ?? '';

/** Whether a driver isolates foreign code (all but dev). */
export const isolates = (driver: string | undefined) => !!driver && driver !== 'dev';
