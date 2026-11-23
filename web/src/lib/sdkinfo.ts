// Reads the output of "tsbox sdk info <name>" into fields, so the SDK page can show tables instead of console
// text. Lines it does not understand are kept; the page then falls back to the raw text.

export interface SdkMethod {
	name: string;
	rate: string;
	concurrent: string;
	params: string;
	result: string;
	timeout: string;
	right: string;
}
export interface SdkRight {
	name: string;
	type: string;
	required: boolean;
	repeatable: boolean;
	description: string;
}
export interface SdkSetting {
	name: string;
	type: string;
	default: string;
	description: string;
}
export interface SdkInfo {
	description: string;
	source: string;
	hash: string;
	provider: string;
	methods: SdkMethod[];
	rights: SdkRight[];
	settings: SdkSetting[];
	events: { name: string; description: string }[];
}

const methodRe = /^(\S+)\s+(\S+\/s \(burst \d+\)), (\d+) concurrent, parameters <= (\S+), result <= (\S+), (\S+?)(?:\s+right: (\S+))?$/;
const rightRe = /^(\S+)\s+\(([^)]*)\)\s*(.*)$/;
const settingRe = /^(\S+)\s+\(([^)=]*?)(?: = ([^)]*))?\)\s*(.*)$/;

/** null if the text does not look like "tsbox sdk info" output. */
export function parseSdkInfo(text: string): SdkInfo | null {
	const lines = text.replace(/\r/g, '').split('\n');
	const head = /^\S+ \S+ - (.*)$/.exec(lines[0] ?? '');
	const meta = /Source: (.*?)\s+sha256:(\S+)/.exec(lines[1] ?? '');
	if (!head || !meta) return null;
	const info: SdkInfo = { description: head[1], source: meta[1].trim(), hash: meta[2], provider: '', methods: [], rights: [], settings: [], events: [] };
	const prov = /^Provider: (.*)$/.exec(lines[2] ?? '');
	if (prov) info.provider = prov[1];
	let section = '';
	for (const raw of lines.slice(3)) {
		if (!raw.trim()) continue;
		if (!raw.startsWith('  ')) {
			section = raw.startsWith('Methods') ? 'm' : raw.startsWith('Rights') ? 'r' : raw.startsWith('Settings') ? 's' : raw.startsWith('Events') ? 'e' : '?';
			if (section === '?') return null;
			continue;
		}
		const line = raw.trim();
		let m: RegExpExecArray | null;
		if (section === 'm' && (m = methodRe.exec(line))) {
			info.methods.push({ name: m[1], rate: m[2], concurrent: m[3], params: m[4], result: m[5], timeout: m[6], right: m[7] ?? '' });
		} else if (section === 'r' && (m = rightRe.exec(line))) {
			const flags = m[2].split(',').map((f) => f.trim());
			info.rights.push({ name: m[1], type: flags[0], required: flags.includes('required'), repeatable: flags.includes('repeatable'), description: m[3] });
		} else if (section === 's' && (m = settingRe.exec(line))) {
			info.settings.push({ name: m[1], type: m[2].trim(), default: m[3] ?? '', description: m[4] });
		} else if (section === 'e') {
			const [name, ...rest] = line.split(/\s{2,}/);
			info.events.push({ name, description: rest.join(' ') });
		} else {
			return null;
		}
	}
	return info;
}
