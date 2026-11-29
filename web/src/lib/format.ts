import { i18n, t as tr } from './i18n';

export function bytes(n: number | undefined): string {
	if (!n || n <= 0) return '0 B';
	const u = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
	let i = 0;
	while (n >= 1024 && i < u.length - 1) {
		n /= 1024;
		i++;
	}
	return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`;
}

/** CPU usage as percent of one core. The daemon can briefly report negative values around (re)starts. */
export function cores(n: number | undefined): string {
	const v = Math.max(0, n ?? 0);
	if (v === 0) return '0 %';
	return `${(v * 100).toFixed(v < 0.1 ? 1 : 0)} %`;
}

export function validTime(t: string | undefined): t is string {
	return !!t && !t.startsWith('0001-');
}

export function since(t: string | undefined, now = Date.now()): string {
	if (!validTime(t)) return '–';
	const s = Math.max(0, Math.floor((now - new Date(t).getTime()) / 1000));
	if (s < 60) return `${s}s`;
	const m = Math.floor(s / 60);
	if (m < 60) return `${m}m ${s % 60}s`;
	const h = Math.floor(m / 60);
	if (h < 48) return `${h}h ${m % 60}m`;
	return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function clock(t: string | undefined): string {
	if (!validTime(t)) return '–';
	return new Date(t).toLocaleTimeString(i18n.tag, { hour12: false });
}

export function dateTime(t: string | undefined): string {
	if (!validTime(t)) return '–';
	return new Date(t).toLocaleString(i18n.tag, { hour12: false });
}

/** Tone of a box or script state for badges. */
/**
 * A problem is counted on top of running/stopped, because a box can run with a broken script.
 * Mirrors summarize in internal/api/dashboard.go.
 */
export function boxHasProblem(b: { state: string; scripts: { state: string; health?: { state: string } }[] }) {
	return ['failed', 'quarantined'].includes(b.state) || b.scripts.some((s) => s.state === 'broken' || s.state === 'backoff' || s.health?.state === 'unhealthy');
}

/** Severity of a health state of tsbox. */
export function healthTone(state: string | undefined): 'ok' | 'warn' | 'bad' | 'idle' | 'busy' {
	switch (state) {
		case 'healthy':
			return 'ok';
		case 'starting':
			return 'busy';
		case 'unhealthy':
			return 'bad';
		default:
			return 'idle';
	}
}

export function stateTone(state: string): 'ok' | 'warn' | 'bad' | 'idle' | 'busy' {
	switch (state) {
		case 'running':
		case 'ready':
			return 'ok';
		case 'starting':
		case 'stopping':
		case 'pending':
			return 'busy';
		case 'backoff':
			return 'warn';
		case 'failed':
		case 'quarantined':
		case 'broken':
			return 'bad';
		default:
			return 'idle';
	}
}

const normalExit = ['exit', 'stopped', 'box_shutdown'];

export function isFailure(reason: string | undefined): boolean {
	return !!reason && !normalExit.includes(reason);
}

/** Severity of an event kind. */
export function eventTone(kind: string, reason?: string): 'ok' | 'warn' | 'bad' | 'idle' {
	switch (kind) {
		case 'oom':
		case 'violation':
		case 'integrity_failed':
		case 'circuit_open':
		case 'box_quarantined':
		case 'script_unhealthy':
			return 'bad';
		case 'restart_scheduled':
			return 'warn';
		case 'script_exited':
		case 'box_exited':
			return isFailure(reason) ? 'bad' : 'idle';
		case 'box_started':
		case 'script_started':
		case 'script_ready':
		case 'script_healthy':
		case 'box_created':
		case 'box_updated':
			return 'ok';
		default:
			return 'idle';
	}
}

/** Relative time in the future ("in 3h 5m") or past ("5m ago"). */
export function relative(t: string | undefined, now = Date.now()): string {
	if (!validTime(t)) return '–';
	const ms = new Date(t).getTime() - now;
	const abs = Math.abs(ms);
	const s = Math.floor(abs / 1000);
	const m = Math.floor(s / 60);
	const h = Math.floor(m / 60);
	const d = Math.floor(h / 24);
	const text = d >= 2 ? `${d}d` : h >= 1 ? `${h}h ${m % 60}m` : m >= 1 ? `${m}m` : `${s}s`;
	return ms >= 0 ? tr('time.in', { t: text }) : tr('time.ago', { t: text });
}

/** Human-readable description of common cron expressions; anything else is returned as is. */
export function describeCron(expr: string): string {
	const e = expr.trim();
	const macros: Record<string, string> = { '@hourly': '0 * * * *', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@weekly': '0 0 * * 0', '@monthly': '0 0 1 * *' };
	const f = (macros[e] ?? e).split(/\s+/);
	if (f.length !== 5) return e;
	const [mi, ho, dom, mon, dow] = f;
	const num = (x: string) => /^\d+$/.test(x);
	const time = num(mi) && num(ho) ? `${ho.padStart(2, '0')}:${mi.padStart(2, '0')}` : '';
	if (mon !== '*') return e;
	if (f.every((x) => x === '*')) return tr('cron.everyMinute');
	const step = /^\*\/(\d+)$/.exec(mi);
	if (step && ho === '*' && dom === '*' && dow === '*') return tr('cron.everyN', { n: step[1] });
	if (num(mi) && ho === '*' && dom === '*' && dow === '*') return tr('cron.hourlyAt', { m: mi.padStart(2, '0') });
	if (!time) return e;
	if (dom === '*' && dow === '*') return tr('cron.dailyAt', { time });
	if (dom === '*' && dow === '1-5') return tr('cron.weekdaysAt', { time });
	if (dom === '*' && /^[0-7]$/.test(dow)) {
		const day = new Date(2026, 10, 15 + (Number(dow) % 7)).toLocaleDateString(i18n.tag, { weekday: 'long' });
		return tr('cron.weeklyAt', { day, time });
	}
	if (num(dom) && dow === '*') return tr('cron.monthlyAt', { d: dom, time });
	return e;
}
