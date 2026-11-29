// One place for "what happened": daemon events of the current environment and actions taken through Boxhand.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Anchor, Box, Button, Checkbox, Group, Paper, Select, Table, Tabs, Text, TextInput } from '@mantine/core';
import { api, ApiError, subscribe, type ActivityEntry, type TsboxEvent } from '../lib/api';
import { app, eventPath, useApp } from '../lib/state';
import { dateTime, eventTone } from '../lib/format';
import { t, tx, txDetail } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { Act, Loading, PageHeader, ToneBadge, toneVar } from '../components/ui';

const PAGE = 200; // rows in the DOM; "show more" adds the next ones

function ShowMore({ shown, limit, onMore }: { shown: number; limit: number; onMore: () => void }) {
	if (shown <= limit) return null;
	return (
		<Box p="xs" ta="center" style={{ borderTop: '1px solid var(--mantine-color-default-border)' }}>
			<Button size="compact-sm" variant="default" onClick={onMore}>
				{t('common.showMore', { n: Math.min(PAGE, shown - limit), rest: shown - limit })}
			</Button>
		</Box>
	);
}

const eventIcon = (k: string) =>
	k === 'box_updated' ? 'pencil' : k === 'script_healthy' || k === 'script_unhealthy' ? 'heartbeat' : k === 'script_message' ? 'send' : k.includes('started') || k === 'script_ready' || k === 'box_created' ? 'play' : k.includes('restart') ? 'restart' : k.includes('exited') || k.includes('stopped') ? 'stop' : k.includes('removed') ? 'trash' : 'alert';

