// Everything about one box, shown in a large dialog on the projects page.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActionIcon, Anchor, Badge, Box, Button, Group, Paper, SimpleGrid, Stack, Table, Tabs, Text, Title, Tooltip } from '@mantine/core';
import { api, subscribe, ApiError, type HealthCheckResult, type HealthStatus, type Inspect, type Project, type TsboxEvent } from '../lib/api';
import { act, actCli, app, eventPath, useApp } from '../lib/state';
import { ask } from '../lib/dialogs';
import { useLiveStats, useNow } from '../lib/stats';
import { bytes, cores, dateTime, since, isFailure, relative } from '../lib/format';
import { t, tx, txDetail } from '../lib/i18n';
import { belongsTo, scriptFiles } from '../lib/boxfiles';
import { httpHosts, routePaths } from '../lib/hosts';
import { BoxSites, DirIcon, type Discardable } from './BoxSites';
import { BoxLimits } from './BoxLimits';
import { BoxUpdate } from './BoxUpdate';
import { EmitDialog } from './EmitDialog';
import { BoxScriptDialog } from './BoxScriptDialog';
import { BoxActions } from './BoxActions';
import { LogViewer } from './LogViewer';
import { EventList } from './EventList';
import { Icon } from './Icon';
import { HealthBadge, Loading, Sparkline, StateBadge, ToneBadge, boxHealth, toneVar } from './ui';
import { BigDialog } from './BigDialog';

export interface Closable {
	close: () => void;
}

const TABS = ['overview', 'logs', 'sites', 'limits', 'events', 'inspect'] as const;
type Tab = (typeof TABS)[number];

function DirtyDot() {
	return <Box component="span" ml={6} style={{ display: 'inline-block', width: 6, height: 6, borderRadius: 9, background: 'var(--bh-warn)' }} />;
}

const BoxDetails = forwardRef<
	Closable,
	{ name: string; initialTab?: string; onClose: () => void; onChange?: () => void; onOpenProject?: (id: string, tab: string, file?: string) => void }
