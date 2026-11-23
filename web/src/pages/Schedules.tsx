import { useEffect, useState } from 'react';
import { Autocomplete, Box, Button, Checkbox, Group, Modal, Paper, Select, SimpleGrid, Stack, Switch, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { api, type Box as BoxT, type Project, type Schedule } from '../lib/api';
import { act, app, confirmIf, useApp } from '../lib/state';
import { usePoll, useNow } from '../lib/stats';
import { dateTime, describeCron, relative } from '../lib/format';
import { t, tx } from '../lib/i18n';
import { Icon } from '../components/Icon';
import { Act, Dot, Empty, Loading, PageHeader, ToneBadge } from '../components/ui';

const actions: Schedule['action'][] = ['box.start', 'box.stop', 'box.restart', 'project.up', 'project.down'];
const actionIcon = (a: string) => (a.endsWith('start') || a.endsWith('up') ? 'play' : a.endsWith('stop') || a.endsWith('down') ? 'stop' : 'restart');

export function Schedules() {
	const a = useApp();
	const [schedules, setSchedules] = useState<Schedule[]>([]);
	const [loaded, setLoaded] = useState(false);
	const [projects, setProjects] = useState<Project[]>([]);
	const [boxes, setBoxes] = useState<BoxT[]>([]);
	const [busy, setBusy] = useState<string | null>(null);
	const [query, setQuery] = useState('');
	const [actionFilter, setActionFilter] = useState('');
	const [editing, setEditing] = useState<Partial<Schedule> | null>(null);
	const now = useNow(30000);
	const isBox = !!editing?.action?.startsWith('box.');

	async function load() {
		try {
			setSchedules(await api.schedules());
		} catch (e) {
			app.toast((e as Error).message, 'bad');
		}
		setLoaded(true);
	}
	usePoll(load, a.refreshMs);
	useEffect(() => {
		api.projects().then(setProjects).catch(() => {});
	}, []);

	// Boxes of the environment chosen in the form (for the suggestion list).
	const formEnv = editing?.env;
	useEffect(() => {
		if (!isBox || !formEnv) return;
		fetch(`/api/boxes?all=1&env=${encodeURIComponent(formEnv)}`)
			.then((r) => (r.ok ? r.json() : []))
			.then(setBoxes)
			.catch(() => setBoxes([]));
	}, [isBox, formEnv]);

	const newSchedule = () => setEditing({ name: '', cron: '0 3 * * *', action: 'box.restart', env: app.env?.id, target: '', enabled: true });
	const set = (patch: Partial<Schedule>) => setEditing((e) => (e ? { ...e, ...patch } : e));

	async function save(e: React.FormEvent) {
		e.preventDefault();
		if (!editing) return;
		const r = await act(t('sched.saved'), () => api.saveSchedule(editing));
		if (r) {
			setEditing(null);
			load();
		}
	}
	async function toggle(s: Schedule) {
		await act(t('sched.saved'), () => api.saveSchedule({ ...s, enabled: !s.enabled }));
		load();
	}
	const targetLabel = (s: Schedule) => (s.action.startsWith('project.') ? (projects.find((p) => p.id === s.target)?.name ?? s.target) : s.target);
	async function runNow(s: Schedule) {
		// Starting is harmless; stop, restart and down interrupt running boxes.
		if (!['box.start', 'project.up'].includes(s.action) && !(await confirmIf(t('sched.confirmRun', { name: s.name, action: tx('action', s.action), target: targetLabel(s) })))) return;
		setBusy(s.id);
		await act(t('sched.ran'), () => api.runSchedule(s.id));
		setBusy(null);
		load();
	}
	async function remove(s: Schedule) {
		if (!(await confirmIf(t('sched.confirmRemove', { name: s.name })))) return;
		await act(t('sched.removed'), () => api.removeSchedule(s.id));
		load();
	}
	const envName = (id?: string) => (id ? (app.envs.find((e) => e.id === id)?.name ?? id) : '');
	const shown = schedules.filter((s) => (!actionFilter || s.action === actionFilter) && (!query || [s.name, s.target, targetLabel(s)].some((x) => x.toLowerCase().includes(query.toLowerCase()))));

	return (
		<Box className="bh-page">
			<PageHeader icon="clock" title={t('sched.title')} count={schedules.length}>
				<Button variant="default" leftSection={<Icon name="refresh" size={14} />} onClick={load}>
					{t('dash.refresh')}
				</Button>
				{a.canEdit && (
					<Button leftSection={<Icon name="plus" size={14} />} onClick={newSchedule}>
						{t('sched.add')}
					</Button>
				)}
			</PageHeader>
			<Group gap="sm" mb="sm">
				<TextInput w={240} placeholder={t('common.search')} leftSection={<Icon name="search" size={14} />} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
				<Select
					w={220}
					allowDeselect={false}
					value={actionFilter}
					onChange={(v) => setActionFilter(v ?? '')}
					data={[{ value: '', label: `${t('sched.action')}: ${t('dash.all')}` }, ...actions.map((x) => ({ value: x, label: tx('action', x) }))]}
				/>
			</Group>
			<Paper withBorder radius="md" className="bh-fill bh-cq">
				{!loaded ? (
					<Loading />
				) : schedules.length > 0 && shown.length === 0 ? (
					<Empty icon="search" title={t('common.noMatch')} />
				) : shown.length === 0 ? (
					<Empty icon="clock" title={t('sched.empty')}>
						{a.canEdit && (
							<Button mt="xs" leftSection={<Icon name="plus" size={14} />} onClick={newSchedule}>
								{t('sched.add')}
							</Button>
						)}
					</Empty>
				) : (
					<Table className="bh-table bh-t-sched" verticalSpacing="xs" highlightOnHover>
						<Table.Thead>
							<Table.Tr>
								<Table.Th>{t('sched.name')}</Table.Th>
								<Table.Th>{t('sched.target')}</Table.Th>
								<Table.Th>{t('sched.cron')}</Table.Th>
								<Table.Th>{t('sched.last')}</Table.Th>
								<Table.Th>{t('sched.next')}</Table.Th>
								<Table.Th>{t('sched.enabled')}</Table.Th>
								<Table.Th ta="right">{t('boxes.col.actions')}</Table.Th>
							</Table.Tr>
						</Table.Thead>
						<Table.Tbody>
							{shown.map((s) => (
								<Table.Tr key={s.id} style={{ opacity: s.enabled ? 1 : 0.6 }}>
									<Table.Td>
										<Text size="sm" fw={500}>
											{s.name}
										</Text>
										<Group gap={4} c="dimmed">
											<Icon name={actionIcon(s.action)} size={12} />
											<Text size="11px">{tx('action', s.action)}</Text>
										</Group>
									</Table.Td>
									<Table.Td>
										<Text size="xs" ff="monospace">
											{targetLabel(s)}
										</Text>
										{s.env && s.action.startsWith('box.') && (
											<Text size="11px" c="dimmed">
												{envName(s.env)}
											</Text>
										)}
									</Table.Td>
									<Table.Td>
										<Group gap={4}>
											<Icon name="clock" size={13} />
											<Text size="xs">{describeCron(s.cron)}</Text>
										</Group>
										<Text size="10px" c="dimmed" ff="monospace">
											{s.cron}
										</Text>
									</Table.Td>
									<Table.Td>
										{s.lastRun ? (
											<>
												<Group gap={6}>
													<Dot tone={s.lastOk ? 'ok' : 'bad'} />
													<Tooltip label={dateTime(s.lastRun)}>
														<Text size="xs">{relative(s.lastRun, now)}</Text>
													</Tooltip>
												</Group>
												{s.lastResult && (
													<Text size="11px" c="dimmed" truncate maw={240} title={s.lastResult}>
														{s.lastResult}
													</Text>
												)}
											</>
										) : (
											<Text size="xs" c="dimmed">
												{t('sched.never')}
											</Text>
										)}
									</Table.Td>
									<Table.Td>
										{s.enabled ? (
											<Tooltip label={dateTime(s.next)}>
												<Text size="xs">{relative(s.next, now)}</Text>
											</Tooltip>
										) : (
											<ToneBadge>{t('sched.paused')}</ToneBadge>
										)}
									</Table.Td>
									<Table.Td>
										<Switch size="sm" checked={s.enabled} disabled={!a.canEdit} onChange={() => toggle(s)} aria-label={t('sched.enabled')} />
									</Table.Td>
									<Table.Td>
										{a.canEdit && (
											<Group gap={2} justify="flex-end" wrap="nowrap">
												<Act icon="play" label={t('sched.runNow')} loading={busy === s.id} onClick={() => runNow(s)} />
												<Act icon="pencil" label={t('sched.edit')} onClick={() => setEditing({ ...s })} />
												<Act icon="trash" label={t('common.remove')} color="red" onClick={() => remove(s)} />
											</Group>
										)}
									</Table.Td>
								</Table.Tr>
							))}
						</Table.Tbody>
					</Table>
				)}
			</Paper>

			<Modal opened={!!editing} onClose={() => setEditing(null)} title={editing?.id ? t('sched.edit') : t('sched.add')} size="lg" centered>
				{editing && (
					<form onSubmit={save}>
						<Stack>
							<TextInput label={t('sched.name')} required value={editing.name ?? ''} onChange={(e) => set({ name: e.currentTarget.value })} placeholder={t('sched.namePlaceholder')} />
							<SimpleGrid cols={{ base: 1, sm: 2 }}>
								<Select label={t('sched.action')} allowDeselect={false} data={actions.map((x) => ({ value: x, label: tx('action', x) }))} value={editing.action} onChange={(v) => set({ action: v as Schedule['action'], target: '' })} />
								{isBox ? (
									<Select label={t('env.label')} allowDeselect={false} data={a.envs.map((e) => ({ value: e.id, label: e.name }))} value={editing.env ?? null} onChange={(v) => set({ env: v ?? undefined, target: '' })} />
								) : (
									<Select
										label={t('sched.target')}
										required
										allowDeselect={false}
										placeholder="–"
										data={projects.map((p) => ({ value: p.id, label: `${p.name} · ${envName(p.env)}` }))}
										value={editing.target || null}
										onChange={(v) => set({ target: v ?? '' })}
									/>
								)}
							</SimpleGrid>
							{isBox && (
								<Autocomplete label={t('sched.target')} required classNames={{ input: 'bh-mono' }} data={[...new Set(boxes.map((b) => b.name))]} value={editing.target ?? ''} onChange={(v) => set({ target: v })} placeholder="demo-worker" />
							)}
							<Group align="flex-end" gap="md">
								<TextInput label={t('sched.cron')} required classNames={{ input: 'bh-mono' }} w={200} value={editing.cron ?? ''} onChange={(e) => set({ cron: e.currentTarget.value })} />
								<Text size="sm" c="var(--mantine-primary-color-filled)" pb={8}>
									{describeCron(editing.cron ?? '')}
								</Text>
							</Group>
							<Checkbox label={t('sched.enabled')} checked={!!editing.enabled} onChange={(e) => set({ enabled: e.currentTarget.checked })} />
							<Group justify="flex-end">
								<Button variant="default" onClick={() => setEditing(null)}>
									{t('common.cancel')}
								</Button>
								<Button type="submit">{t('common.save')}</Button>
							</Group>
						</Stack>
					</form>
				)}
			</Modal>
		</Box>
	);
}
