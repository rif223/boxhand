// Projects with their boxes: table or cards, filters, bulk actions, a log panel and the box/project dialogs.
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Anchor, Badge, Box, Button, Checkbox, Group, Paper, SegmentedControl, SimpleGrid, Stack, Table, Text, TextInput, Tooltip, UnstyledButton } from '@mantine/core';
import { useLocalStorage, useMediaQuery } from '@mantine/hooks';
import { api, subscribe, type Box as BoxT, type Project, type TsboxEvent } from '../lib/api';
import { act, actCli, app, confirmIf, useApp } from '../lib/state';
import { useLiveStats, useNow } from '../lib/stats';
import { boxHasProblem, bytes, cores, since } from '../lib/format';
import { routePaths } from '../lib/hosts';
import { t, type Key } from '../lib/i18n';
import { belongsTo as belongs } from '../lib/boxfiles';
import { Icon } from '../components/Icon';
import { Act, Empty, HealthCell, Loading, PageHeader, Ring, Sparkline, StateBadge, boxHealth, toneVar } from '../components/ui';
import { LogViewer } from '../components/LogViewer';
import { RunDialog } from '../components/RunDialog';
import { BoxCapsule } from '../components/BoxCapsule';
import { BoxDialog, DriverLabel } from '../components/BoxDetails';
import { ProjectDialog, ProjectStatus } from '../components/ProjectDetails';
import { BoxFileDialog } from '../components/BoxFileDialog';
import { QuarantineBanner } from '../components/QuarantineBanner';
import { isRunning } from '../components/BoxActions';

const NONE = '__none';
type SortKey = 'name' | 'driver' | 'state' | 'scripts' | 'cpu' | 'mem' | 'restarts' | 'uptime';
type StateFilter = 'all' | 'running' | 'problems' | 'stopped';
type Group = { id: string; project: Project | null; all: BoxT[]; boxes: BoxT[] };

// Columns that give way, in this order, until the table fits its panel without scrolling sideways (like
// Dockhand's container list). Box, status, health and stop/restart/details always stay; phones get cards.
const fitOrder = ['trend', 'restarts', 'scripts', 'driver', 'uptime', 'ports', 'cpu', 'ram', 'acts'];

/** Hides fitOrder columns (data-hide on the table) until the table is no wider than its panel. */
function useFitColumns(wrap: React.RefObject<HTMLElement | null>, table: React.RefObject<HTMLTableElement | null>) {
	useLayoutEffect(() => {
		const box = wrap.current;
		const tbl = table.current;
		if (!box || !tbl) return;
		const fit = () => {
			let n = 0;
			tbl.dataset.hide = '';
			while (tbl.scrollWidth > box.clientWidth + 1 && n < fitOrder.length) {
				n++;
				tbl.dataset.hide = fitOrder.slice(0, n).join(' ');
			}
		};
		fit();
		// The panel changes with the window, the table with its content (boxes, stats, language).
		const ro = new ResizeObserver(() => fit());
		ro.observe(box);
		ro.observe(tbl);
		return () => ro.disconnect();
	});
}

/** Share of a limit in percent (0 without a limit), as the dashboard's rings show it. */
const pct = (v: number, max: number) => (max > 0 ? Math.min(100, (v / max) * 100) : 0);

const readyCount = (b: BoxT) => b.scripts.filter((s) => s.state === 'ready' || s.state === 'running').length;
const restarts = (b: BoxT) => b.scripts.reduce((n, s) => n + s.restarts, 0);
const stateOrder: Record<string, number> = { failed: 0, quarantined: 1, starting: 2, running: 3, stopping: 4, created: 5, exited: 6 };
const cols: [SortKey, Key][] = [
	['name', 'boxes.col.box'],
	['driver', 'boxes.col.driver'],
	['state', 'boxes.col.state'],
	['uptime', 'boxes.col.uptime'],
	['restarts', 'boxes.col.restarts'],
	['cpu', 'boxes.col.cpu'],
	['mem', 'boxes.col.ram'],
	['scripts', 'boxes.col.scripts']
];