>(function BoxDetails({ name, initialTab = 'overview', onClose, onChange, onOpenProject }, ref) {
	const a = useApp();
	const [tab, setTab] = useState<Tab>((TABS as readonly string[]).includes(initialTab) ? (initialTab as Tab) : 'overview');
	const [box, setBox] = useState<Inspect | null>(null);
	const [notFound, setNotFound] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [events, setEvents] = useState<TsboxEvent[]>([]);
	const [project, setProject] = useState<Project | null>(null);
	const [sitesDirty, setSitesDirty] = useState(false);
	const [limitsDirty, setLimitsDirty] = useState(false);
	const [upping, setUpping] = useState(false);
	const [emitOpen, setEmitOpen] = useState(false);
	const [openScript, setOpenScript] = useState<string | null>(null);
	const [checks, setChecks] = useState<Record<string, HealthCheckResult>>({});
	const [checking, setChecking] = useState(false);
	const sites = useRef<Discardable>(null);
	const limits = useRef<Discardable>(null);
	const now = useNow();
	const live = useLiveStats(name, a.daemonUp);
	const unsaved = sitesDirty || limitsDirty;

	useEffect(() => {
		app.unsaved = unsaved;
	}, [unsaved]);
	useEffect(() => () => void (app.unsaved = false), []);

	/** Asks before throwing away unsaved edits. Returns false if the user wants to stay. */
	async function leave() {
		if (!unsaved) return true;
		if (!(await ask(t('projects.confirmDiscard')))) return false;
		sites.current?.discard();
		limits.current?.discard();
		app.unsaved = false;
		return true;
	}
	useImperativeHandle(ref, () => ({ close: async () => (await leave()) && onClose() }));

	async function load() {
		try {
			const b = await api.inspect(name);
			setBox(b);
			setError(null);
			setNotFound(false);
			return b;
		} catch (e) {
			if (e instanceof ApiError && e.code === 'not_found') {
				setNotFound(true);
				setBox(null);
			} else setError((e as Error).message);
			return null;
		}
	}

	// The tsbox.json this box comes from (with its content, to find the box's scripts).
	async function loadProject(labels: Record<string, string> | undefined) {
		if (!labels?.['tsbox.project']) return;
		try {
			const ps = await api.projects();
			const p = ps.find((p) => p.env === app.env?.id && belongsTo(labels, p, app.info?.os));
			setProject(p ? await api.project(p.id) : null);
		} catch {
			setProject(null);
		}
	}

	useEffect(() => {
		if (!a.daemonUp) return;
		load().then((b) => loadProject(b?.labels));
		const poll = setInterval(load, 4000);
		const ev = eventPath('168h', name);
		let timer: ReturnType<typeof setTimeout>;
		const unsub = subscribe<TsboxEvent>(ev.path, (e) => {
			if (!ev.accept(e)) return;
			setEvents((list) => [e, ...list].slice(0, 500));
			clearTimeout(timer);
			timer = setTimeout(load, 300);
		});
		return () => {
			clearInterval(poll);
			clearTimeout(timer);
			unsub();
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [a.daemonUp, name]);

	/** Writes the project file (websites, limits), optionally followed by Up. */
	async function saveFile(text: string, thenUp: boolean) {
		if (!project) return false;
		const p = project;
		const file = p.file.replace(/\\/g, '/').split('/').pop() ?? 'tsbox.json';
		if (text !== p.content && !(await act(t('projects.saved'), () => api.writeFile(p.id, file, text)))) return false;
		await loadProject(box?.labels);
		if (thenUp) {
			setUpping(true);
			await actCli(t('projects.upDone', { name: p.name }), () => api.projectAction(p.id, 'up'));
			setUpping(false);
			await load();
			app.refresh();
		}
		onChange?.();
		return true;
	}

	/** Runs the health checks of the running box now and keeps the result per script. */
	async function checkHealth() {
		setChecking(true);
		const r = await act(t('health.checked'), () => api.checkHealth(name));
		setChecking(false);
		if (r) setChecks(Object.fromEntries(r.results.map((x) => [x.script, x])));
		await load();
	}

	const close = async () => (await leave()) && onClose();
	const header = (children: React.ReactNode, right?: React.ReactNode) => (
		<Group px="lg" pt="md" pb={4} gap="sm" wrap="wrap">
			{children}
			<Group ml="auto" gap="xs">
				{right}
				<Tooltip label={t('boxes.closePanel')}>
					<ActionIcon variant="subtle" color="gray" aria-label={t('boxes.closePanel')} onClick={close}>
						<Icon name="x" size={18} />
					</ActionIcon>
				</Tooltip>
			</Group>
		</Group>
	);

	if (!box) {
		if (!a.daemonUp)
			return (
				<>
					{header(<Text fw={600}>{name}</Text>)}
					<Text ta="center" p="xl" c="dimmed">
						{t('env.noDaemonTitle')}
					</Text>
				</>
			);
		if (notFound || error)
			return (
				<>
					{header(<Text fw={600}>{name}</Text>)}
					<Text ta="center" p="xl">
						{notFound ? t('box.notFound') : error}
					</Text>
				</>
			);
		return <Loading />;
	}

	const st = live.latest[name];
	const hist = live.history[name];
	const scriptStats = Object.fromEntries((st?.stats.scripts ?? []).map((s) => [s.name, s]));
	const spec = box.spec as any; // eslint-disable-line @typescript-eslint/no-explicit-any
	const myScripts = scriptFiles(project?.content, box.labels?.['tsbox.box']);
	const boxKey = box.labels?.['tsbox.box'] ?? '';
	const allowed = httpHosts(spec?.sdks);
	const incoming = routePaths(box.name, box.endpoints, spec?.expose ?? box.expose);
	let canEditSites = false;
	if (a.canEdit && project?.content && boxKey) {
		try {
			canEditSites = !!JSON.parse(project.content).boxes?.[boxKey];
		} catch {
			canEditSites = false;
		}
	}
	// Boxes of an editable project change their limits in tsbox.json; all others in place (tsbox update).
	const showLimits = canEditSites || a.canEdit;
	const shownTab: Tab = tab === 'limits' && !showLimits ? 'overview' : tab;
	const hasInbox = (spec?.sdks ?? []).some((s: { name: string }) => s.name === 'inbox');
	const meta = [project ? `${t('projects.col.project')} ${project.name}` : '', box.state === 'running' ? t('box.runningFor', { t: since(box.started, now) }) : ''].filter(Boolean).join(' · ');

	return (
		<>
			{header(
				<>
					<Box c="var(--mantine-primary-color-filled)" style={{ display: 'flex' }}>
						<Icon name="box" size={20} />
					</Box>
					<Title order={4}>{box.name}</Title>
					<StateBadge state={box.state} />
					{box.state === 'running' && <HealthBadge health={boxHealth(box.scripts)} />}
					<Text size="xs" c="dimmed">
						{meta}
					</Text>
				</>,
				a.canEdit && (
					<Group gap={6}>
						{hasInbox && box.state === 'running' && (
							<Button size="xs" variant="default" leftSection={<Icon name="send" size={14} />} onClick={() => setEmitOpen(true)}>
								{t('emit.button')}
							</Button>
						)}
						<BoxActions box={box} onChange={() => (load(), onChange?.())} />
					</Group>
				)
			)}
			<BoxScriptDialog box={box.name} script={openScript} onClose={() => setOpenScript(null)} onUpdated={() => (load(), onChange?.())} />
			<EmitDialog box={box.name} scripts={box.scripts.map((s) => s.name)} open={emitOpen} onClose={() => setEmitOpen(false)} />
			{box.error && (
				<Text px="lg" size="xs" ff="monospace" c={box.state === 'quarantined' ? 'dimmed' : toneVar('bad')}>
					{txDetail(box.error)}
				</Text>
			)}

			<Tabs value={shownTab} onChange={(v) => setTab((v as Tab) ?? 'overview')} keepMounted={false} mt="xs" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
				<Tabs.List px="lg">
					<Tabs.Tab value="overview">{t('box.tab.overview')}</Tabs.Tab>
					<Tabs.Tab value="logs">{t('box.tab.logs')}</Tabs.Tab>
					<Tabs.Tab value="sites">
						{t('box.tab.sites')}
						{sitesDirty && <DirtyDot />}
					</Tabs.Tab>
					{showLimits && (
						<Tabs.Tab value="limits">
							{t('box.tab.limits')}
							{limitsDirty && <DirtyDot />}
						</Tabs.Tab>
					)}
					<Tabs.Tab value="events">{t('box.tab.events')}</Tabs.Tab>
					<Tabs.Tab value="inspect">{t('box.tab.inspect')}</Tabs.Tab>
				</Tabs.List>

				<Tabs.Panel value="overview" className="bh-tabs-scroll" px="lg" py="md">
					<SimpleGrid cols={{ base: 1, md: 3 }}>
						<Paper withBorder radius="md" pt="md" px="md" style={{ overflow: 'hidden' }}>
							<Group justify="space-between">
								<Text size="xs" c="dimmed" fw={600} tt="uppercase">
									{t('boxes.cpu')}
								</Text>
								<Text size="xs" c="dimmed">
									{t('box.limit', { v: box.limits.cpu ? t('box.cores', { n: box.limits.cpu }) : '∞' })}
								</Text>
							</Group>
							<Text size="xl" fw={600} mt={4}>
								{cores(st?.stats.cpuCores)}
							</Text>
							<Box mx="-md" mt="xs">
								<Sparkline values={hist?.cpu ?? []} max={box.limits.cpu || 0} height={64} label={t('boxes.cpu')} />
							</Box>
						</Paper>
						<Paper withBorder radius="md" pt="md" px="md" style={{ overflow: 'hidden' }}>
							<Group justify="space-between">
								<Text size="xs" c="dimmed" fw={600} tt="uppercase">
									{t('boxes.memory')}
								</Text>
								<Text size="xs" c="dimmed">
									{t('box.limit', { v: bytes(box.limits.memory) })}
								</Text>
							</Group>
							<Text size="xl" fw={600} mt={4}>
								{bytes(st?.stats.memory)}{' '}
								<Text span size="sm" c="dimmed" fw={400}>
									{t('box.peak', { v: bytes(st?.stats.memoryPeak) })}
								</Text>
							</Text>
							<Box mx="-md" mt="xs">
								<Sparkline values={hist?.mem ?? []} max={box.limits.memory} height={64} color="var(--mantine-color-teal-filled)" label={t('boxes.memory')} />
							</Box>
						</Paper>
						<Paper withBorder radius="md" p="md">
							<Text size="xs" c="dimmed" fw={600} tt="uppercase" mb="xs">
								{t('box.resources')}
							</Text>
							<Table withRowBorders={false} verticalSpacing={3} horizontalSpacing={0} fz="sm">
								<Table.Tbody>
									<KV k={t('box.processes')} v={`${st?.stats.pids ?? '–'} / ${box.limits.pids || '∞'}`} />
									<KV k={t('box.oomKills')} v={<Text span c={st?.stats.oomKills ? toneVar('bad') : undefined}>{st?.stats.oomKills ?? 0}</Text>} />
									<KV k={t('box.restartPolicy')} v={<Text span ff="monospace" size="xs">{`${spec?.restart?.mode ?? '–'}${spec?.restart?.maxFailures ? `:${spec.restart.maxFailures}` : ''}`}</Text>} />
									<KV k={t('run.driver')} v={<DriverLabel driver={box.driver} isolated={box.isolated} />} />
									<KV k={t('box.profile')} v={<Text span ff="monospace" size="xs">{box.profile || 'default'}</Text>} />
									<KV k={t('box.created')} v={<Text span size="xs">{dateTime(box.created)}</Text>} />
								</Table.Tbody>
							</Table>
						</Paper>
					</SimpleGrid>

					<Paper withBorder radius="md" mt="md" className="bh-cq" style={{ overflow: 'hidden' }}>
						<Group justify="space-between" px="md" py={6} mih={44} style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
							<Text fw={600} size="sm">
								{t('box.scripts')}
							</Text>
							{a.canEdit && box.state === 'running' && (
								<Button size="xs" variant="default" leftSection={<Icon name="heartbeat" size={14} />} loading={checking} onClick={checkHealth}>
									{t('health.checkNow')}
								</Button>
							)}
						</Group>
						<Table className="bh-table bh-t-scr" verticalSpacing="xs" highlightOnHover>
								<Table.Thead>
									<Table.Tr>
										<Table.Th>{t('box.col.script')}</Table.Th>
										<Table.Th>{t('boxes.col.state')}</Table.Th>
										<Table.Th>{t('health.col')}</Table.Th>
										<Table.Th>{t('boxes.col.cpu')}</Table.Th>
										<Table.Th>RSS</Table.Th>
										<Table.Th>{t('box.col.heap')}</Table.Th>
										<Table.Th>{t('box.col.threads')}</Table.Th>
										<Table.Th>{t('boxes.col.restarts')}</Table.Th>
										<Table.Th>{t('box.col.lastExit')}</Table.Th>
									</Table.Tr>
								</Table.Thead>
								<Table.Tbody>
									{box.scripts.map((s) => {
										const m = scriptStats[s.name];
										return (
											<Table.Tr key={s.name}>
												<Table.Td>
													<Text size="sm" fw={500}>
														{s.name}
													</Text>
													<Text size="xs" c="dimmed" ff="monospace" title={s.sha256}>
														{project && myScripts[s.name] ? `${myScripts[s.name]} · ` : ''}
														{s.sha256.slice(0, 12)}
													</Text>
													{!project && a.canEdit && (
														<Anchor component="button" size="xs" onClick={() => setOpenScript(s.name)}>
															<Group gap={4}>
																<Icon name="code" size={12} />
																{t('box.openScript')}
															</Group>
														</Anchor>
													)}
													{project && a.canEdit && (
														<Anchor
															component="button"
															size="xs"
															onClick={async () => (await leave()) && onOpenProject?.(project.id, 'files', myScripts[s.name])}
														>
															<Group gap={4}>
																<Icon name="pencil" size={12} />
																{t('box.editInProject')}
															</Group>
														</Anchor>
													)}
												</Table.Td>
												<Table.Td>
													<StateBadge state={s.state} />
													{!!s.droppedLogLines && (
														<Text size="xs" c={toneVar('warn')} mt={2}>
															{t('box.droppedLines', { n: s.droppedLogLines })}
														</Text>
													)}
												</Table.Td>
												<Table.Td style={{ whiteSpace: 'normal' }}>
													<HealthCell health={s.health} check={checks[s.name]} now={now} />
												</Table.Td>
												<Table.Td>{m ? cores(m.cpuCores) : '–'}</Table.Td>
												<Table.Td>{m ? bytes(m.rss) : '–'}</Table.Td>
												<Table.Td>{m ? bytes(m.heapUsed) : '–'}</Table.Td>
												<Table.Td>{m?.threads ?? '–'}</Table.Td>
												<Table.Td c={s.restarts ? toneVar('warn') : undefined}>{s.restarts}</Table.Td>
												<Table.Td style={{ whiteSpace: 'normal' }}>
													{s.lastExit ? (
														<>
															<Text size="xs" c={isFailure(s.lastExit.reason) ? toneVar('bad') : undefined}>
																{tx('reason', s.lastExit.reason)}
																{s.lastExit.code ? ` (${s.lastExit.code})` : ''}
															</Text>
															<Text size="xs" c="dimmed">
																{dateTime(s.lastExit.at)}
															</Text>
															{s.lastExit.detail && (
																<Text size="xs" c="dimmed" ff="monospace" style={{ wordBreak: 'break-all' }}>
																	{txDetail(s.lastExit.detail)}
																</Text>
															)}
														</>
													) : (
														<Text size="xs" c="dimmed">
															–
														</Text>
													)}
												</Table.Td>
											</Table.Tr>
										);
									})}
								</Table.Tbody>
							</Table>
					</Paper>

					<SimpleGrid cols={{ base: 1, md: 2 }} mt="md">
						<Paper withBorder radius="md" p="md">
							<Text fw={600} size="sm" mb="xs">
								{t('box.labels')}
							</Text>
							{box.labels && Object.keys(box.labels).length ? (
								<Table withRowBorders={false} verticalSpacing={2} horizontalSpacing={0} fz="xs" ff="monospace">
									<Table.Tbody>
										{Object.entries(box.labels).map(([k, v]) => (
											<Table.Tr key={k}>
												<Table.Td c="dimmed" pr="md" style={{ whiteSpace: 'nowrap', verticalAlign: 'top' }}>
													{k}
												</Table.Td>
												<Table.Td style={{ wordBreak: 'break-all' }}>{v}</Table.Td>
											</Table.Tr>
										))}
									</Table.Tbody>
								</Table>
							) : (
								<Text size="sm" c="dimmed">
									{t('common.none')}
								</Text>
							)}
						</Paper>
						<Paper withBorder radius="md" p="md">
							<Text fw={600} size="sm" mb="xs">
								{t('box.sdks')}
							</Text>
							{spec?.sdks?.length ? (
								<>
									<Group gap={6}>
										{spec.sdks.map((sdk: { name: string }) => (
											<ToneBadge key={sdk.name} tone="busy">
												{sdk.name}
											</ToneBadge>
										))}
									</Group>
									<Text size="xs" mt="sm">
										<Text span c="dimmed">
											{t('sites.outgoing')}:
										</Text>{' '}
										<Text span ff="monospace">
											{allowed.length ? allowed.join(', ') : t('sites.noneShort')}
										</Text>
									</Text>
									{incoming.length > 0 && (
										<Text size="xs" mt={4}>
											<Text span c="dimmed">
												{t('expose.reach')}:
											</Text>{' '}
											<Text span ff="monospace">
												{incoming.join(', ')}
											</Text>
										</Text>
									)}
									{!!box.envSecrets?.length && (
										<Text size="xs" c="dimmed" mt="sm">
											{t('box.secrets', { names: box.envSecrets.join(', ') })}
										</Text>
									)}
								</>
							) : (
								<Text size="sm" c="dimmed">
									{t('common.none')}
								</Text>
							)}
						</Paper>
					</SimpleGrid>
				</Tabs.Panel>

				<Tabs.Panel value="logs" className="bh-tabs-scroll" px="lg" py="md">
					<LogViewer box={box.name} scripts={box.scripts.map((s) => s.name)} height="100%" />
				</Tabs.Panel>

				{/* Kept mounted (hidden) so unsaved edits survive switching tabs. */}
				<Box className="bh-tabs-scroll" px="lg" py="md" style={{ display: shownTab === 'sites' ? undefined : 'none' }}>
					{canEditSites ? (
						<BoxSites
							ref={sites}
							onDirty={setSitesDirty}
							content={project?.content}
							boxKey={boxKey}
							running={box.state === 'running' ? httpHosts(box.sdks) : null}
							boxName={box.name}
							runningExpose={box.state === 'running' ? !!box.expose : undefined}
							isolated={box.isolated}
							busy={upping}
							onSave={saveFile}
						/>
					) : (
						<Stack gap="sm" maw={760}>
						<Paper withBorder radius="md" p="md">
							<Group gap="xs">
								<DirIcon dir="outbound" />
								<Text size="sm" fw={600}>
									{t('sites.outgoing')}
								</Text>
							</Group>
							{allowed.length ? (
								<Group gap={6} mt="sm">
									{allowed.map((h) => (
										<Badge key={h} variant="default" tt="none" ff="monospace">
											{h}
										</Badge>
									))}
								</Group>
							) : (
								<Text size="xs" c="dimmed" mt="xs">
									{t('sites.none')}
								</Text>
							)}
						</Paper>
						<Paper withBorder radius="md" p="md">
							<Group gap="xs">
								<DirIcon dir="inbound" />
								<Text size="sm" fw={600}>
									{t('sites.incoming')}
								</Text>
							</Group>
							{incoming.length ? (
								<Group gap={6} mt="sm">
									{incoming.map((p) => (
										<Badge key={p} variant="default" tt="none" ff="monospace">
											{p}
										</Badge>
									))}
								</Group>
							) : (
								<Text size="xs" c="dimmed" mt="xs">
									{t('expose.none')}
								</Text>
							)}
						</Paper>
						</Stack>
					)}
				</Box>
				{showLimits && (
					<Box className="bh-tabs-scroll" px="lg" py="md" style={{ display: shownTab === 'limits' ? undefined : 'none' }}>
						{canEditSites ? (
							<BoxLimits ref={limits} onDirty={setLimitsDirty} content={project?.content} boxKey={boxKey} spec={box.state === 'running' ? spec : null} busy={upping} onSave={saveFile} />
						) : (
							<BoxUpdate ref={limits} box={box} onDirty={setLimitsDirty} onDone={() => (load(), onChange?.())} />
						)}
					</Box>
				)}

				<Tabs.Panel value="events" className="bh-tabs-scroll" px="lg" py="md">
					<Paper withBorder radius="md" style={{ overflow: 'hidden' }}>
						<EventList events={events} showBox={false} />
					</Paper>
				</Tabs.Panel>

				<Tabs.Panel value="inspect" className="bh-tabs-scroll" px="lg" py="md">
					<Box component="pre" className="bh-pre" m={0}>
						{JSON.stringify(box, null, 2)}
					</Box>
				</Tabs.Panel>
			</Tabs>
		</>
	);
});

const checkTone = { ok: 'ok', fail: 'bad', none: 'idle', not_running: 'idle' } as const;

/** Health of a script and the result of the last "check now". */
function HealthCell({ health, check, now }: { health?: HealthStatus; check?: HealthCheckResult; now: number }) {
	if (!health && !check)
		return (
			<Text size="xs" c="dimmed">
				–
			</Text>
		);
	return (
		<Stack gap={2}>
			<Group gap={6} wrap="nowrap">
				{health ? <HealthBadge health={health} /> : null}
				{health?.lastCheck && (
					<Text size="xs" c="dimmed" title={dateTime(health.lastCheck)}>
						{relative(health.lastCheck, now)}
					</Text>
				)}
			</Group>
			{health?.state === 'unhealthy' && health.lastError && !check && (
				<Text size="xs" c={toneVar('bad')} ff="monospace" style={{ wordBreak: 'break-word' }}>
					{health.lastError}
				</Text>
			)}
			{check && (
				<Text size="xs" c={toneVar(checkTone[check.result as keyof typeof checkTone] ?? 'idle')} style={{ wordBreak: 'break-word' }}>
					{t(`health.result.${check.result}` as 'health.result.ok')}
					{check.tookMs !== undefined ? ` · ${check.tookMs} ms` : ''}
					{check.message ? ` · ${check.message}` : ''}
				</Text>
			)}
		</Stack>
	);
}

function KV({ k, v }: { k: string; v: React.ReactNode }) {
	return (
		<Table.Tr>
			<Table.Td c="dimmed" pr="md">
				{k}
			</Table.Td>
			<Table.Td>{v}</Table.Td>
		</Table.Tr>
	);
}

export function DriverLabel({ driver, isolated }: { driver: string; isolated: boolean }) {
	return (
		<Tooltip label={isolated ? t('envs.isolated') : t('envs.noIsolation')}>
			<Group gap={3} wrap="nowrap" display="inline-flex" style={{ verticalAlign: 'middle' }}>
				<Box c={toneVar(isolated ? 'ok' : 'warn')} style={{ display: 'flex' }}>
					<Icon name={isolated ? 'shield' : 'alert'} size={12} />
				</Box>
				<Text span size="xs" ff="monospace" c="dimmed">
					{driver}
				</Text>
			</Group>
		</Tooltip>
	);
}

/** A box in a large dialog over the list (name null = closed). */
export function BoxDialog({
	name,
	tab = 'overview',
	onClose,
	onChange,
	onOpenProject
}: {
	name: string | null;
	tab?: string;
	onClose: () => void;
	onChange?: () => void;
	onOpenProject?: (id: string, tab: string, file?: string) => void;
}) {
	const details = useRef<Closable>(null);
	return (
		<BigDialog opened={!!name} title={name ?? ''} onClose={() => (details.current ? details.current.close() : onClose())}>
			{name && (
				<Stack gap={0} style={{ flex: 1, minHeight: 0 }}>
					<BoxDetails
						key={name}
						ref={details}
						name={name}
						initialTab={tab}
						onChange={onChange}
						onClose={onClose}
						onOpenProject={(id, t, f) => {
							onClose();
							onOpenProject?.(id, t, f);
						}}
					/>
				</Stack>
			)}
		</BigDialog>
	);
}