function EventFeed({ onStatus }: { onStatus: (live: boolean) => void }) {
	const a = useApp();
	const MAX = 2000;
	type Row = TsboxEvent & { id: number };
	const [events, setEvents] = useState<Row[]>([]);
	const [limit, setLimit] = useState(PAGE);
	const [query, setQuery] = useState('');
	const [kind, setKind] = useState('');
	const [onlyProblems, setOnlyProblems] = useState(false);
	const buf = useRef({ pending: [] as TsboxEvent[], timer: undefined as ReturnType<typeof setTimeout> | undefined, nextId: 0 });

	useEffect(() => {
		if (!a.daemonUp) return;
		const b = buf.current;
		setEvents([]);
		// Merges what arrived since the last time, newest first. The stream can deliver 1000 events at once.
		const flush = () => {
			b.timer = undefined;
			const fresh: Row[] = [];
			for (let i = b.pending.length - 1; i >= 0; i--) fresh.push({ ...b.pending[i], id: b.nextId++ });
			b.pending = [];
			setEvents((ev) => fresh.concat(ev).slice(0, MAX));
		};
		// The daemon keeps the last 1000 events and then streams new ones.
		const ev = eventPath('168h');
		const unsub = subscribe<TsboxEvent>(
			ev.path,
			(e) => {
				if (!ev.accept(e)) return;
				b.pending.push(e);
				b.timer ??= setTimeout(flush, 150);
			},
			{ onStatus: (s) => onStatus(s === 'live'), reconnect: true }
		);
		return () => {
			clearTimeout(b.timer);
			b.timer = undefined;
			b.pending = [];
			unsub();
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [a.daemonUp]);
	useEffect(() => setLimit(PAGE), [query, kind, onlyProblems]);

	const kinds = useMemo(() => [...new Set(events.map((e) => e.kind))].sort(), [events]);
	const q = query.toLowerCase();
	const shown = events.filter((e) => (!q || e.box.toLowerCase().includes(q) || (e.script ?? '').toLowerCase().includes(q)) && (!kind || e.kind === kind) && (!onlyProblems || ['bad', 'warn'].includes(eventTone(e.kind, e.exit?.reason))));

	return (
		<Box className="bh-col">
			<Group gap="sm" mb="sm">
				<TextInput w={240} placeholder={t('common.filter')} leftSection={<Icon name="search" size={14} />} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
				<Select w={220} allowDeselect={false} value={kind} onChange={(v) => setKind(v ?? '')} data={[{ value: '', label: t('events.allKinds') }, ...kinds.map((k) => ({ value: k, label: tx('event', k) }))]} />
				<Checkbox size="xs" label={t('events.onlyProblems')} checked={onlyProblems} onChange={(e) => setOnlyProblems(e.currentTarget.checked)} />
				<Group gap={4} ml="auto">
					<Text size="11px" c="dimmed" ff="monospace">
						{t('events.count', { shown: shown.length, total: events.length })}
					</Text>
					<Act icon="x" label={t('events.clear')} onClick={() => (setEvents([]), setLimit(PAGE))} />
				</Group>
			</Group>
			<Paper withBorder radius="md" className="bh-fill bh-cq">
				{shown.length === 0 ? (
					<Text c="dimmed" ta="center" p="xl" size="sm">
						{events.length ? t('common.noMatch') : t('events.empty')}
					</Text>
				) : (
					<>
						<Table className="bh-table bh-t-ev" verticalSpacing={6} highlightOnHover>
							<Table.Thead>
								<Table.Tr>
									<Table.Th>{t('act.col.time')}</Table.Th>
									<Table.Th>{t('act.col.action')}</Table.Th>
									<Table.Th>{t('boxes.col.box')}</Table.Th>
									<Table.Th>{t('box.col.script')}</Table.Th>
									<Table.Th>{t('act.col.result')}</Table.Th>
								</Table.Tr>
							</Table.Thead>
							<Table.Tbody>
								{shown.slice(0, limit).map((e) => {
									const tone = eventTone(e.kind, e.exit?.reason);
									return (
										<Table.Tr key={e.id}>
											<Table.Td>
												<Text size="11px" c="dimmed" ff="monospace">
													{dateTime(e.at)}
												</Text>
											</Table.Td>
											<Table.Td>
												<Group gap={8} wrap="nowrap">
													<Box style={{ display: 'flex', padding: 3, borderRadius: 6, color: toneVar(tone), background: `color-mix(in srgb, ${toneVar(tone)} 14%, transparent)` }}>
														<Icon name={eventIcon(e.kind)} size={12} />
													</Box>
													<Text size="sm">{tx('event', e.kind)}</Text>
												</Group>
											</Table.Td>
											<Table.Td>
												<Anchor component={Link} to={`/projects?box=${encodeURIComponent(e.box)}`} size="xs" ff="monospace">
													{e.box}
												</Anchor>
											</Table.Td>
											<Table.Td>
												<Text size="xs" c="dimmed" ff="monospace">
													{e.script ?? '–'}
												</Text>
											</Table.Td>
											<Table.Td>
												<Text size="xs" truncate maw={420}>
													{e.exit && (
														<Text span inherit c={tone === 'bad' ? toneVar('bad') : undefined}>
															{tx('reason', e.exit.reason)}
															{e.exit.code ? ` (${e.exit.code})` : ''}{' '}
														</Text>
													)}
													{(e.detail || e.exit?.detail) && (
														<Text span inherit c="dimmed" ff="monospace">
															{txDetail(e.detail || e.exit?.detail || '')}
														</Text>
													)}
													{!e.exit && !e.detail && (
														<Text span inherit c="dimmed">
															–
														</Text>
													)}
												</Text>
											</Table.Td>
										</Table.Tr>
									);
								})}
							</Table.Tbody>
						</Table>
						<ShowMore shown={shown.length} limit={limit} onMore={() => setLimit(limit + PAGE)} />
					</>
				)}
			</Paper>
		</Box>
	);
}

const actionIcon = (a: string) =>
	a.endsWith('.start') || a.endsWith('.up') || a === 'box.run'
		? 'play'
		: a.endsWith('.stop') || a.endsWith('.down')
			? 'stop'
			: a.endsWith('.restart')
				? 'restart'
				: a.endsWith('.remove')
					? 'trash'
					: a.startsWith('file.')
						? 'save'
						: 'pencil';

function ActionLog() {
	const a = useApp();
	type Row = ActivityEntry & { uid: string };
	const [entries, setEntries] = useState<Row[]>([]);
	const [limit, setLimit] = useState(PAGE);
	const [loaded, setLoaded] = useState(false);
	const [query, setQuery] = useState('');
	const [onlyFailed, setOnlyFailed] = useState(false);
	const [source, setSource] = useState('');
	const last = useRef<Row[]>([]);

	async function load() {
		try {
			const data = await api.activity(1000);
			const prev = last.current;
			// Nothing new: keep the rows instead of rebuilding them on every poll.
			const same = data.length === prev.length && data[0]?.at === prev[0]?.at && data.at(-1)?.at === prev.at(-1)?.at;
			if (!same) {
				// Counted from the oldest entry, so a row keeps its key when newer ones arrive.
				const seen = new Map<string, number>();
				const rows = new Array<Row>(data.length);
				for (let i = data.length - 1; i >= 0; i--) {
					const e = data[i];
					const base = `${e.at}|${e.action}|${e.target ?? ''}`;
					const n = seen.get(base) ?? 0;
					seen.set(base, n + 1);
					rows[i] = { ...e, uid: `${base}|${n}` };
				}
				last.current = rows;
				setEntries(rows);
			}
		} catch (e) {
			if (e instanceof ApiError) app.toast(e.message, 'bad');
		}
		setLoaded(true);
	}
	useEffect(() => {
		load();
		const id = setInterval(load, a.refreshMs);
		return () => clearInterval(id);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [a.refreshMs]);
	useEffect(() => setLimit(PAGE), [query, onlyFailed, source]);

	const envName = (id?: string) => (id ? (app.envs.find((e) => e.id === id)?.name ?? id) : '–');
	const q = query.toLowerCase();
	const shown = entries.filter((e) => {
		if (onlyFailed && e.ok) return false;
		if (source && e.source !== source) return false;
		if (!q) return true;
		return [e.action, tx('action', e.action), e.target ?? '', e.detail ?? '', e.user ?? '', envName(e.env)].some((x) => x.toLowerCase().includes(q));
	});

	return (
		<Box className="bh-col">
			<Group gap="sm" mb="sm">
				<TextInput w={240} placeholder={t('common.search')} leftSection={<Icon name="search" size={14} />} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
				<Select
					w={200}
					allowDeselect={false}
					value={source}
					onChange={(v) => setSource(v ?? '')}
					data={[
						{ value: '', label: `${t('act.col.source')}: ${t('dash.all')}` },
						{ value: 'ui', label: t('act.source.ui') },
						{ value: 'schedule', label: t('act.source.schedule') }
					]}
				/>
				<Checkbox size="xs" label={t('act.onlyFailed')} checked={onlyFailed} onChange={(e) => setOnlyFailed(e.currentTarget.checked)} />
				<Text size="11px" c="dimmed" ff="monospace" ml="auto">
					{shown.length}
				</Text>
			</Group>
			<Paper withBorder radius="md" className="bh-fill bh-cq">
				{!loaded ? (
					<Loading />
				) : shown.length === 0 ? (
					<Text c="dimmed" ta="center" p="xl" size="sm">
						{entries.length ? t('common.noMatch') : t('act.empty')}
					</Text>
				) : (
					<>
						<Table className="bh-table bh-t-act" verticalSpacing={6} highlightOnHover>
							<Table.Thead>
								<Table.Tr>
									<Table.Th>{t('act.col.time')}</Table.Th>
									<Table.Th>{t('act.col.action')}</Table.Th>
									<Table.Th>{t('act.col.target')}</Table.Th>
									<Table.Th>{t('act.col.env')}</Table.Th>
									<Table.Th>{t('act.col.user')}</Table.Th>
									<Table.Th>{t('act.col.source')}</Table.Th>
									<Table.Th>{t('act.col.result')}</Table.Th>
								</Table.Tr>
							</Table.Thead>
							<Table.Tbody>
								{shown.slice(0, limit).map((e) => (
									<Table.Tr key={e.uid}>
										<Table.Td>
											<Text size="xs" c="dimmed">
												{dateTime(e.at)}
											</Text>
										</Table.Td>
										<Table.Td>
											<Group gap={6} wrap="nowrap">
												<Box c="dimmed" style={{ display: 'flex' }}>
													<Icon name={actionIcon(e.action)} size={14} />
												</Box>
												<Text size="sm">{tx('action', e.action)}</Text>
											</Group>
										</Table.Td>
										<Table.Td>
											<Text size="xs" ff="monospace" truncate maw={320} title={e.target}>
												{e.target || '–'}
											</Text>
										</Table.Td>
										<Table.Td>
											<Text size="xs">{envName(e.env)}</Text>
										</Table.Td>
										<Table.Td>
											<Text size="xs">{e.user || '–'}</Text>
										</Table.Td>
										<Table.Td>
											<Group gap={4} wrap="nowrap">
												<ToneBadge tone={e.source === 'schedule' ? 'busy' : 'idle'}>{t(e.source === 'schedule' ? 'act.source.schedule' : 'act.source.ui')}</ToneBadge>
												{e.remote && e.source === 'ui' && (
													<Text size="11px" c="dimmed" ff="monospace">
														{e.remote}
													</Text>
												)}
											</Group>
										</Table.Td>
										<Table.Td>
											<Text size="xs">
												<Text span inherit c={toneVar(e.ok ? 'ok' : 'bad')}>
													{e.ok ? t('act.ok') : t('act.failed')}
												</Text>
												{e.duration && (
													<Text span inherit c="dimmed">
														{' '}
														· {e.duration}
													</Text>
												)}
											</Text>
											{e.detail && (
												<Text size="xs" c="dimmed" truncate maw={380} title={e.detail}>
													{e.detail}
												</Text>
											)}
										</Table.Td>
									</Table.Tr>
								))}
							</Table.Tbody>
						</Table>
						<ShowMore shown={shown.length} limit={limit} onMore={() => setLimit(limit + PAGE)} />
					</>
				)}
			</Paper>
		</Box>
	);
}

export function Activity() {
	const a = useApp();
	const [params, setParams] = useSearchParams();
	const tab = params.get('tab') === 'actions' ? 'actions' : 'events';
	const [live, setLive] = useState(false);
	return (
		<Box className="bh-page">
			<PageHeader icon="activity" title={t('nav.activity')} live={tab === 'events' ? live : undefined} />
			<Tabs value={tab} onChange={(v) => setParams({ tab: v ?? 'events' }, { replace: true })} keepMounted={false} className="bh-fill bh-cq" style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
				<Tabs.List mb="md">
					<Tabs.Tab value="events" leftSection={<Icon name="activity" size={14} />}>
						{t('act.tab.events')}
					</Tabs.Tab>
					<Tabs.Tab value="actions" leftSection={<Icon name="list" size={14} />}>
						{t('act.tab.actions')}
					</Tabs.Tab>
				</Tabs.List>
				<Tabs.Panel value="events" className="bh-col">
					{a.daemonUp ? (
						<EventFeed onStatus={setLive} />
					) : (
						<Paper withBorder radius="md" p="xl">
							<Text c="dimmed" ta="center">
								{t('env.noDaemonTitle')}
							</Text>
						</Paper>
					)}
				</Tabs.Panel>
				<Tabs.Panel value="actions" className="bh-col">
					<ActionLog />
				</Tabs.Panel>
			</Tabs>
		</Box>
	);
}
