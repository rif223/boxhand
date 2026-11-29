// Which tsbox.json a box comes from. Mirrors belongsTo in internal/api/api.go.
import type { Project } from './api';

function normDir(d: string, os?: string) {
	const n = d.replace(/\\/g, '/').replace(/\/+$/, '');
	return os === 'windows' || os === 'darwin' ? n.toLowerCase() : n;
}

export function belongsTo(labels: Record<string, string> | undefined, p: Project, os?: string) {
	const d = labels?.['tsbox.project-dir'];
	if (d) return normDir(d, os) === normDir(p.dir, os);
	return labels?.['tsbox.project'] === p.name;
}

/** Script name -> entry file of a box, read from the tsbox.json content (paths relative to the project folder). */
export function scriptFiles(content: string | undefined, boxKey: string | undefined): Record<string, string> {
	if (!content || !boxKey) return {};
	try {
		const j = JSON.parse(content) as { boxes?: Record<string, { scripts?: Record<string, { entry?: string }> }> };
		const out: Record<string, string> = {};
		for (const [name, s] of Object.entries(j.boxes?.[boxKey]?.scripts ?? {})) {
			const f = (s.entry ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
			if (f) out[name] = f;
		}
		return out;
	} catch {
		return {};
	}
}

/** The folder of a box in its project: the common directory of its entry files ("" = the project folder). Like
 *  a service of docker compose, every box should have its own folder (web/main.ts, web/lib/…). */
export function boxFolder(entries: string[]): string {
	const dirs = entries.map((e) => e.split('/').slice(0, -1));
	if (!dirs.length) return '';
	let common = dirs[0];
	for (const d of dirs.slice(1)) {
		let i = 0;
		while (i < common.length && i < d.length && common[i] === d[i]) i++;
		common = common.slice(0, i);
	}
	return common.join('/');
}
