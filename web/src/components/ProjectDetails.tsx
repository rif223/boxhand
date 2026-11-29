// One project (= one tsbox.json with one or more boxes), shown in a large dialog on the projects page.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActionIcon, Anchor, Box, Button, Group, Paper, Select, SimpleGrid, Stack, Table, Tabs, Text, Title, Tooltip } from '@mantine/core';
import { api, type Box as BoxT, type CliResult, type Project } from '../lib/api';
import { act, actCli, app, confirmIf, useApp } from '../lib/state';
import { ask } from '../lib/dialogs';
import { usePoll } from '../lib/stats';
import { t } from '../lib/i18n';
import { isolates } from '../lib/drivers';
import { Icon } from './Icon';
import { Dot, HealthBadge, Loading, Output, StateBadge, ToneBadge, boxHealth, toneVar } from './ui';
import { ProjectFiles, type FilesHandle } from './ProjectFiles';
import { BoxSites, type Discardable } from './BoxSites';
import { ProjectHistory } from './ProjectHistory';
import { BigDialog } from './BigDialog';
import type { Closable } from './BoxDetails';

type Tab = 'overview' | 'files' | 'history' | 'settings';
type Def = { limits?: { memory?: string; cpu?: number; pids?: number }; restart?: string; sdks?: Record<string, { grants?: Record<string, string[]> }>; scripts?: Record<string, { entry?: string }> };

function DirtyDot() {
	return <Box component="span" ml={6} style={{ display: 'inline-block', width: 6, height: 6, borderRadius: 9, background: 'var(--bh-warn)' }} />;
}

export function ProjectStatus({ project, running }: { project: { exists: boolean; boxes: unknown[] }; running: number }) {
	if (!project.exists) return <ToneBadge tone="bad">{t('projects.fileMissing')}</ToneBadge>;
	if (project.boxes.length === 0) return <ToneBadge>{t('projects.notStarted')}</ToneBadge>;
	return (
		<ToneBadge tone={running === project.boxes.length ? 'ok' : 'warn'} dot>
			{t('projects.runningCount', { n: running, total: project.boxes.length })}
		</ToneBadge>
	);
}

const ProjectDetails = forwardRef<
	Closable,
	{ id: string; initialTab?: string; initialFile?: string; onClose: () => void; onChange?: () => void; onOpenBox?: (name: string, tab?: string) => void }
