// Environments as a table; adding one happens in a dialog.
import { Fragment, useState } from 'react';
import { useNavigate } from 'react-router';
import { Badge, Box, Button, Group, Paper, Stack, Table, Text } from '@mantine/core';
import { api, type Env, type EnvKind } from '../lib/api';
import { act, app, confirmIf, useApp } from '../lib/state';
import { ask } from '../lib/dialogs';
import { t, type Key } from '../lib/i18n';
import { EnvAddDialog } from './EnvAddDialog';
import { Icon } from './Icon';
import { Act, Status, Tag, ToneBadge, toneVar } from './ui';

const kindLabels: Record<EnvKind, Key> = { managed: 'envs.kind.managed', host: 'envs.kind.host', auto: 'envs.kind.auto', remote: 'envs.kind.remote' };

function DL({ rows }: { rows: [string, React.ReactNode][] }) {
	return (
		<Box style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', columnGap: 24, rowGap: 4 }} fz="xs">
			{rows.map(([k, v]) => (
				<Fragment key={k}>
					<Text size="xs" c="dimmed">
						{k}
					</Text>
					<Box style={{ wordBreak: 'break-all' }}>{v}</Box>
				</Fragment>
			))}
		</Box>
	);
}

export function EnvManager() {
	const a = useApp();
	const navigate = useNavigate();
	const [addOpen, setAddOpen] = useState(false);
	const [editing, setEditing] = useState<Env | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [expanded, setExpanded] = useState<Record<string, boolean>>({});

	async function run(e: Env, what: 'start' | 'stop' | 'remove') {
		if (what === 'stop' && !(await ask(t('envs.confirmStop', { name: e.name }), { danger: true }))) return; // always asked: it ends all boxes
		if (what === 'remove' && !(await confirmIf(t('envs.confirmRemove', { name: e.name })))) return;
		setBusy(e.id + what);
		if (what === 'start') await act(t('env.daemonStarted'), () => api.startDaemon(e.id));
		if (what === 'stop') await act(t('env.daemonStopped'), () => api.stopDaemon(e.id));
		if (what === 'remove') await act(t('envs.removed'), () => api.removeEnv(e.id));
		setBusy(null);
		await app.refresh();
	}
	async function open(e: Env) {
		if (await app.selectEnv(e.id)) navigate('/projects');
	}

	return (
		<Box className="bh-col">
			<Group mb="sm" gap="xs">
				<Badge variant="default" radius="sm" ff="monospace" mr="auto">
					{a.envs.length}
				</Badge>
				<Button variant="default" leftSection={<Icon name="refresh" size={14} />} onClick={() => app.refresh()}>
					{t('dash.refresh')}
				</Button>
				<Button leftSection={<Icon name="plus" size={14} />} onClick={() => setAddOpen(true)}>
					{t('envs.add')}
				</Button>
			</Group>
			<Paper withBorder radius="md" className="bh-fill bh-cq">
				<Table className="bh-table bh-t-envm" verticalSpacing="xs">
					<Table.Thead>
						<Table.Tr>
							<Table.Th w={40} />
							<Table.Th>{t('envs.col.name')}</Table.Th>
							<Table.Th>{t('envs.col.connection')}</Table.Th>
							<Table.Th>{t('envs.col.tags')}</Table.Th>
							<Table.Th>{t('envs.col.status')}</Table.Th>
							<Table.Th ta="right">{t('envs.col.actions')}</Table.Th>
						</Table.Tr>
					</Table.Thead>
					<Table.Tbody>
						{a.envs.map((e) => {
							const d = e.daemon;
							const isOpen = !!expanded[e.id];
							return (
								<Fragment key={e.id}>
									<Table.Tr>
										<Table.Td>
											<Act icon={isOpen ? 'chev-down' : 'next'} label={t('envs.details')} onClick={() => setExpanded({ ...expanded, [e.id]: !isOpen })} />
										</Table.Td>
										<Table.Td>
											<Group gap="xs">
												<Text size="sm" fw={500}>
													{e.name}
												</Text>
												{e.id === a.env?.id && <ToneBadge tone="busy">{t('envs.current')}</ToneBadge>}
											</Group>
											<Text size="11px" c="dimmed">
												{t(kindLabels[e.kind] ?? 'envs.kind.auto')}
											</Text>
										</Table.Td>
										<Table.Td>
											<Text size="xs" c="dimmed" ff="monospace" truncate maw={300} title={e.daemonHost ?? e.hosts.join(', ')}>
												{e.daemonHost ?? e.hosts[0] ?? '–'}
											</Text>
										</Table.Td>
										<Table.Td>
											<Group gap={4}>
												{(e.tags ?? []).map((x) => (
													<Tag key={x} name={x} />
												))}
											</Group>
										</Table.Td>
										<Table.Td>
											{d ? <Status tone="ok">{t('system.connected')}</Status> : <Status tone="idle">{t('env.down')}</Status>}
										</Table.Td>
										<Table.Td>
											<Group gap={2} justify="flex-end" wrap="nowrap">
												<Act icon="arrow" label={t('envs.use')} onClick={() => open(e)} />
												{d ? (
													<Act icon="stop" label={t('envs.stop')} disabled={!!busy} onClick={() => run(e, 'stop')} />
												) : (
													<Act icon="play" label={t('env.startDaemon')} disabled={!!busy || !a.info?.cliFound} onClick={() => run(e, 'start')} />
												)}
												<Act icon="pencil" label={t('envs.edit')} onClick={() => setEditing(e)} />
												<Act icon="trash" label={t('common.remove')} color="red" disabled={!!busy || a.envs.length < 2} onClick={() => run(e, 'remove')} />
											</Group>
										</Table.Td>
									</Table.Tr>
									{isOpen && (
										<Table.Tr>
											<Table.Td />
											<Table.Td colSpan={5} style={{ whiteSpace: 'normal' }}>
												<DL
													rows={[
														['ID', <Text size="xs" ff="monospace">{e.id}</Text>],
														...(d
															? ([
																	['tsboxd', <Text size="xs">{`${d.version} · ${d.mode === 'system' ? t('env.systemDaemon') : t('env.userDaemon')}${d.autostarted ? ` ${t('system.autostarted')}` : ''}`}</Text>],
																	['PID', <Text size="xs" ff="monospace">{d.pid}</Text>],
																	[t('system.boxes'), <Text size="xs">{t('envs.boxes', { running: d.running, total: d.boxes })}</Text>],
																	[t('system.idle'), <Text size="xs">{d.idle || t('common.never')}</Text>]
																] as [string, React.ReactNode][])
															: []),
														...((d?.stateDir || e.stateDir ? [[t('system.state'), <Text size="xs" ff="monospace">{d?.stateDir ?? e.stateDir}</Text>]] : []) as [string, React.ReactNode][]),
														...((!d && e.error ? [[t('env.details'), <Text size="xs" ff="monospace" c="dimmed">{e.error}</Text>]] : []) as [string, React.ReactNode][]),
														...((d?.drivers?.length
															? [
																	[
																		t('envs.drivers'),
																		<Stack gap={2}>
																			{d.drivers.map((dr) => (
																				<Group key={dr.name} gap={6} wrap="nowrap">
																					<Box c={!dr.available ? 'dimmed' : toneVar(dr.isolated ? 'ok' : 'warn')} style={{ display: 'flex' }}>
																						<Icon name={!dr.available ? 'x' : dr.isolated ? 'shield' : 'alert'} size={12} />
																					</Box>
																					<Text size="xs" ff="monospace">
																						{dr.name}
																					</Text>
																					{!dr.available ? (
																						<Text size="xs" c="dimmed">
																							{t('envs.driverOff')}: {dr.error}
																						</Text>
																					) : dr.note ? (
																						<Text size="xs" c="dimmed">
																							{dr.note}
																						</Text>
																					) : null}
																				</Group>
																			))}
																		</Stack>
																	]
																]
															: []) as [string, React.ReactNode][]),
														...((d?.runtimes?.some((r) => r.installed)
															? [
																	[
																		t('envs.runtimes'),
																		<Stack gap={2}>
																			{d.runtimes
																				.filter((r) => r.installed)
																				.map((r) => (
																					<Group key={r.name} gap={6} wrap="nowrap">
																						<Text size="xs" ff="monospace" c={r.allowed ? undefined : 'dimmed'}>
																							{r.name}
																						</Text>
																						{(r.default || !r.allowed) && (
																							<Text size="xs" c="dimmed">
																								{t(r.default ? 'envs.runtimeDefault' : 'envs.runtimeOff')}
																							</Text>
																						)}
																					</Group>
																				))}
																		</Stack>
																	]
																]
															: []) as [string, React.ReactNode][])
													]}
												/>
											</Table.Td>
										</Table.Tr>
									)}
								</Fragment>
							);
						})}
					</Table.Tbody>
				</Table>
			</Paper>
			<EnvAddDialog open={addOpen} onClose={() => setAddOpen(false)} />
			<EnvAddDialog open={!!editing} edit={editing} onClose={() => setEditing(null)} />
		</Box>
	);
}
