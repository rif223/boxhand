// Host patterns for the http SDK, with the same rules as CheckHostPattern in tsbox.

/** Accepts a pasted URL too and returns the host pattern, or null if it is not valid. */
export function normalizeHost(raw: string): string | null {
	let v = raw.trim().toLowerCase();
	if (v.includes('://')) {
		try {
			v = new URL(v).host;
		} catch {
			return null;
		}
	}
	v = v.replace(/\/.*$/, '');
	const [host, port, ...rest] = v.split(':');
	const portOk = port === undefined || (/^\d+$/.test(port) && +port >= 1 && +port <= 65535);
	const name = host.replace(/^\*\./, '');
	const ok = !rest.length && portOk && name.length <= 253 && name.split('.').every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(l));
	return ok ? v : null;
}

/** The allowed hosts of a box as its status or specification reports them. */
export function httpHosts(sdks: { name: string; grants?: Record<string, string[]> }[] | undefined): string[] {
	return sdks?.find((s) => s.name === 'http')?.grants?.host ?? [];
}