export function Projects() {
	const a = useApp();
	const navigate = useNavigate();
	const [params] = useSearchParams();
	const [boxes, setBoxes] = useState<BoxT[]>([]);
	const [projects, setProjects] = useState<Project[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [filter, setFilter] = useState('');
	const [stateFilter, setStateFilter] = useState<StateFilter>('all');
	const [logsFor, setLogsFor] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [runOpen, setRunOpen] = useState(false);
	const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
	const [projectBusy, setProjectBusy] = useState<string | null>(null);
	const [picked, setPicked] = useState<string[]>([]);
	const [bulkBusy, setBulkBusy] = useState(false);
	const [openBox, setOpenBox] = useState<{ name: string; tab: string } | null>(null);
	const [openProject, setOpenProject] = useState<{ id: string; tab: string; file: string } | null>(null);
	const [fileDialog, setFileDialog] = useState<'none' | 'open' | 'new'>('none');
	const [sortKey, setSortKey] = useState<SortKey>('name');
	const [sortDir, setSortDir] = useState<1 | -1>(1);
	const [chosenView, setView] = useLocalStorage<'capsules' | 'table'>({ key: 'boxhand.boxesView', defaultValue: 'table' });
	const phone = useMediaQuery('(max-width: 767px)'); // the table does not fit, so phones get cards
	const view = phone ? 'capsules' : chosenView;
	const now = useNow();
	const live = useLiveStats('', a.daemonUp);
	const up = a.daemonUp;

	const showBox = (name: string, tab = 'overview') => setOpenBox({ name, tab });
	const showProject = (id: string, tab = 'overview', file = '') => setOpenProject({ id, tab, file });

	// ?box=<name> or ?project=<id> (plus &tab=…) open a dialog; links from elsewhere land here.
	useEffect(() => {
		const b = params.get('box');
		const p = params.get('project');
		if (!b && !p) return;
		if (b) showBox(b, params.get('tab') ?? 'overview');
		else if (p) showProject(p, params.get('tab') ?? 'overview');
		navigate('/projects', { replace: true });
	}, [params]); // eslint-disable-line react-hooks/exhaustive-deps

	const upRef = useRef(up);
	const tableWrap = useRef<HTMLDivElement>(null);
	const tableEl = useRef<HTMLTableElement>(null);
	useFitColumns(tableWrap, tableEl);
	upRef.current = up;
	async function load() {
		try {
			// Projects are always listed; boxes only when the environment's daemon runs.
			const [bs, ps] = await Promise.all([upRef.current ? api.boxes(true) : Promise.resolve([] as BoxT[]), api.projects().catch(() => null)]);
			setBoxes(bs);
			if (ps) setProjects(ps);
		} catch {
			/* the layout shows the daemon state */
		}
		setLoaded(true);
	}

	useEffect(() => {
		load();
		const poll = setInterval(load, a.refreshMs);
		let timer: ReturnType<typeof setTimeout>;
		const unsub = !up
			? () => {}
			: subscribe<TsboxEvent>(`/events?since=${encodeURIComponent(new Date().toISOString())}`, () => {
					clearTimeout(timer);
					timer = setTimeout(load, 300);
				});
		return () => {
			clearInterval(poll);
			clearTimeout(timer);
			unsub();
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [up, a.refreshMs]);

	// A new or opened project has no boxes yet: show its files right away.
	async function added(p: Project) {
		if (p.env !== app.env?.id) await app.selectEnv(p.env);
		load();
		showProject(p.id, 'files');
	}

	function sortValue(b: BoxT): number | string {
		const s = live.latest[b.name]?.stats;
		switch (sortKey) {
			case 'driver':
				return b.driver ?? '';
			case 'state':
				return stateOrder[b.state] ?? 9;
			case 'scripts':
				return b.scripts.length;
			case 'cpu':
				return s?.cpuCores ?? -1;
			case 'mem':
				return s?.memory ?? -1;
			case 'restarts':
				return restarts(b);
			case 'uptime':
				return b.state === 'running' && b.started ? -new Date(b.started).getTime() : 0;
			default:
				return b.name;
		}
	}
	function sortBy(k: SortKey) {
		if (sortKey === k) setSortDir(sortDir === 1 ? -1 : 1);
		else {
			setSortKey(k);
			setSortDir(k === 'name' || k === 'driver' || k === 'state' ? 1 : -1);
		}
	}

	const counts = { all: boxes.length, running: boxes.filter(isRunning).length, stopped: boxes.filter((b) => !isRunning(b)).length, problems: boxes.filter(boxHasProblem).length };
	const visible = boxes
		.filter((b) => (stateFilter === 'running' ? isRunning(b) : stateFilter === 'stopped' ? !isRunning(b) : stateFilter === 'problems' ? boxHasProblem(b) : true))
		.filter((b) => !filter || b.name.toLowerCase().includes(filter.toLowerCase()) || Object.values(b.labels ?? {}).some((v) => v.toLowerCase().includes(filter.toLowerCase())))
		.sort((x, y) => {
			const p = sortValue(x);
			const q = sortValue(y);
			return (p < q ? -1 : p > q ? 1 : x.name.localeCompare(y.name)) * sortDir;
		});

	async function run(b: BoxT, action: 'start' | 'stop' | 'restart' | 'remove') {
		if (action === 'remove') {
			const msg = isRunning(b) ? t('box.confirmRemoveRunning', { name: b.name }) : t('box.confirmRemove', { name: b.name });
			if (!(await confirmIf(msg))) return;
		}
		setBusy(b.name);
		const label = { start: 'box.started', stop: 'box.stopped', restart: 'box.restarted', remove: 'box.removed' } as const;
		await act<unknown>(t(label[action], { name: b.name }), () => (action === 'remove' ? api.remove(b.name, isRunning(b)) : api.action(b.name, action)));
		setBusy(null);
		if (action === 'remove' && logsFor === b.name) setLogsFor(null);
		load();
	}

	// Several boxes at once. Boxes that disappeared drop out of the selection by themselves.
	const pickedBoxes = boxes.filter((b) => picked.includes(b.name));
	const allVisiblePicked = visible.length > 0 && visible.every((b) => picked.includes(b.name));
	const togglePick = (name: string) => setPicked(picked.includes(name) ? picked.filter((n) => n !== name) : [...picked, name]);
	function toggleAll() {
		const names = visible.map((b) => b.name);
		setPicked(allVisiblePicked ? picked.filter((n) => !names.includes(n)) : [...new Set([...picked, ...names])]);
	}
	async function bulk(action: 'start' | 'stop' | 'restart' | 'remove') {
		const targets = pickedBoxes.filter((b) => (action === 'start' ? !isRunning(b) : action === 'stop' ? isRunning(b) : true));
		if (targets.length === 0) return app.toast(t('bulk.nothing'), 'bad');
		if (action !== 'start') {
			const names = targets.map((b) => b.name).join(', ');
			const key = action === 'stop' ? 'bulk.confirmStop' : action === 'restart' ? 'bulk.confirmRestart' : 'bulk.confirmRemove';
			if (!(await confirmIf(t(key, { n: targets.length, names })))) return;
		}
		setBulkBusy(true);
		const failed: string[] = [];
		for (const b of targets) {
			try {
				if (action === 'remove') await api.remove(b.name, isRunning(b));
				else await api.action(b.name, action);
			} catch {
				failed.push(b.name);
			}
		}
		setBulkBusy(false);
		if (failed.length) app.toast(t('bulk.failed', { n: failed.length, total: targets.length, names: failed.join(', ') }), 'bad');
		else app.toast(t('bulk.done', { n: targets.length }));
		setPicked(failed);
		if (action === 'remove' && logsFor && targets.some((b) => b.name === logsFor) && !failed.includes(logsFor)) setLogsFor(null);
		load();
		app.refresh();
	}

	// Grouping by project, mirrors belongsTo in internal/api/api.go.
	const belongsTo = (b: BoxT, p: Project) => belongs(b.labels, p, a.info?.os);
	const envProjects = projects.filter((p) => p.env === a.env?.id).sort((x, y) => x.name.localeCompare(y.name));
	const filtering = !!filter || stateFilter !== 'all';
	const groups: Group[] = [];
	const claimed = new Set<string>();
	for (const p of envProjects) {
		const all = boxes.filter((b) => belongsTo(b, p));
		all.forEach((b) => claimed.add(b.name));
		const shown = visible.filter((b) => all.includes(b));
		const nameHit = !!filter && p.name.toLowerCase().includes(filter.toLowerCase());
		if (filtering && shown.length === 0 && !(nameHit && stateFilter === 'all')) continue;
		groups.push({ id: p.id, project: p, all, boxes: shown });
	}
	const rest = visible.filter((b) => !claimed.has(b.name));
	if (rest.length) groups.push({ id: NONE, project: null, all: boxes.filter((b) => !claimed.has(b.name)), boxes: rest });
	const runningIn = (g: Group) => g.all.filter((b) => b.state === 'running').length;

	async function projectAction(p: Project, act2: 'up' | 'down') {
		if (act2 === 'down') {
			const n = boxes.filter((b) => belongsTo(b, p)).length;
			if (!(await confirmIf(t('projects.confirmDown', { name: p.name, n })))) return;
		}
		setProjectBusy(p.id + act2);
		await actCli(act2 === 'up' ? t('projects.upDone', { name: p.name }) : t('projects.downDone', { name: p.name }), () => api.projectAction(p.id, act2));
		setProjectBusy(null);
		load();
		app.refresh();
	}

	const logsBox = logsFor ? boxes.find((b) => b.name === logsFor) : undefined;
	useEffect(() => {
		if (logsFor && loaded && !logsBox) setLogsFor(null);
	}, [logsFor, logsBox, loaded]);

	const actionsFor = (b: BoxT) => (
		<>
			{a.canEdit &&
				(isRunning(b) ? (
					<Act icon="stop" label={t('common.stop')} disabled={busy === b.name} onClick={() => run(b, 'stop')} />
				) : (
					<Act icon="play" label={t('common.start')} disabled={busy === b.name} onClick={() => run(b, 'start')} />
				))}
			{a.canEdit && <Act icon="restart" label={t('common.restart')} disabled={busy === b.name} onClick={() => run(b, 'restart')} />}
			{/* bh-act-extra gives way when the table is narrow (data-hide "acts"); the box window has them too. */}
			<span className="bh-act-extra">
				<Act icon="logs" label={t('boxes.openLogs')} active={logsFor === b.name} onClick={() => setLogsFor(logsFor === b.name ? null : b.name)} />
			</span>
			<Act icon="external" label={t('boxes.details')} onClick={() => showBox(b.name)} />
			{a.canEdit && (
				<span className="bh-act-extra">
					<Act icon="trash" label={t('common.remove')} color="red" disabled={busy === b.name} onClick={() => run(b, 'remove')} />
				</span>
			)}
		</>
	);

	const groupHead = (g: Group, open: boolean) => {
		const p = g.project;
		return (
			<Group gap="xs" wrap="nowrap" w="100%">
				<Act icon={open ? 'chev-down' : 'next'} label={t('boxes.groupToggle')} onClick={() => setCollapsed({ ...collapsed, [g.id]: open })} />
				<Box c="dimmed" style={{ display: 'flex' }}>
					<Icon name={p ? 'folder' : 'box'} size={16} />
				</Box>
				{p ? (
					<>
						<Anchor component="button" fw={600} size="sm" c="var(--mantine-color-text)" title={t('projects.open')} onClick={() => showProject(p.id)}>
							{p.name}
						</Anchor>
						<ProjectStatus project={{ exists: p.exists, boxes: g.all }} running={runningIn(g)} />
					</>
				) : (
					<Text fw={600} size="sm">
						{t('boxes.noProject')}
					</Text>
				)}
				<Text size="xs" c="dimmed" ff="monospace">
					{t('boxes.groupCount', { n: g.all.length })}
				</Text>
				{p && a.canEdit && (
					<Group gap={2} ml="auto" wrap="nowrap">
						<Act icon="up" label={t('projects.up')} loading={projectBusy === p.id + 'up'} disabled={!!projectBusy || !p.exists || !a.info?.cliFound} onClick={() => projectAction(p, 'up')} />
						<Act icon="down" label={t('projects.down')} loading={projectBusy === p.id + 'down'} disabled={!!projectBusy || g.all.length === 0} onClick={() => projectAction(p, 'down')} />
						<Act icon="pencil" label={t('projects.edit')} onClick={() => showProject(p.id)} />
					</Group>
				)}
			</Group>
		);
	};
	const groupEmpty = (g: Group) => (
		<Text size="xs" c="dimmed">
			{t('boxes.groupEmpty')}{' '}
			{a.canEdit && g.project && (
				<Anchor component="button" size="xs" onClick={() => showProject(g.project!.id, 'files')}>
					{t('boxes.editFiles')}
				</Anchor>
			)}
		</Text>
	);

	const stateFilters: [StateFilter, Key][] = [
		['all', 'dash.all'],
		['running', 'boxes.running'],
		['stopped', 'state.exited'],
		['problems', 'boxes.problems']
	];
	const colCount = a.canEdit ? 13 : 12;

	return (
		<Box className="bh-page">
			<PageHeader title={t('projects.title')} live={live.status === 'live'} sub={t('projects.summary', { p: envProjects.length, b: boxes.length })}>
				<Button variant="default" leftSection={<Icon name="refresh" size={14} />} onClick={load}>
					{t('dash.refresh')}
				</Button>
				{a.canEdit && (
					<>
						<Button variant="default" leftSection={<Icon name="folder" size={14} />} onClick={() => setFileDialog('open')}>
							{t('projects.openExisting')}
						</Button>
						<Button variant="default" leftSection={<Icon name="plus" size={14} />} onClick={() => setFileDialog('new')}>
							{t('projects.new')}
						</Button>
						<Button leftSection={<Icon name="rocket" size={14} />} onClick={() => setRunOpen(true)}>
							{t('run.title')}
						</Button>
					</>
				)}
			</PageHeader>

			{a.env && <QuarantineBanner boxes={boxes} env={a.env.id} onChange={() => (load(), app.refresh())} />}

			<Group gap="sm" mb="sm" wrap="wrap">
				<TextInput w={240} placeholder={t('common.filter')} leftSection={<Icon name="search" size={14} />} value={filter} onChange={(e) => setFilter(e.currentTarget.value)} aria-label={t('common.filter')} />
				<SegmentedControl
					value={stateFilter}
					onChange={(v) => setStateFilter(v as StateFilter)}
					data={stateFilters.map(([id, label]) => ({
						value: id,
						label: (
							<Group gap={6} wrap="nowrap">
								{t(label)}
								<Text span size="10px" c="dimmed" ff="monospace">
									{counts[id]}
								</Text>
							</Group>
						)
					}))}
				/>
				<SegmentedControl
					ml="auto"
					visibleFrom="md"
					value={view}
					onChange={(v) => setView(v as 'table' | 'capsules')}
					data={[
						{ value: 'table', label: <Tooltip label={t('view.table')}><Box style={{ display: 'flex' }} aria-label={t('view.table')}><Icon name="list" size={15} /></Box></Tooltip> },
						{ value: 'capsules', label: <Tooltip label={t('view.capsules')}><Box style={{ display: 'flex' }} aria-label={t('view.capsules')}><Icon name="grid" size={15} /></Box></Tooltip> }
					]}
				/>
			</Group>

			{a.canEdit && pickedBoxes.length > 0 && (
				<Paper withBorder radius="md" px="sm" py={6} mb="sm" role="toolbar" aria-label={t('bulk.toolbar')}>
					<Group gap="xs">
						<Text size="sm" fw={500}>
							{t('bulk.selected', { n: pickedBoxes.length })}
						</Text>
						<Group gap={6} ml="auto">
							<Button size="compact-sm" variant="default" leftSection={<Icon name="play" size={13} />} disabled={bulkBusy} onClick={() => bulk('start')}>
								{t('common.start')}
							</Button>
							<Button size="compact-sm" variant="default" leftSection={<Icon name="stop" size={13} />} disabled={bulkBusy} onClick={() => bulk('stop')}>
								{t('common.stop')}
							</Button>
							<Button size="compact-sm" variant="default" leftSection={<Icon name="restart" size={13} />} disabled={bulkBusy} onClick={() => bulk('restart')}>
								{t('common.restart')}
							</Button>
							<Button size="compact-sm" color="red" variant="light" leftSection={<Icon name="trash" size={13} />} disabled={bulkBusy} onClick={() => bulk('remove')}>
								{t('common.remove')}
							</Button>
							<Button size="compact-sm" variant="subtle" color="gray" disabled={bulkBusy} onClick={() => setPicked([])}>
								{t('bulk.clear')}
							</Button>
						</Group>
					</Group>
				</Paper>
			)}

			{!loaded ? (
				<Loading />
			) : groups.length === 0 ? (
				<Paper withBorder radius="md">
					{filtering && boxes.length > 0 ? <Empty icon="search" title={t('common.noMatch')} /> : <Empty icon="box" title={t('boxes.empty')} />}
				</Paper>
			) : view === 'capsules' ? (
				<Stack gap="md" className="bh-fill bh-cq">
					{groups.map((g) => {
						const open = !collapsed[g.id];
						return (
							<section key={g.id}>
								<Paper withBorder radius="md" px="xs" py={4} mb="xs">
									{groupHead(g, open)}
								</Paper>
								{open &&
									(g.boxes.length === 0 ? (
										<Box px="sm">{groupEmpty(g)}</Box>
									) : (
										<SimpleGrid cols={{ base: 1, sm: 2, lg: 3, xl: 4 }} spacing="sm">
											{g.boxes.map((b) => {
												const s = live.latest[b.name]?.stats;
												return (
													<BoxCapsule
														key={b.name}
														box={b}
														cpu={s?.cpuCores}
														memory={s?.memory}
														now={now}
														onOpen={() => showBox(b.name)}
														selected={logsFor === b.name}
														actions={
															<>
																{a.canEdit && <Checkbox size="xs" mr="auto" aria-label={t('bulk.pick', { name: b.name })} checked={picked.includes(b.name)} onChange={() => togglePick(b.name)} />}
																{actionsFor(b)}
															</>
														}
													/>
												);
											})}
										</SimpleGrid>
									))}
							</section>
						);
					})}
				</Stack>
			) : (
				<Paper withBorder radius="md" className="bh-fill bh-cq" ref={tableWrap}>
					<Table ref={tableEl} className="bh-table bh-t-proj" data-cb={a.canEdit ? 1 : 0} verticalSpacing={6} highlightOnHover>
						<Table.Thead>
							<Table.Tr>
								{a.canEdit && (
									<Table.Th w={36}>
										<Checkbox size="xs" aria-label={t('bulk.all')} checked={allVisiblePicked} indeterminate={!allVisiblePicked && visible.some((b) => picked.includes(b.name))} onChange={toggleAll} />
									</Table.Th>
								)}
								{cols.map(([k, label]) => (
									<Fragment key={k}>
										<Table.Th className={`bh-c-${k}`} aria-sort={sortKey === k ? (sortDir === 1 ? 'ascending' : 'descending') : 'none'}>
											<UnstyledButton onClick={() => sortBy(k)} fz="sm" fw={600}>
												<Group gap={4} wrap="nowrap">
													{t(label)}
													<Text span size="9px" style={{ opacity: sortKey === k ? 1 : 0.25 }}>
														{sortKey === k && sortDir === -1 ? '▼' : '▲'}
													</Text>
												</Group>
											</UnstyledButton>
										</Table.Th>
											{/* Extra columns in Dockhand's order: health after the state, the trend after the RAM (like
											    Net/Disk), the ports at the end before the actions. */}
											{k === 'state' && (
												<Table.Th fz="sm" fw={600}>
													{t('health.col')}
												</Table.Th>
											)}
											{k === 'mem' && <Table.Th className="bh-c-trend">{t('boxes.col.trend')}</Table.Th>}
											{k === 'scripts' && (
												<Table.Th fz="sm" fw={600} className="bh-c-ports">
													{t('expose.col')}
												</Table.Th>
											)}
									</Fragment>
								))}
								<Table.Th />
							</Table.Tr>
						</Table.Thead>
						<Table.Tbody>
							{groups.map((g) => {
								const gopen = !collapsed[g.id];
								return (
									<Fragment key={g.id}>
										<Table.Tr className="bh-group">
											<Table.Td colSpan={colCount}>{groupHead(g, gopen)}</Table.Td>
										</Table.Tr>
										{gopen && g.boxes.length === 0 && (
											<Table.Tr>
												<Table.Td colSpan={colCount} pl={28}>
													{groupEmpty(g)}
												</Table.Td>
											</Table.Tr>
										)}
										{gopen &&
											g.boxes.map((b) => {
												const s = live.latest[b.name]?.stats;
												const sel = logsFor === b.name || picked.includes(b.name);
												return (
													<Table.Tr key={b.name} bg={sel ? 'var(--mantine-primary-color-light)' : undefined}>
														{a.canEdit && (
															<Table.Td>
																<Checkbox size="xs" aria-label={t('bulk.pick', { name: b.name })} checked={picked.includes(b.name)} onChange={() => togglePick(b.name)} />
															</Table.Td>
														)}
														<Table.Td pl={28}>
															<Anchor component="button" fw={500} size="sm" c="var(--mantine-color-text)" onClick={() => showBox(b.name)}>
																{b.name}
															</Anchor>
														</Table.Td>
														<Table.Td className="bh-c-driver">{b.driver ? <DriverLabel driver={b.driver} isolated={b.isolated} /> : '–'}</Table.Td>
														<Table.Td>
															<StateBadge state={b.state} />
														</Table.Td>
														<Table.Td>
															<HealthCell health={b.state === 'running' ? boxHealth(b.scripts) : undefined} />
														</Table.Td>
														<Table.Td ff="monospace" fz="sm" c="dimmed" className="bh-c-uptime">
															{b.state === 'running' ? since(b.started, now) : '–'}
														</Table.Td>
														<Table.Td ff="monospace" fz="sm" className="bh-c-restarts" c={restarts(b) ? toneVar('warn') : undefined}>
															{restarts(b)}
														</Table.Td>
														{/* Rings like the dashboard: share of the box limit, the values in the tooltip. */}
														<Table.Td className="bh-c-cpu">
															{s ? <Ring size={38} thickness={3} pct={pct(s.cpuCores, b.limits.cpu)} label={`CPU ${cores(s.cpuCores)} / ${cores(b.limits.cpu)}`} /> : '–'}
														</Table.Td>
														<Table.Td className="bh-c-mem">
															{s ? <Ring size={38} thickness={3} pct={pct(s.memory, b.limits.memory)} value={bytes(s.memory)} label={`RAM ${bytes(s.memory)} / ${bytes(b.limits.memory)}`} /> : '–'}
														</Table.Td>
														<Table.Td w={96} className="bh-c-trend">
															{b.state === 'running' && (live.history[b.name]?.cpu.length ?? 0) > 2 ? (
																<Sparkline values={live.history[b.name].cpu} max={b.limits.cpu || 0} height={20} label="CPU" />
															) : null}
														</Table.Td>
														<Table.Td ff="monospace" fz="sm" className="bh-c-scripts">
															<Group gap={4} wrap="nowrap">
																{/* One string: Mantine's Group drops falsy children, so a bare 0 would vanish. */}
																{`${readyCount(b)}/${b.scripts.length}`}
																{b.scripts.some((x) => x.state === 'broken' || x.state === 'backoff' || x.health?.state === 'unhealthy') && (
																	<Box c={toneVar('warn')} style={{ display: 'flex' }}>
																		<Icon name="alert" size={13} />
																	</Box>
																)}
															</Group>
														</Table.Td>
														<Table.Td className="bh-c-ports">
															{routePaths(b.name, b.endpoints, b.expose).length ? (
																<Stack gap={2} align="flex-start">
																	{routePaths(b.name, b.endpoints, b.expose).map((p) => (
																		<Badge key={p} variant="default" size="sm" radius="sm" tt="none" ff="monospace" fw={500} style={{ minWidth: 'max-content' }}>
																			{p}
																		</Badge>
																	))}
																</Stack>
															) : (
																<Text span c="dimmed" fz="sm">
																	–
																</Text>
															)}
														</Table.Td>
														<Table.Td>
															<Group gap={2} justify="flex-end" wrap="nowrap" className="bh-acts">
																{actionsFor(b)}
															</Group>
														</Table.Td>
													</Table.Tr>
												);
											})}
									</Fragment>
								);
							})}
						</Table.Tbody>
					</Table>
				</Paper>
			)}

			{logsBox && (
				<Box mt="sm" className="bh-fill bh-cq" style={{ overflow: 'hidden', minHeight: 220 }}>
					<LogViewer key={logsBox.name} box={logsBox.name} scripts={logsBox.scripts.map((s) => s.name)} height="100%" onClose={() => setLogsFor(null)} />
				</Box>
			)}

			<RunDialog open={runOpen} onClose={() => setRunOpen(false)} onStarted={load} />
			<BoxDialog name={openBox?.name ?? null} tab={openBox?.tab} onClose={() => setOpenBox(null)} onChange={load} onOpenProject={showProject} />
			<ProjectDialog id={openProject?.id ?? null} tab={openProject?.tab} file={openProject?.file} onClose={() => setOpenProject(null)} onChange={load} onOpenBox={(name, tab) => showBox(name, tab)} />
			<BoxFileDialog mode={fileDialog} onClose={() => setFileDialog('none')} onDone={added} />
		</Box>
	);
}
