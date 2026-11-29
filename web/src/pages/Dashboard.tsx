// Overview in the spirit of Arcane: four key figures, the environments with gauges, then what needs attention,
// kv storage, recent activity and upcoming schedules.
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { Anchor, Box, Button, Group, Paper, Progress, SegmentedControl, Table, Text, UnstyledButton } from '@mantine/core';
import { api, ApiError, type ActivityEntry, type DashEnv, type Project, type Schedule, type StorageArea } from '../lib/api';
import { act, app, useApp } from '../lib/state';
import { bytes, cores, eventTone, isFailure, relative, since, validTime } from '../lib/format';
import { t, tx } from '../lib/i18n';
import { promptText } from '../lib/dialogs';
import { usePoll } from '../lib/stats';
import { Icon } from '../components/Icon';
import { Act, Dot, Loading, PageHeader, Ring, Status, Tag, toneVar, type Tone } from '../components/ui';
import { EnvAddDialog } from '../components/EnvAddDialog';
import { QuarantineBanner } from '../components/QuarantineBanner';

/** Height of one list row. */
const ROW = 46;

function Kpi({ icon, label, value, unit, pct, color, sub, subTone }: { icon: string; label: string; value: React.ReactNode; unit?: string; pct: number; color: string; sub: React.ReactNode; subTone?: Tone }) {
	return (
		<Paper withBorder px="md" py={12} style={{ minWidth: 0, textAlign: 'center' }}>
			<Group gap={6} c="dimmed" fz="xs" wrap="nowrap" justify="center">
				<Icon name={icon} size={14} />
				<Text span inherit truncate>
					{label}
				</Text>
			</Group>
			<Text ff="monospace" fz={26} fw={600} lh={1.2} mt={4} style={{ letterSpacing: '-0.03em' }}>
				{value}
				{unit && (
					<Text span ff="monospace" fz="sm" fw={400} c="var(--bh-faint)">
						{' '}
						{unit}
					</Text>
				)}
			</Text>
			<Progress value={pct} size={3} radius="xl" color={color} bg="var(--bh-line)" w="40%" mx="auto" my={8} transitionDuration={400} />
			<Text fz="xs" truncate c={subTone ? toneVar(subTone) : 'dimmed'}>
				{sub}
			</Text>
		</Paper>
	);
}

function PanelHead({ title, count, children }: { title: string; count?: number; children?: React.ReactNode }) {
	return (
		<Group gap={10} px="md" h={48} wrap="nowrap" style={{ borderBottom: '1px solid var(--bh-line)', flexShrink: 0 }}>
			<Text fw={600} fz="sm" truncate>
				{title}
			</Text>
			{count !== undefined && (
				<Text c="dimmed" fz="sm" ff="monospace">
					{count}
				</Text>
			)}
			{children && (
				<Group gap={4} ml="auto" wrap="nowrap">
					{children}
				</Group>
			)}
		</Group>
	);
}

/** A panel of the lower grid. */
function Panel({ area, children }: { area: string; children: React.ReactNode }) {
	return (
		<Paper withBorder className={`bh-dash-${area}`} style={{ gridArea: area, overflow: 'hidden', display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0 }}>
			{children}
		</Paper>
	);
}

/** A two-line list row: dot, title and a right-hand note; below a monospace line. */
function Row({ tone, title, note, sub, first, onClick, tip }: { tone: Tone; title: React.ReactNode; note?: React.ReactNode; sub: React.ReactNode; first: boolean; onClick?: () => void; tip?: string }) {
	return (
		<UnstyledButton
			onClick={onClick}
			title={tip}
			h={ROW}
			px="md"
			w="100%"
			className="bh-dash-row"
			style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', borderTop: first ? undefined : '1px solid var(--bh-line)', cursor: onClick ? 'pointer' : 'default' }}
		>
			<Group gap={8} wrap="nowrap" w="100%">
				<Dot tone={tone} />
				<Text fz="sm" truncate style={{ flex: 1, minWidth: 0 }}>
					{title}
				</Text>
				{note && (
					<Text fz={11} c="var(--bh-faint)" ff="monospace" style={{ flexShrink: 0 }}>
						{note}
					</Text>
				)}
			</Group>
			<Text fz={11} c="dimmed" ff="monospace" truncate pl={16} w="100%">
				{sub}
			</Text>
		</UnstyledButton>
	);
}

