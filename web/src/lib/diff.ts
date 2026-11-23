// Small line diff for comparing versions of a project file.

export type DiffLine = { kind: 'same' | 'add' | 'del'; text: string };

const MAX_LINES = 2000;

/** Lines to get from `before` to `after`, or null if the files are too long to compare. */
export function diffLines(before: string, after: string): DiffLine[] | null {
	const a = before.replace(/\r\n/g, '\n').split('\n');
	const b = after.replace(/\r\n/g, '\n').split('\n');
	if (a.length > MAX_LINES || b.length > MAX_LINES) return null;

	const width = b.length + 1;
	const lcs = new Uint16Array((a.length + 1) * width);
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			lcs[i * width + j] = a[i] === b[j] ? lcs[(i + 1) * width + j + 1] + 1 : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
		}
	}

	const out: DiffLine[] = [];
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i] === b[j]) {
			out.push({ kind: 'same', text: a[i] });
			i++;
			j++;
		} else if (j < b.length && (i === a.length || lcs[i * width + j + 1] >= lcs[(i + 1) * width + j])) {
			out.push({ kind: 'add', text: b[j++] });
		} else {
			out.push({ kind: 'del', text: a[i++] });
		}
	}
	return out;
}
