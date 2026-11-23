// Live log console of one box, or of several boxes merged into one stream.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon, Box, Button, Group, Paper, Select, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { subscribe, type LogLine } from '../lib/api';
import { clock } from '../lib/format';
import { t } from '../lib/i18n';
import { useApp } from '../lib/state';
import { Icon } from './Icon';
import { Dot } from './ui';

const MAX = 5000; // lines kept in memory
const PAGE = 400; // lines in the DOM; scrolling up adds more
const FLUSH_MS = 80;
const LEVELS = ['debug', 'info', 'warn', 'error', 'stderr'] as const;
const levelColor: Record<string, string> = {
	debug: 'var(--mantine-color-dimmed)',
	info: 'var(--mantine-primary-color-filled)',
	warn: 'var(--mantine-color-orange-filled)',
	error: 'var(--mantine-color-red-filled)',
	stderr: 'var(--mantine-color-red-filled)'
};

// id: stable render key (seq is not unique across boxes).
type Row = LogLine & { id: number; time: number; key: string };

function hue(name: string) {
	let h = 0;
	for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
	return h % 360;
}

export function LogViewer({ box = '', boxes, scripts = [], height = 'calc(100vh - 16rem)', onClose }: { box?: string; boxes?: string[]; scripts?: string[]; height?: string; onClose?: () => void }) {
	const a = useApp();
	const multi = !!boxes;
	const [wrap, setWrap] = useState(true);
	const [lines, setLines] = useState<Row[]>([]);
	const [limit, setLimit] = useState(PAGE);
	const [heldCount, setHeldCount] = useState(0);
	const [script, setScript] = useState('');
	const [tail, setTail] = useState(a.settings.logTail);
	const [query, setQuery] = useState('');
	const [levels, setLevels] = useState<Record<string, boolean>>({ debug: true, info: true, warn: true, error: true, stderr: true, stdout: true });
	const [follow, setFollow] = useState(true);
	const [paused, setPaused] = useState(false);
	const [status, setStatus] = useState('connecting');
	const el = useRef<HTMLDivElement>(null);

	// Mutable buffers that do not need a render.
	const r = useRef({
		pending: [] as LogLine[],
		seen: new Set<string>(),
		active: null as Set<string> | null,
		nextId: 0,
		timer: undefined as ReturnType<typeof setTimeout> | undefined,
		lastSource: null as string | null,
		lines: [] as Row[],
		paused: false,
		follow: true,
		growing: false,
		scrollFix: 0
	});
	r.current.paused = paused;
	r.current.follow = follow;

	// Sorted, so a changed order of the same boxes does not reconnect.
	const boxNames = boxes ? [...boxes].sort().join('\n') : '';

	const setRows = (next: Row[]) => {
		r.current.lines = next;
		setLines(next);
	};
	const stickToEnd = () => {
		if (!r.current.follow) return;
		setLimit(PAGE);
		requestAnimationFrame(() => el.current?.scrollTo({ top: el.current.scrollHeight }));
	};

	function flush() {
		const s = r.current;
		s.timer = undefined;
		if (s.paused) {
			if (s.pending.length > MAX) s.pending = s.pending.slice(-MAX);
			setHeldCount(s.pending.length);
			return;
		}
		const batch = s.pending;
		s.pending = [];
		setHeldCount(0);
		const lines = s.lines;
		const full = lines.length >= MAX;
		const oldest = full ? lines[0].time : 0;
		const fresh: Row[] = [];
		for (const l of batch) {
			if (s.active && !s.active.has(l.box)) continue;
			const key = `${l.box}\0${l.script}\0${l.at}\0${l.seq}\0${l.msg}`;
			if (s.seen.has(key)) continue;
			const time = Date.parse(l.at);
			if (full && time < oldest) continue; // replayed history that would be cut off again
			s.seen.add(key);
			fresh.push({ ...l, id: s.nextId++, time, key });
		}
		if (fresh.length === 0) return;
		let next = lines.concat(fresh);
		for (let i = Math.max(lines.length, 1); i < next.length; i++) {
			if (next[i].time < next[i - 1].time) {
				next.sort((x, y) => x.time - y.time || x.id - y.id); // boxes arrive interleaved
				break;
			}
		}
		if (next.length > MAX) {
			next = next.slice(-MAX);
			s.seen = new Set(next.map((l) => l.key));
		}
		setRows(next);
		// While reading further up, keep the same rows in the DOM.
		if (s.follow) stickToEnd();
		else setLimit((n) => n + fresh.length);
	}

	useEffect(() => {
		const s = r.current;
		const names = boxNames ? boxNames.split('\n') : [];
		const q = new URLSearchParams({ tail: String(tail) });
		if (script && !multi) q.set('script', script);
		for (const b of names) q.append('box', b);
		const source = `${box}\n${script}\n${tail}`;
		s.active = multi ? new Set(names) : null;
		if (source !== s.lastSource) {
			s.lastSource = source;
			s.pending = [];
			s.seen = new Set();
			setRows([]);
			setHeldCount(0);
		} else if (s.active) {
			// Drops lines of boxes that were unticked; the stream replays the rest and duplicates are skipped.
			const on = s.active;
			s.pending = s.pending.filter((l) => on.has(l.box));
			if (!s.lines.every((l) => on.has(l.box))) {
				const kept = s.lines.filter((l) => on.has(l.box));
				s.seen = new Set(kept.map((l) => l.key));
				setRows(kept);
				stickToEnd();
			}
		}
		if (multi && names.length === 0) return;
		return subscribe<LogLine>(
			multi ? `/logs?${q}` : `/boxes/${encodeURIComponent(box)}/logs?${q}`,
			(l) => {
				s.pending.push(l);
				s.timer ??= setTimeout(flush, FLUSH_MS);
			},
			{ onStatus: setStatus, reconnect: true }
		);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [box, boxNames, script, tail, multi]);
	useEffect(() => () => clearTimeout(r.current.timer), []);

	function togglePause() {
		const next = !paused;
		setPaused(next);
		r.current.paused = next;
		if (!next && r.current.pending.length) {
			clearTimeout(r.current.timer);
			flush();
		}
	}

	const shown = useMemo(() => {
		const q = query.toLowerCase();
		return lines.filter((l) => (levels[l.level] ?? true) && (!q || l.msg.toLowerCase().includes(q)));
	}, [lines, levels, query]);
	const visible = shown.slice(-limit);

	// Keeps the reading position when older rows are added above.
	useLayoutEffect(() => {
		const s = r.current;
		if (s.scrollFix && el.current) {
			el.current.scrollTop += el.current.scrollHeight - s.scrollFix;
			s.scrollFix = 0;
			s.growing = false;
		}
	}, [limit]);

	function onScroll() {
		const e = el.current;
		if (!e) return;
		const f = e.scrollHeight - e.scrollTop - e.clientHeight < 40;
		if (f !== follow) setFollow(f);
		r.current.follow = f;
		if (e.scrollTop > 200 || limit >= shown.length || r.current.growing) return;
		r.current.growing = true;
		r.current.scrollFix = e.scrollHeight;
		setLimit((n) => n + PAGE);
	}

	function download() {
		const text = lines.map((l) => `${l.at}\t${l.box}\t${l.script}\t${l.level}\t${l.msg}`).join('\n');
		const link = document.createElement('a');
		link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
		link.download = `${multi ? 'boxes' : box}.log`;
		link.click();
		URL.revokeObjectURL(link.href);
	}

	const tails = [...new Set([100, 500, 2000, a.settings.logTail])].sort((x, y) => x - y);
	const statusText =
		status === 'live' ? (paused ? t('logs.paused', { n: heldCount }) : t('common.live')) : status === 'ended' ? t('common.ended') : status === 'reconnecting' ? t('common.reconnecting') : status;

	return (
		<Paper withBorder radius="md" h={height} style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }}>
			<Group gap="xs" px="sm" py={8} wrap="wrap" style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
				{onClose && !multi && (
					<Group gap={6}>
						<Dot tone={status === 'live' ? 'ok' : 'idle'} />
						<Text size="xs" fw={600} ff="monospace">
							{box}
						</Text>
					</Group>
				)}
				{!multi && (
					<Select
						size="xs"
						w={150}
						value={script}
						onChange={(v) => setScript(v ?? '')}
						allowDeselect={false}
						data={[{ value: '', label: t('logs.allScripts') }, ...scripts.map((s) => ({ value: s, label: s }))]}
						aria-label={t('logs.allScripts')}
					/>
				)}
				<Select
					size="xs"
					w={130}
					value={String(tail)}
					onChange={(v) => setTail(Number(v))}
					allowDeselect={false}
					data={tails.map((n) => ({ value: String(n), label: t('logs.last', { n }) }))}
					aria-label={t('logs.tailTitle')}
				/>
				<TextInput size="xs" w={200} placeholder={t('common.search')} leftSection={<Icon name="search" size={14} />} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
				<Group gap={4}>
					{LEVELS.map((lv) => (
						<UnstyledButton
							key={lv}
							onClick={() => setLevels((x) => ({ ...x, [lv]: !x[lv] }))}
							px={7}
							py={1}
							fz={11}
							fw={500}
							ff="monospace"
							style={{ border: '1px solid var(--mantine-color-default-border)', borderRadius: 6, color: levels[lv] ? levelColor[lv] : 'var(--mantine-color-dimmed)', opacity: levels[lv] ? 1 : 0.45 }}
						>
							{lv}
						</UnstyledButton>
					))}
				</Group>
				<Group gap={4} ml="auto">
					<Text size="xs" c="dimmed" mr={4}>
						{statusText}
					</Text>
					<Tooltip label={paused ? t('logs.resume') : t('logs.pause')}>
						<ActionIcon variant="default" aria-label={paused ? t('logs.resume') : t('logs.pause')} onClick={togglePause}>
							<Icon name={paused ? 'play' : 'pause'} size={14} />
						</ActionIcon>
					</Tooltip>
					<Tooltip label={t('logs.wrap')}>
						<ActionIcon variant={wrap ? 'light' : 'default'} aria-label={t('logs.wrap')} onClick={() => setWrap(!wrap)}>
							<Icon name="wrap" size={14} />
						</ActionIcon>
					</Tooltip>
					<Tooltip label={t('logs.download')}>
						<ActionIcon variant="default" aria-label={t('logs.download')} onClick={download}>
							<Icon name="down" size={14} />
						</ActionIcon>
					</Tooltip>
					{onClose && (
						<Tooltip label={t('boxes.closePanel')}>
							<ActionIcon variant="default" aria-label={t('boxes.closePanel')} onClick={onClose}>
								<Icon name="x" size={14} />
							</ActionIcon>
						</Tooltip>
					)}
				</Group>
			</Group>
			<Box ref={el} onScroll={onScroll} ff="monospace" fz={12} lh="20px" px="sm" py={6} style={{ flex: 1, overflow: 'auto', background: 'var(--bh-code-bg)' }}>
				{visible.length === 0 ? (
					<Text c="dimmed" ta="center" py="xl" size="sm">
						{t('logs.empty')}
					</Text>
				) : (
					visible.map((l) => (
						<div key={l.id} className="bh-log-row" style={{ display: 'flex', gap: 12 }}>
							<span style={{ color: 'var(--mantine-color-dimmed)', flexShrink: 0 }}>{clock(l.at)}</span>
							{multi && (
								<span title={l.box} style={{ width: 112, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: `hsl(${hue(l.box)} 45% 55%)` }}>
									{l.box}
								</span>
							)}
							<span title={l.script} style={{ width: 64, flexShrink: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--mantine-color-dimmed)' }}>
								{l.script}
							</span>
							<span style={{ width: 48, flexShrink: 0, color: levelColor[l.level] }}>{l.level}</span>
							<span style={wrap ? { whiteSpace: 'pre-wrap', wordBreak: 'break-all' } : { whiteSpace: 'pre' }}>{l.msg}</span>
						</div>
					))
				)}
			</Box>
			{!follow && (
				<Button
					size="xs"
					variant="default"
					leftSection={<Icon name="down" size={14} />}
					style={{ position: 'absolute', right: 24, bottom: 16, boxShadow: 'var(--mantine-shadow-md)' }}
					onClick={() => {
						setFollow(true);
						r.current.follow = true;
						stickToEnd();
					}}
				>
					{t('logs.toEnd')}
				</Button>
			)}
		</Paper>
	);
}
