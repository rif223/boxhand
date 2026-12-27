// JavaScript runtimes of boxes (tsbox 0.10+). The operator of a daemon allows them; a box without a choice of its
// own gets the default.
import type { Env, RuntimeInfo } from './api';

/** Runtimes boxes may choose in the environment; empty if there is no choice (one runtime, or an older daemon). */
export function choosableRuntimes(e: Env | null | undefined): RuntimeInfo[] {
	const r = (e?.daemon?.runtimes ?? []).filter((x) => x.installed && x.allowed);
	return r.length > 1 ? r : [];
}

/** Name of the runtime of boxes that choose none ('' if unknown). */
export const defaultRuntime = (e: Env | null | undefined) => e?.daemon?.runtimes?.find((x) => x.default)?.name ?? '';
