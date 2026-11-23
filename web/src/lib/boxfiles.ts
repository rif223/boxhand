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