>(function ProjectDetails({ id, initialTab = 'overview', initialFile = '', onClose, onChange, onOpenBox }, ref) {
	const a = useApp();
	const [tab, setTab] = useState<Tab>((a.canEdit && ['overview', 'files', 'history', 'settings'].includes(initialTab) ? initialTab : 'overview') as Tab);
	const [project, setProject] = useState<Project | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [output, setOutput] = useState<CliResult | null>(null);
	const [filesDirty, setFilesDirty] = useState(false);
	const [sitesDirty, setSitesDirty] = useState(false);
	const [upping, setUpping] = useState(false);
	const [checking, setChecking] = useState(false);
	const [editSites, setEditSites] = useState<string | null>(null); // box that does not exist yet, edited in the table
	const files = useRef<FilesHandle>(null);
	const sites = useRef<Discardable>(null);
	const unsaved = filesDirty || sitesDirty;
	const [startFile] = useState(initialFile);

	useEffect(() => {
		app.unsaved = unsaved;
	}, [unsaved]);
	useEffect(() => () => void (app.unsaved = false), []);

	async function loadProject() {
		try {
			setProject(await api.project(id));
			setError(null);
		} catch (e) {
			setError((e as Error).message);
		}
	}
	usePoll(loadProject, a.refreshMs, [id]);

	async function leave() {
		if (!unsaved) return true;
		if (!(await ask(t('projects.confirmDiscard')))) return false;
		files.current?.discard();
		sites.current?.discard();
		app.unsaved = false;
		return true;
	}
	const close = async () => (await leave()) && onClose();
	useImperativeHandle(ref, () => ({ close }));

	async function openBox(name: string, boxTab = 'overview') {
		if (!(await leave())) return;
		if (project && project.env !== app.env?.id && !(await app.selectEnv(project.env))) return;
		onOpenBox?.(name, boxTab);
	}

	const projectFile = project ? (project.file.replace(/\\/g, '/').split('/').pop() ?? 'tsbox.json') : 'tsbox.json';
	const running = project ? project.boxes.filter((b) => b.state === 'running').length : 0;

	async function run(act2: 'up' | 'down') {
		const name = project?.name ?? '';
		if (act2 === 'down' && !(await confirmIf(t('projects.confirmDown', { name, n: project?.boxes.length ?? 0 })))) return;
		setBusy(act2);
		setOutput(null);
		const r = await actCli(act2 === 'up' ? t('projects.upDone', { name }) : t('projects.downDone', { name }), () => api.projectAction(id, act2));
		setBusy(null);
		if (r) setOutput(r);
		loadProject();
		app.refresh();
		onChange?.();
	}

	/** Saves pending edits and checks the project file on disk. False = up must not run. */
	async function prepareUp() {
		if (files.current && !(await files.current.save())) {
			setTab('files');
			return false;
		}
		// The open file may be a script, so the project file itself is read back here.
		try {
			const fresh = await api.project(id);
			JSON.parse(fresh.content ?? '');
			return true;
		} catch (e) {
			app.toast(t('projects.invalidFile', { file: projectFile, error: (e as Error).message }), 'bad');
			setTab('files');
			return false;
		}
	}

	/** Type-checks and builds all scripts without starting anything. */
	async function check() {
		if (checking || upping) return;
		setChecking(true);
		try {
			if (!(await prepareUp())) return;
			setOutput(null);
			const r = await actCli(t('projects.checkOk'), () => api.checkProject(id));
			if (r) {
				setOutput(r);
				setTab((x) => (x !== 'files' ? 'overview' : x)); // both show the result
			}
		} finally {
			setChecking(false);
		}
	}

	async function up() {
		if (upping) return;
		setUpping(true);
		try {
			if (await prepareUp()) await run('up');
		} finally {
			setUpping(false);
		}
	}

	async function restored() {
		await loadProject();
		await files.current?.reload();
		onChange?.();
	}

	/** Writes the allowed websites to the project file, optionally followed by Up. */
	async function saveSites(text: string, thenUp: boolean) {
		if (filesDirty) {
			app.toast(t('sites.filesDirty'), 'bad');
			setTab('files');
			return false;
		}
		if (text !== project?.content && !(await act(t('projects.saved'), () => api.writeFile(id, projectFile, text)))) return false;
		await loadProject();
		await files.current?.reload();
		onChange?.();
		if (thenUp) await up();
		return true;
	}

	async function changeEnv(to: string) {
		if (!project || to === project.env) return;
		const from = project.env;
		const nameOf = (envId: string) => app.envs.find((e) => e.id === envId)?.name ?? envId;
		const names = { name: project.name, from: nameOf(from), to: nameOf(to) };
		const question = running > 0 ? t('projects.confirmEnvRunning', { ...names, n: running }) : t('projects.confirmEnv', names);
		if (!(await ask(question))) return; // always asked: running boxes would be left behind
		const stillRunning = running;
		const p = await act(t('projects.saved'), () => api.saveProject(id, { env: to }));
		if (p) {
			setProject(p);
			if (stillRunning > 0) app.toast(t('projects.envChanged', { n: stillRunning, from: names.from }), 'bad');
			onChange?.();
		}
	}

	async function unregister() {
		if (!(await confirmIf(t('projects.confirmUnregister')))) return;
		const ok = await act(t('projects.unregistered'), async () => {
			await api.removeProject(id);
			return true;
		});
		if (!ok) return;
		files.current?.discard();
		app.unsaved = false;
		onChange?.();
		onClose();
	}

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

	if (!project) {
		if (error)
			return (
				<>
					{header(null)}
					<Text ta="center" p="xl">
						{error}
					</Text>
				</>
			);
		return <Loading />;
	}

	// The boxes as the project file defines them, next to what runs.
	let defined: [string, Def][] = [];
	let definedError: string | null = null;
	if (project.content) {
		try {
			defined = Object.entries((JSON.parse(project.content) as { boxes?: Record<string, Def> }).boxes ?? {});
		} catch (e) {
			definedError = (e as Error).message;
		}
	}
	const runtimeOf = (key: string): BoxT | undefined => project.boxes.find((b) => b.labels?.['tsbox.box'] === key) ?? project.boxes.find((b) => b.name === `${project.name}-${key}`);
	const env = app.envs.find((e) => e.id === project.env);
	const boxIsolated = (key: string): boolean | undefined => {
		try {
			const driver = JSON.parse(project.content ?? '')?.boxes?.[key]?.driver;
			return driver ? isolates(driver) : undefined;
		} catch {
			return undefined;
		}
	};
	const noRun = !!busy || upping || checking || !project.exists || !a.info?.cliFound;
	const lastRun = (mah: number) =>
		output && (
			<Paper withBorder radius="md" style={{ overflow: 'hidden', flexShrink: 0 }}>
				<Group justify="space-between" px="sm" py={6} style={{ borderBottom: '1px solid var(--mantine-color-default-border)' }}>
					<Text size="11px" ff="monospace" truncate>
						{output.command.slice(0, 3).join(' ')}
					</Text>
					<Text size="11px" c={toneVar(output.exitCode === 0 ? 'ok' : 'bad')}>
						{t('projects.exit', { code: output.exitCode, duration: output.duration })}
					</Text>
				</Group>
				<Output text={output.output || t('projects.noOutput')} mah={mah} />
			</Paper>
		);

	return (
		<>
			{header(
				<>
					<Box c="var(--mantine-primary-color-filled)" style={{ display: 'flex' }}>
						<Icon name="folder" size={20} />
					</Box>
					<Title order={4}>
						<Text span c="dimmed" fw={400} inherit>
							{t('projects.col.project')}:
						</Text>{' '}
						{project.name}
					</Title>
					<ProjectStatus project={project} running={running} />
				</>,
				a.canEdit && (
					<>
						<Button size="xs" variant="default" leftSection={<Icon name="check" size={14} />} title={t('projects.checkHint')} disabled={noRun} loading={checking} onClick={check}>
							{t('projects.check')}
						</Button>
						<Button size="xs" leftSection={<Icon name="up" size={14} />} disabled={noRun} loading={upping} onClick={up}>
							{filesDirty ? t('projects.saveUp') : t('projects.up')}
						</Button>
						<Button size="xs" variant="default" leftSection={<Icon name="down" size={14} />} disabled={!!busy || upping || project.boxes.length === 0 || !a.info?.cliFound} loading={busy === 'down'} onClick={() => run('down')}>
							{t('projects.down')}
						</Button>
					</>
				)
			)}

			<Tabs value={tab} onChange={(v) => setTab((v as Tab) ?? 'overview')} keepMounted={false} mt="xs" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
				<Tabs.List px="lg">
					<Tabs.Tab value="overview">{t('projects.tab.overview')}</Tabs.Tab>
					{a.canEdit && (
						<>
							<Tabs.Tab value="files">
								{t('projects.tab.files')}
								{filesDirty && <DirtyDot />}
							</Tabs.Tab>
							<Tabs.Tab value="history">{t('projects.tab.history')}</Tabs.Tab>
							<Tabs.Tab value="settings">{t('projects.tab.settings')}</Tabs.Tab>
						</>
					)}
				</Tabs.List>

				<Tabs.Panel value="overview" className="bh-tabs-scroll" px="lg" py="md">
					<SimpleGrid cols={{ base: 1, sm: 2, lg: 4 }}>
						<Paper withBorder radius="md" p="sm">
							<Group gap={6} c="dimmed">
								<Icon name="box" size={14} />
								<Text size="xs">{t('projects.col.boxes')}</Text>
							</Group>
							<Text size="xl" fw={600} mt={4}>
								{running}
								<Text span size="sm" c="dimmed" fw={400}>
									{' '}
									/ {project.boxes.length}
								</Text>
							</Text>
							<Text size="xs" c="dimmed">
								{t('boxes.running')}
							</Text>
						</Paper>
						<Paper withBorder radius="md" p="sm">
							<Group gap={6} c="dimmed">
								<Icon name="layers" size={14} />
								<Text size="xs">{t('projects.env')}</Text>
							</Group>
							<Group gap={6} mt={6}>
								<Dot tone={env?.daemon ? 'ok' : 'idle'} />
								<Text fw={600}>{env?.name ?? project.env}</Text>
							</Group>
						</Paper>
						<Paper withBorder radius="md" p="sm" style={{ gridColumn: 'span 2', minWidth: 0 }}>
							<Group gap={6} c="dimmed">
								<Icon name="folder" size={14} />
								<Text size="xs">{t('projects.col.path')}</Text>
							</Group>
							<Text size="sm" ff="monospace" mt={4} truncate title={project.dir}>
								{project.dir}
							</Text>
							<Text size="xs" c="dimmed" ff="monospace" truncate title={project.file}>
								{projectFile}
							</Text>
						</Paper>
					</SimpleGrid>

					{a.canEdit && (
						<>
							<Text fw={600} size="sm" mt="lg" mb="xs">
								{t('projects.defined', { file: projectFile })}
							</Text>
							{definedError ? (
								<Text size="xs" c={toneVar('bad')}>
									{definedError}
								</Text>
							) : defined.length === 0 ? (
								<Text size="xs" c="dimmed">
									{t('projects.definedEmpty')}
								</Text>
							) : (
								<Paper withBorder radius="md" className="bh-cq" style={{ overflow: 'hidden' }}>
										<Table className="bh-table bh-t-def" verticalSpacing="xs">
											<Table.Thead>
												<Table.Tr>
													<Table.Th>{t('boxes.col.box')}</Table.Th>
													<Table.Th>{t('boxes.col.state')}</Table.Th>
													<Table.Th>{t('boxes.col.scripts')}</Table.Th>
													<Table.Th>{t('projects.col.limits')}</Table.Th>
													<Table.Th>{t('box.restartPolicy')}</Table.Th>
													<Table.Th>{t('box.tab.sites')}</Table.Th>
												</Table.Tr>
											</Table.Thead>
											<Table.Tbody>
												{defined.map(([key, def]) => {
													const rt = runtimeOf(key);
													const scripts = Object.keys(def.scripts ?? {});
													const exposed = !!(def as { expose?: boolean }).expose; // reachable through the gateway at /<box>/
													const lim = [def.limits?.memory, def.limits?.cpu !== undefined ? `${def.limits.cpu} CPU` : '', def.limits?.pids ? `${def.limits.pids} pids` : ''].filter(Boolean).join(' · ');
													return [
														<Table.Tr key={key}>
															<Table.Td>
																{rt ? (
																	<Anchor component="button" fw={500} size="sm" c="var(--mantine-color-text)" title={t('boxes.details')} onClick={() => openBox(rt.name)}>
																		{rt.name}
																	</Anchor>
																) : (
																	<Text size="sm" fw={500}>
																		{project.name}-{key}
																	</Text>
																)}
															</Table.Td>
															<Table.Td>
																{rt ? (
																	<Group gap={6} wrap="nowrap">
																		<StateBadge state={rt.state} />
																		{rt.state === 'running' && <HealthBadge health={boxHealth(rt.scripts)} />}
																	</Group>
																) : (
																	<ToneBadge>{t('projects.notCreated')}</ToneBadge>
																)}
															</Table.Td>
															<Table.Td>
																<Text size="xs" ff="monospace" title={scripts.join(', ')}>
																	{scripts.length}{' '}
																	<Text span c="dimmed" inherit>
																		· {scripts.join(', ')}
																	</Text>
																</Text>
															</Table.Td>
															<Table.Td>
																<Text size="xs" c="dimmed" ff="monospace">
																	{lim || '–'}
																</Text>
															</Table.Td>
															<Table.Td>
																<Text size="xs" c="dimmed" ff="monospace">
																	{def.restart ?? '–'}
																</Text>
															</Table.Td>
															<Table.Td>
																<Anchor
																	component="button"
																	size="xs"
																	c="var(--mantine-color-text)"
																	title={t('sites.edit')}
																	aria-label={t('sites.editFor', { box: key })}
																	onClick={() => (rt ? openBox(rt.name, 'sites') : setEditSites(editSites === key ? null : key))}
																>
																	<Group gap={4} wrap="nowrap" maw={220}>
																		<Text span size="xs" ff="monospace" truncate>
																			{def.sdks?.http?.grants?.host?.join(', ') || t('sites.noneShort')}
																			{exposed && ` · ${t('expose.short')}`}
																		</Text>
																		<Icon name="pencil" size={12} />
																	</Group>
																</Anchor>
															</Table.Td>
														</Table.Tr>,
														editSites === key && !rt && (
															<Table.Tr key={key + '-sites'}>
																<Table.Td colSpan={6} style={{ whiteSpace: 'normal' }}>
																	<BoxSites
																		ref={sites}
																		onDirty={setSitesDirty}
																		content={project.content}
																		boxKey={key}
																		boxName={`${project.name}-${key}`}
																		isolated={boxIsolated(key)}
																		busy={!!busy || upping}
																		onSave={saveSites}
																	/>
																</Table.Td>
															</Table.Tr>
														)
													];
												})}
											</Table.Tbody>
										</Table>
								</Paper>
							)}
						</>
					)}
					{output && (
						<>
							<Text fw={600} size="sm" mt="lg" mb="xs">
								{t('projects.lastRun')}
							</Text>
							{lastRun(256)}
						</>
					)}
				</Tabs.Panel>

				{/* Files: kept mounted (hidden) so unsaved edits survive switching tabs. */}
				{a.canEdit && (
					<Stack gap="sm" className="bh-tabs-scroll" px="lg" py="md" style={{ display: tab === 'files' ? 'flex' : 'none' }}>
						<Box style={{ flex: 1, minHeight: 384 }}>
							<ProjectFiles ref={files} onDirty={setFilesDirty} id={id} projectFile={projectFile} initial={startFile} highlight={startFile ? [startFile] : []} />
						</Box>
						{lastRun(144)}
					</Stack>
				)}

				{a.canEdit && (
					<Tabs.Panel value="history" className="bh-tabs-scroll" px="lg" py="md">
						<ProjectHistory id={id} projectFile={projectFile} active={tab === 'history'} current={project.content} locked={unsaved} onRestored={restored} />
					</Tabs.Panel>
				)}

				<Tabs.Panel value="settings" className="bh-tabs-scroll" px="lg" py="md">
					<Stack maw={680}>
						<Paper withBorder radius="md" p="md">
							<Select label={t('projects.env')} allowDeselect={false} data={app.envs.map((e) => ({ value: e.id, label: e.name }))} value={project.env} onChange={(v) => v && changeEnv(v)} />
						</Paper>
						<Paper withBorder radius="md" p="md">
							<Text size="sm" fw={500}>
								{t('projects.file')}
							</Text>
							<Text size="xs" ff="monospace" mt="xs" style={{ wordBreak: 'break-all' }}>
								{project.file}
							</Text>
						</Paper>
						<Paper withBorder radius="md" p="md">
							<Group justify="space-between">
								<Text size="sm" fw={500}>
									{t('projects.unregister')}
								</Text>
								<Button color="red" variant="light" leftSection={<Icon name="trash" size={14} />} onClick={unregister}>
									{t('projects.unregister')}
								</Button>
							</Group>
						</Paper>
					</Stack>
				</Tabs.Panel>
			</Tabs>
		</>
	);
});

/** A project in a large dialog over the list (id null = closed). */
export function ProjectDialog({
	id,
	tab = 'overview',
	file = '',
	onClose,
	onChange,
	onOpenBox
}: {
	id: string | null;
	tab?: string;
	file?: string;
	onClose: () => void;
	onChange?: () => void;
	onOpenBox?: (name: string, tab?: string) => void;
}) {
	const details = useRef<Closable>(null);
	return (
		<BigDialog opened={!!id} title={t('projects.col.project')} onClose={() => (details.current ? details.current.close() : onClose())}>
			{id && (
				<Stack gap={0} style={{ flex: 1, minHeight: 0 }}>
					<ProjectDetails
						key={id}
						ref={details}
						id={id}
						initialTab={tab}
						initialFile={file}
						onChange={onChange}
						onClose={onClose}
						onOpenBox={(name, boxTab) => {
							onClose();
							onOpenBox?.(name, boxTab);
						}}
					/>
				</Stack>
			)}
		</BigDialog>
	);
}