function Nothing({ children }: { children: React.ReactNode }) {
	return (
		<Group gap={8} px="md" py={12} c="dimmed" fz="sm">
			<Icon name="check" size={15} />
			{children}
		</Group>
	);
}

type Attention = { key: string; tone: 'bad' | 'warn'; title: string; sub: string; at?: string; env?: DashEnv; path: string; tip?: string };
type Recent = { key: string; tone: Tone; title: string; sub: string; at: string; failed: boolean; action: boolean; env?: DashEnv; path: string; tip?: string };

const stamp = (t?: string) => (validTime(t) ? new Date(t).getTime() : 0);

export function Dashboard() {
	const a = useApp();
	const navigate = useNavigate();
	const [envs, setEnvs] = useState<DashEnv[]>([]);
	const [schedules, setSchedules] = useState<Schedule[]>([]);
	const [activity, setActivity] = useState<ActivityEntry[]>([]);
	const [projects, setProjects] = useState<Project[]>([]);
	const [storage, setStorage] = useState<StorageArea[] | null>(null);
	const [loaded, setLoaded] = useState(false);
	const [filter, setFilter] = useState('all');
	const [sort, setSort] = useState('impact');
	const [recentFilter, setRecentFilter] = useState('all');
	const [busy, setBusy] = useState<string | null>(null);
	const [addOpen, setAddOpen] = useState(false);
	const [now, setNow] = useState(Date.now());
	const failing = useRef(false);

	async function load() {
		const [d, s, ac, pr, st] = await Promise.allSettled([api.dashboard(), api.schedules(), api.activity(60), api.projects(), api.storage()]);
		if (d.status === 'fulfilled') {
			setEnvs(d.value);
			failing.current = false;
		} else if (d.reason instanceof ApiError && !failing.current) {
			// One message per outage, not one per poll.
			failing.current = true;
			app.toast(d.reason.message, 'bad');
		}
		if (s.status === 'fulfilled') setSchedules(s.value);
		if (ac.status === 'fulfilled') setActivity(ac.value);
		if (pr.status === 'fulfilled') setProjects(pr.value);
		setStorage(st.status === 'fulfilled' ? st.value : null);
		setLoaded(true);
		setNow(Date.now());
	}
	usePoll(load, a.refreshMs);

	const tags = [...new Set(envs.flatMap((e) => e.tags ?? []))].sort();
	const shown = filter === 'all' ? envs : envs.filter((e) => e.tags?.includes(filter));
	const live = shown.filter((e) => e.daemon);
	const envById = (id?: string) => (id ? envs.find((e) => e.id === id) : undefined);
	const inView = (id?: string) => filter === 'all' || shown.some((e) => e.id === id);
	const multi = envs.length > 1;

	async function open(e: DashEnv | undefined, path = '/projects') {
		if (!e) return navigate(path);
		if (await app.selectEnv(e.id)) navigate(path);
	}
	const boxPath = (box: string) => `/projects?box=${encodeURIComponent(box)}`;
	async function start(e: DashEnv) {
		setBusy(e.id);
		await act(t('env.daemonStarted'), () => api.startDaemon(e.id));
		setBusy(null);
		await Promise.all([load(), app.refresh()]);
	}
	async function editTags(e: DashEnv) {
		const v = await promptText(t('dash.tagsPrompt'), (e.tags ?? []).join(', '));
		if (v === null) return;
		await act(t('projects.saved'), () => api.setEnvTags(e.id, v.split(',')));
		load();
	}
	const pct = (v: number, max: number) => (max > 0 ? Math.min(100, (v / max) * 100) : 0);

	// Sums over the shown environments with a running daemon.
	const sum = (f: (e: DashEnv) => number) => live.reduce((n, e) => n + f(e), 0);
	const running = sum((e) => e.counts.running + e.counts.starting);
	const total = sum((e) => e.counts.total);
	const offline = shown.length - live.length;
	// The daemon keeps only its last 1000 events, so a full buffer means "at least".
	const capped = live.some((e) => e.events24h >= 1000);

	// What needs attention, derived from boxes, scripts, usage and schedules.
	const where = (e: DashEnv) => (multi ? ` · ${e.name}` : '');
	const attention: Attention[] = [];
	for (const e of shown) {
		const d = e.daemon;
		if (!d) {
			attention.push({ key: `off:${e.id}`, tone: 'bad', title: t('dash.att.offline'), sub: e.name + (e.error ? ` · ${e.error}` : ''), env: e, path: '/projects', tip: e.error });
			continue;
		}
		if (e.cpuLimit > 0 && e.cpu / e.cpuLimit >= 0.9)
			attention.push({ key: `cpu:${e.id}`, tone: 'warn', title: t('dash.att.cpu'), sub: `${e.name} · ${cores(e.cpu)} / ${cores(e.cpuLimit)}`, env: e, path: '/projects' });
		for (const b of e.boxes ?? []) {
			const lastAt = b.scripts.map((s) => s.lastExit?.at).filter(validTime).sort().pop() ?? b.started;
			const path = boxPath(b.name);
			if (b.state === 'quarantined') attention.push({ key: `q:${e.id}:${b.name}`, tone: 'bad', title: t('dash.att.quarantined'), sub: b.name + where(e), at: lastAt, env: e, path });
			else if (b.state === 'failed') attention.push({ key: `f:${e.id}:${b.name}`, tone: 'bad', title: t('dash.att.failed'), sub: b.name + (b.error ? ` · ${b.error}` : '') + where(e), at: lastAt, env: e, path, tip: b.error });
			const drv = d.drivers?.find((x) => x.name === b.driver);
			if (drv && !drv.available)
				attention.push({ key: `d:${e.id}:${b.name}`, tone: 'bad', title: t('dash.att.driver'), sub: `${b.name} · ${b.driver}${where(e)}`, env: e, path, tip: drv.error });
			for (const s of b.scripts) {
				const sub = `${b.name}/${s.name}${s.lastExit ? ` · ${tx('reason', s.lastExit.reason)}` : ''}${where(e)}`;
				const k = `${e.id}:${b.name}/${s.name}`;
				if (s.state === 'broken') attention.push({ key: `b:${k}`, tone: 'bad', title: t('dash.att.broken'), sub, at: s.lastExit?.at, env: e, path, tip: s.lastExit?.detail });
				else if (s.state === 'backoff') attention.push({ key: `r:${k}`, tone: 'warn', title: t('dash.att.backoff'), sub, at: s.lastExit?.at, env: e, path, tip: s.lastExit?.detail });
				else if (s.health?.state === 'unhealthy')
					attention.push({ key: `h:${k}`, tone: 'warn', title: t('dash.att.unhealthy'), sub: `${b.name}/${s.name}${s.health.lastError ? ` · ${s.health.lastError}` : ''}${where(e)}`, at: s.health.lastCheck, env: e, path, tip: s.health.lastError });
				else if (s.restarts >= 5 && isFailure(s.lastExit?.reason) && b.state !== 'quarantined') attention.push({ key: `n:${k}`, tone: 'warn', title: t('dash.att.restarts', { n: s.restarts }), sub, at: s.lastExit?.at, env: e, path });
			}
			const u = e.usage?.[b.name];
			if (u && b.limits.memory > 0 && u.memory / b.limits.memory >= 0.9)
				attention.push({ key: `m:${e.id}:${b.name}`, tone: 'warn', title: t('dash.att.memory'), sub: `${b.name} · ${bytes(u.memory)} / ${bytes(b.limits.memory)}${where(e)}`, env: e, path });
		}
	}
	for (const s of schedules) {
		if (!s.enabled || s.lastOk !== false || !inView(s.env)) continue;
		attention.push({ key: `s:${s.id}`, tone: 'warn', title: t('dash.att.schedule'), sub: `${s.name}${s.lastResult ? ` · ${s.lastResult}` : ''}`, at: s.lastRun, env: envById(s.env), path: '/schedules', tip: s.lastResult });
	}
	const critical = attention.filter((x) => x.tone === 'bad').length;
	attention.sort((x, y) => (sort === 'impact' ? (x.tone === y.tone ? 0 : x.tone === 'bad' ? -1 : 1) : 0) || stamp(y.at) - stamp(x.at));

	// Daemon events and Boxhand actions in one list.
	const recent: Recent[] = [
		...live.flatMap((e) =>
			e.recent.map((ev, i): Recent => {
				const tone = eventTone(ev.kind, ev.exit?.reason);
				return {
					key: `e:${e.id}:${ev.at}:${i}`,
					tone,
					title: tx('event', ev.kind),
					sub: `${ev.box}${ev.script ? `/${ev.script}` : ''}${ev.exit ? ` · ${tx('reason', ev.exit.reason)}` : ''}${where(e)}`,
					at: ev.at,
					failed: tone === 'bad' || tone === 'warn',
					action: false,
					env: e,
					path: boxPath(ev.box),
					tip: ev.detail ?? ev.exit?.detail
				};
			})
		),
		...activity
			.filter((x) => !x.action.startsWith('auth.') && (!x.env || inView(x.env)))
			.map((x, i): Recent => {
				const target = x.action.startsWith('project.') ? (projects.find((p) => p.id === x.target)?.name ?? x.target) : x.target;
				const env = envById(x.env);
				return {
					key: `a:${x.at}:${i}`,
					tone: x.ok ? 'ok' : 'bad',
					title: tx('action', x.action),
					sub: [target, x.source === 'schedule' ? t('act.source.schedule') : x.user, multi ? env?.name : ''].filter(Boolean).join(' · '),
					at: x.at,
					failed: !x.ok,
					action: true,
					env,
					path: '/activity',
					tip: x.detail
				};
			})
	]
		.filter((x) => recentFilter === 'all' || (recentFilter === 'actions' ? x.action : x.failed))
		.sort((x, y) => stamp(y.at) - stamp(x.at));
	// A script in a restart loop would fill the list with the same lines: repeats are folded into the newest one.
	const recentRows: (Recent & { n: number })[] = [];
	for (const x of recent) {
		const same = recentRows.find((y) => y.title === x.title && y.sub === x.sub && y.tone === x.tone);
		if (same) same.n++;
		else recentRows.push({ ...x, n: 1 });
	}

	const upcoming = schedules
		.filter((s) => s.enabled && validTime(s.next) && inView(s.env))
		.sort((x, y) => stamp(x.next) - stamp(y.next));
	const targetLabel = (s: Schedule) => (s.action.startsWith('project.') ? (projects.find((p) => p.id === s.target)?.name ?? s.target) : s.target);

	// kv storage of the current environment, the biggest areas first.
	const areas = [...(storage ?? [])].sort((x, y) => y.size - x.size);
	const kvSize = areas.reduce((n, x) => n + x.size, 0);
	const kvKeys = areas.reduce((n, x) => n + x.keys, 0);
	const kvShown = storage !== null && (filter === 'all' || shown.some((e) => e.id === a.env?.id));

	const hour = new Date(now).getHours();
	const greet = t(hour < 11 ? 'dash.greet.morning' : hour < 18 ? 'dash.greet.day' : 'dash.greet.evening') + (a.auth?.user ? `, ${a.auth.user.name}` : '');
	const ago = (at?: string) => (validTime(at) ? since(at, now).split(' ')[0] : '');

	return (
		<Box className="bh-dash">
			<PageHeader title={greet} sub={a.env ? `${a.env.name}${a.env.daemon ? ` · tsbox ${a.env.daemon.version}` : ''}` : undefined}>
				{tags.length > 0 && (
					<SegmentedControl size="xs" value={filter} onChange={setFilter} data={[{ value: 'all', label: t('dash.all') }, ...tags.map((x) => ({ value: x, label: x }))]} />
				)}
				<Act icon="refresh" label={t('dash.refresh')} onClick={load} />
				{a.canEdit && (
					<Button leftSection={<Icon name="plus" size={14} />} onClick={() => setAddOpen(true)}>
						{t('envs.add')}
					</Button>
				)}
			</PageHeader>

			{!loaded ? (
				<Loading />
			) : (
				<>
					{envs.map((e) => (
						<QuarantineBanner key={e.id} boxes={e.boxes ?? []} env={e.id} envName={e.name} onChange={() => (load(), app.refresh())} />
					))}

					<Box className="bh-kpis" mb="md">
						<Kpi
							icon="wifi"
							label={t('nav.envs')}
							value={live.length}
							unit={`/ ${shown.length}`}
							pct={pct(live.length, shown.length)}
							color="var(--bh-ok)"
							sub={offline ? t('dash.nOffline', { n: offline }) : t('dash.allOnline')}
							subTone={offline ? 'bad' : undefined}
						/>
						<Kpi
							icon="capsule"
							label={t('boxes.running')}
							value={running}
							unit={`/ ${total}`}
							pct={pct(running, total)}
							color="var(--mantine-primary-color-filled)"
							sub={t('dash.boxesSub', { scripts: sum((e) => e.counts.scripts), restarts: sum((e) => e.counts.restarts) })}
						/>
						<Kpi
							icon="alert"
							label={t('dash.attention')}
							value={<Text span inherit c={critical ? 'var(--bh-bad)' : attention.length ? 'var(--bh-warn)' : undefined}>{attention.length}</Text>}
							pct={pct(critical, Math.max(1, attention.length))}
							color="var(--bh-bad)"
							sub={critical ? t('dash.nCritical', { n: critical }) : attention.length ? t('dash.nWarn', { n: attention.length }) : t('dash.allGood')}
							subTone={critical ? 'bad' : undefined}
						/>
						<Kpi
							icon="activity"
							label={t('dash.eventsTodayTitle')}
							value={`${sum((e) => e.eventsToday)}${capped ? '+' : ''}`}
							pct={pct(sum((e) => e.eventsToday), sum((e) => e.events24h))}
							color="var(--mantine-primary-color-filled)"
							sub={t('dash.eventsSub', { n: `${sum((e) => e.events24h)}${capped ? '+' : ''}` })}
						/>
					</Box>

					<Box style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
						<Paper withBorder className="bh-cq" style={{ overflow: 'hidden' }}>
							<PanelHead title={t('nav.envs')} count={shown.length} />
							<Table className="bh-table bh-t-dash" verticalSpacing={10}>
								<Table.Thead>
									<Table.Tr>
										<Table.Th>{t('envs.col.name')}</Table.Th>
										<Table.Th>{t('envs.col.status')}</Table.Th>
										<Table.Th>{t('dash.col.version')}</Table.Th>
										<Table.Th>{t('projects.col.boxes')}</Table.Th>
										<Table.Th>{t('dash.col.drivers')}</Table.Th>
										<Table.Th>CPU</Table.Th>
										<Table.Th>RAM</Table.Th>
										<Table.Th />
									</Table.Tr>
								</Table.Thead>
								<Table.Tbody>
									{shown.map((e) => {
										const d = e.daemon;
										const c = e.counts;
										const bad = c.failed + c.degraded;
										const usable = d?.drivers?.filter((x) => x.available).map((x) => x.name) ?? [];
										return (
											<Table.Tr key={e.id}>
												<Table.Td>
													<Group gap={6} wrap="nowrap">
														<Anchor component="button" fw={500} fz="sm" c="var(--bh-text)" truncate title={e.daemonHost ?? e.url ?? e.hosts[0]} onClick={() => open(e)}>
															{e.name}
														</Anchor>
														{e.id === a.env?.id && (
															<Text span fz={11} px={6} style={{ borderRadius: 6, flexShrink: 0 }} bg="var(--mantine-primary-color-light)" c="var(--mantine-primary-color-light-color)">
																{t('envs.current')}
															</Text>
														)}
														{e.tags?.map((x) => <Tag key={x} name={x} />)}
													</Group>
												</Table.Td>
												<Table.Td>
													{d ? (
														bad ? (
															<span title={e.problems.join(', ')}>
																<Status tone={c.failed ? 'bad' : 'warn'}>
																	{bad} {t('boxes.problems')}
																</Status>
															</span>
														) : (
															<Status tone="ok">{t('system.connected')}</Status>
														)
													) : (
														<Group gap="xs" wrap="nowrap">
															<Status tone="idle">{t('dash.offline')}</Status>
															{a.info?.cliFound && a.canEdit && (
																<Button size="compact-xs" variant="default" leftSection={<Icon name="play" size={12} />} loading={busy === e.id} onClick={() => start(e)}>
																	{t('env.startDaemon')}
																</Button>
															)}
														</Group>
													)}
												</Table.Td>
												<Table.Td>
													{d ? (
														<Text span fz={11} ff="monospace" px={6} py={2} style={{ border: '1px solid var(--bh-line-2)', borderRadius: 6 }}>
															{d.version}
														</Text>
													) : (
														'–'
													)}
												</Table.Td>
												<Table.Td ff="monospace" fz="sm">
													{d ? (
														<>
															{c.running + c.starting}
															<Text span c="var(--bh-faint)" inherit>
																{' '}
																/ {c.total}
															</Text>
														</>
													) : (
														'–'
													)}
												</Table.Td>
												<Table.Td>
													<Text fz={12} ff="monospace" c="dimmed" truncate title={usable.join(', ')}>
														{d ? usable.join(' · ') || '–' : '–'}
													</Text>
												</Table.Td>
												<Table.Td>{d ? <Ring size={38} thickness={3} pct={pct(e.cpu, e.cpuLimit || 1)} label={`CPU ${cores(e.cpu)}${e.cpuLimit ? ` / ${cores(e.cpuLimit)}` : ''}`} /> : '–'}</Table.Td>
												<Table.Td>{d ? <Ring size={38} thickness={3} pct={pct(e.memory, e.memoryLimit)} value={bytes(e.memory)} label={`RAM ${bytes(e.memory)}${e.memoryLimit ? ` / ${bytes(e.memoryLimit)}` : ''}`} /> : '–'}</Table.Td>
												<Table.Td>
													<Group gap={2} justify="flex-end" wrap="nowrap" className="bh-acts">
														{a.canEdit && <Act icon="tag" label={t('dash.editTags')} onClick={() => editTags(e)} />}
														<Act icon="arrow" label={t('dash.openEnv')} onClick={() => open(e)} />
													</Group>
												</Table.Td>
											</Table.Tr>
										);
									})}
								</Table.Tbody>
							</Table>
						</Paper>

						<Box className="bh-dash-grid">
							<Panel area="att">
								<PanelHead title={t('dash.attention')}>
									<SegmentedControl
										size="xs"
										value={sort}
										onChange={setSort}
										data={[
											{ value: 'impact', label: t('dash.sort.impact') },
											{ value: 'newest', label: t('dash.sort.newest') }
										]}
									/>
								</PanelHead>
								<Box>
									{attention.length === 0 ? (
										<Nothing>{t('dash.noIssues')}</Nothing>
									) : (
										attention.slice(0, 5).map((x, i) => (
											<Row key={x.key} first={i === 0} tone={x.tone} title={x.title} note={ago(x.at)} sub={x.sub} tip={x.tip} onClick={() => open(x.env, x.path)} />
										))
									)}
								</Box>
							</Panel>

							<Panel area="act">
								<PanelHead title={t('dash.activity')}>
									<SegmentedControl
										size="xs"
										value={recentFilter}
										onChange={setRecentFilter}
										data={[
											{ value: 'all', label: t('dash.all') },
											{ value: 'actions', label: t('dash.f.actions') },
											{ value: 'failed', label: t('dash.f.failures') }
										]}
									/>
								</PanelHead>
								<Box>
									{recentRows.length === 0 ? (
										<Text fz="sm" c="dimmed" px="md" py={12}>
											{t('events.empty')}
										</Text>
									) : (
										recentRows.slice(0, 6).map((x, i) => (
											<Row
												key={x.key}
												first={i === 0}
												tone={x.tone}
												title={x.title}
												note={x.n > 1 ? `${x.n}× · ${ago(x.at)}` : ago(x.at)}
												sub={x.sub}
												tip={x.tip}
												onClick={() => open(x.env, x.path)}
											/>
										))
									)}
								</Box>
							</Panel>

							<Panel area="sch">
								<PanelHead title={t('dash.upcoming')} count={upcoming.length || undefined}>
									<Act icon="arrow" label={t('nav.schedules')} onClick={() => navigate('/schedules')} />
								</PanelHead>
								<Box>
									{upcoming.length === 0 ? (
										<Text fz="sm" c="dimmed" px="md" py={12}>
											{t('dash.noUpcoming')}
										</Text>
									) : (
										upcoming.slice(0, 4).map((s, i) => (
											<Row
												key={s.id}
												first={i === 0}
												tone={s.lastOk === false ? 'bad' : s.lastOk ? 'ok' : 'idle'}
												title={s.name}
												note={relative(s.next, now)}
												sub={`${tx('action', s.action)} · ${targetLabel(s)}${multi && envById(s.env) ? ` · ${envById(s.env)?.name}` : ''}`}
												tip={s.lastResult}
												onClick={() => navigate('/schedules')}
											/>
										))
									)}
								</Box>
							</Panel>

							{kvShown && (
								<Panel area="kv">
									<PanelHead title={multi && a.env ? `${t('dash.kv')} · ${a.env.name}` : t('dash.kv')}>
										<Act icon="arrow" label={t('nav.storage')} onClick={() => navigate('/storage')} />
									</PanelHead>
									<Box px="md" py={10}>
										<Text ff="monospace" fz={22} fw={600} lh={1.2} style={{ letterSpacing: '-0.03em', whiteSpace: 'nowrap' }}>
											{bytes(kvSize)}
										</Text>
										<Text fz="xs" c="dimmed" truncate>
											{t('dash.kvSub', { n: areas.length, keys: kvKeys })}
										</Text>
										{areas.slice(0, 3).map((x) => (
											<Box key={x.storage + '/' + x.script} mt={8}>
												<Group justify="space-between" gap={6} wrap="nowrap">
													<Text fz="xs" c="dimmed" ff="monospace" truncate>
														{x.storage}
														<Text span inherit c="var(--bh-faint)">
															{' '}
															/ {x.script}
														</Text>
													</Text>
													<Text fz="xs" ff="monospace" style={{ flexShrink: 0 }}>
														{bytes(x.size)}
													</Text>
												</Group>
												<Progress value={pct(x.size, areas[0].size)} size={3} mt={4} radius="xl" bg="var(--bh-line)" />
											</Box>
										))}
									</Box>
								</Panel>
							)}
						</Box>
					</Box>
				</>
			)}
			{/* A tag filter could hide the new environment, so it is reset. */}
			<EnvAddDialog
				open={addOpen}
				onClose={() => setAddOpen(false)}
				onDone={() => {
					setFilter('all');
					load();
				}}
			/>
		</Box>
	);
}
