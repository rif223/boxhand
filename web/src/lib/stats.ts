// Live stats for the boxes of the current environment, with a short history per box (for sparklines).
import { useEffect, useRef, useState } from 'react';
import { subscribe, type StatsEntry } from './api';

const HISTORY = 60;

export interface Live {
	latest: Record<string, StatsEntry>;
	history: Record<string, { cpu: number[]; mem: number[] }>;
	status: string;
}

export function useLiveStats(box = '', enabled = true): Live {
	const [live, setLive] = useState<Live>({ latest: {}, history: {}, status: 'connecting' });
	useEffect(() => {
		if (!enabled) return;
		const history: Live['history'] = {};
		const q = box ? `?box=${encodeURIComponent(box)}` : '';
		return subscribe<StatsEntry[]>(
			`/stats${q}`,
			(entries) => {
				const next: Record<string, StatsEntry> = {};
				for (const e of entries ?? []) {
					// The daemon can briefly report negative values around (re)starts.
					e.stats.cpuCores = Math.max(0, e.stats.cpuCores);
					e.stats.memory = Math.max(0, e.stats.memory);
					for (const s of e.stats.scripts ?? []) s.cpuCores = Math.max(0, s.cpuCores);
					next[e.box] = e;
					const h = (history[e.box] ??= { cpu: [], mem: [] });
					h.cpu = [...h.cpu, e.stats.cpuCores].slice(-HISTORY);
					h.mem = [...h.mem, e.stats.memory].slice(-HISTORY);
				}
				setLive((l) => ({ ...l, latest: next, history: { ...history } }));
			},
			{ onStatus: (s) => setLive((l) => ({ ...l, status: s })) }
		);
	}, [box, enabled]);
	return live;
}

/** Re-renders every `ms` and returns the current time. */
export function useNow(ms = 1000) {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), ms);
		return () => clearInterval(id);
	}, [ms]);
	return now;
}

/** Calls fn now and every `ms` while mounted (and again when deps change). */
export function usePoll(fn: () => void, ms: number, deps: unknown[] = []) {
	const ref = useRef(fn);
	ref.current = fn;
	useEffect(() => {
		ref.current();
		const id = setInterval(() => ref.current(), ms);
		return () => clearInterval(id);
	}, [ms, ...deps]);
}
